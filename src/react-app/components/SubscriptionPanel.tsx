/** The station's FuelPro plan: where it stands, paying for it, past payments. */
import { useCallback, useEffect, useState } from "react";
import { Check, CreditCard, FileDown, RefreshCw } from "lucide-react";
import PlanPayment from "@/react-app/components/PlanPayment";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStaff } from "@/react-app/hooks/useStaff";
import {
  askBilling,
  currencySymbol,
  formatDate,
  planState,
  returnedReference,
  stationOfReference,
  trialDaysLeft,
  type BillingState,
  type SubscriptionPayment,
} from "@/react-app/lib/subscription-service";
import {
  PAY_WAYS,
  priceOf,
  type Money,
  type Plan,
} from "@/react-app/lib/plans";
import { getStationMembers } from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";
const money = (n: number, cur: string) =>
  `${currencySymbol(cur)}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

const STATUS: Record<SubscriptionPayment["status"], string> = {
  success: "paid",
  pending: "not finished",
  waiting: "we are looking it up",
  failed: "did not work",
  refused: "not found",
};

export default function SubscriptionPanel() {
  const { currentStation } = useStations();
  const { token, user } = useAuth();
  const stationId = currentStation?.id;
  const { staff } = useStaff();
  const [state, setState] = useState<BillingState | null>(null);
  const [failed, setFailed] = useState("");
  const [people, setPeople] = useState<number | null>(null);
  const [period, setPeriod] = useState<"monthly" | "yearly">("monthly");
  const [busy, setBusy] = useState("");
  const [buy, setBuy] = useState<Plan | null>(null);

  const load = useCallback(async () => {
    if (!token || !stationId) return;
    setFailed("");
    try {
      const s = await askBilling<BillingState>(token, {
        action: "status",
        stationId,
      });
      setState(s);
      if (s.subscription.billingPeriod) setPeriod(s.subscription.billingPeriod);
    } catch (e) {
      setFailed((e as Error).message);
    }
  }, [token, stationId]);

  const check = useCallback(
    async (reference: string, quiet = false): Promise<string> => {
      if (!token) return "";
      setBusy(reference);
      try {
        const r = await askBilling<{ status: string; why?: string }>(token, {
          action: "check",
          stationId: stationOfReference(reference) || stationId,
          reference,
        });
        if (r.status === "success")
          toastSuccess("The payment came in. Thank you.");
        else if (r.status === "failed")
          toastError(r.why || "The payment did not work.");
        else if (!quiet)
          toastError(
            r.why || "There is no payment yet. Try again in a minute.",
          );
        return r.status;
      } catch (e) {
        if (!quiet) toastError((e as Error).message);
        return "";
      } finally {
        setBusy("");
        await load();
      }
    },
    [token, stationId, load],
  );

  useEffect(() => {
    setState(null);
    const back = returnedReference();
    if (back && token) {
      // Out of the address first, so that a reload does not ask again.
      history.replaceState({}, "", location.pathname + location.hash);
      void check(back);
    } else void load();
  }, [load, check, token]);
  useEffect(() => {
    if (!stationId) return;
    void getStationMembers(stationId)
      .then((m) =>
        // The owner counts as well.
        setPeople(
          1 +
            m.filter(
              (x) =>
                !["revoked", "rejected", "expired"].includes(x.status) &&
                x.user_id !== user?.id,
            ).length,
        ),
      )
      .catch(() => setPeople(null));
  }, [stationId, user?.id]);

  if (!token) return <Empty>Sign in to see your plan.</Empty>;
  if (!state)
    return (
      <div className={`${box} flex flex-wrap items-center gap-3`}>
        <p className={`${text} flex-1`}>
          {failed ? `Your plan could not be read. ${failed}` : "One moment…"}
        </p>
        {failed && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void load()}
          >
            <RefreshCw size={16} /> Try again
          </button>
        )}
      </div>
    );

  const s = state.subscription;
  const where = planState(s);
  const now = state.plans.find((p) => p.id === s.planId);
  const until =
    where === "trial"
      ? `${trialDaysLeft(s)} days left`
      : formatDate(s.subscriptionPaidUntil || s.trialEndsAt);
  const used = people ?? 1;
  const shown = PAY_WAYS.filter((w) => state.ways[w]);
  // In shillings wherever that is possible, so that everybody sees one price.
  const cur: Money = shown.some((w) => {
    const x = state.ways[w];
    return (
      !(x && typeof x === "object" && "currency" in x) || x.currency === "KES"
    );
  })
    ? "KES"
    : "USD";
  const nameOf = (id: string) =>
    state.plans.find((p) => p.id === id)?.name || id;
  const over = now?.maxUsers != null && used > now.maxUsers;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Subscription
        </h2>
        <p className={text}>
          The FuelPro plan of {currentStation?.name || "this station"}.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label="Plan"
          value={now?.name || s.planId}
          note={
            where === "paid"
              ? s.billingPeriod === "yearly"
                ? "paid by the year"
                : "paid by the month"
              : undefined
          }
        />
        <Stat
          label={
            where === "trial"
              ? "Free trial"
              : where === "paid"
                ? "Paid until"
                : where === "ended"
                  ? "Ended on"
                  : "Price"
          }
          value={where === "free" ? "Free" : until}
          tone={
            where === "ended"
              ? "bad"
              : where === "trial" && trialDaysLeft(s) <= 3
                ? "warn"
                : "good"
          }
        />
        <Stat
          label="People with access"
          value={now?.maxUsers ? `${used} of ${now.maxUsers}` : used}
          tone={over ? "warn" : "plain"}
          note={over ? "more than the plan has" : undefined}
        />
        <Stat label="Staff in the app" value={staff.length} />
      </div>

      <section className={`${box} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold text-gray-900 dark:text-white">Plans</h3>
          <div role="radiogroup" aria-label="Pay by" className="flex gap-1">
            {(["monthly", "yearly"] as const).map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={period === p}
                className={`btn ${period === p ? "btn-primary" : "btn-outline"}`}
                onClick={() => setPeriod(p)}
              >
                {p === "monthly" ? "By the month" : "By the year"}
              </button>
            ))}
          </div>
        </div>
        {!shown.length && (
          <p
            className={`${text} rounded-lg border border-amber-300 p-3 dark:border-amber-700`}
          >
            No way to pay is open at the moment. Your station goes on as it is.
          </p>
        )}
        <ul className="grid gap-3 md:grid-cols-3">
          {state.plans.map((plan) => {
            const price =
              priceOf(plan, period, cur) ?? priceOf(plan, "monthly", cur);
            const mine = plan.id === s.planId;
            const saving =
              period === "yearly" && plan.prices[cur]?.yearly
                ? plan.prices[cur]!.monthly * 12 - plan.prices[cur]!.yearly!
                : 0;
            return (
              <li
                key={plan.id}
                className={`flex flex-col rounded-xl border p-4 ${mine ? "border-blue-600 dark:border-blue-400" : "border-gray-200 dark:border-gray-700"}`}
              >
                <p className="font-semibold text-gray-900 dark:text-white">
                  {plan.name}
                  {mine && " (yours)"}
                </p>
                <p className={text}>{plan.description}</p>
                <p className="mt-2 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">
                  {price == null
                    ? "Ask us"
                    : price
                      ? money(price, cur)
                      : "Free"}
                  {!!price && (
                    <span className="text-sm font-normal">
                      {" "}
                      a {period === "yearly" ? "year" : "month"}
                    </span>
                  )}
                </p>
                {saving > 0 && (
                  <p className="text-sm text-emerald-700 dark:text-emerald-400">
                    {money(saving, cur)} less than by the month
                  </p>
                )}
                <ul className="my-3 flex-1 space-y-1">
                  {plan.features.map((f) => (
                    <li key={f} className={`${text} flex gap-2`}>
                      <Check
                        size={16}
                        className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-400"
                      />
                      {f}
                    </li>
                  ))}
                </ul>
                {!!price && shown.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!!busy}
                    onClick={() => setBuy(plan)}
                  >
                    <CreditCard size={16} />
                    {mine && where === "paid"
                      ? `Add a ${period === "yearly" ? "year" : "month"}`
                      : `Pay for ${plan.name}`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          Nothing is taken again by itself: you pay again when you want to go
          on. A card is paid on the page of Paystack, so FuelPro never sees it.
        </p>
      </section>

      {buy && stationId && (
        <PlanPayment
          key={buy.id + period}
          plan={buy}
          period={period}
          state={state}
          ways={[...shown]}
          token={token}
          stationId={stationId}
          close={() => setBuy(null)}
          check={check}
          reload={load}
        />
      )}

      <section className={`${box} space-y-2`}>
        <h3 className="font-semibold text-gray-900 dark:text-white">
          Payments
        </h3>
        {!state.payments.length && <Empty>There are no payments yet.</Empty>}
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {state.payments.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 basis-48 text-gray-900 dark:text-white">
                {nameOf(p.planId)},{" "}
                {p.billingPeriod === "yearly" ? "one year" : "one month"}
                <span className="block text-gray-600 dark:text-gray-300">
                  {formatDate(p.date)}, {STATUS[p.status]}
                  {p.code && `, ${p.code}`}
                  {(p.status === "refused" || p.status === "failed") &&
                    p.note &&
                    `. ${p.note}`}
                </span>
              </span>
              <span className="font-medium tabular-nums text-gray-900 dark:text-white">
                {money(p.amount, p.currency)}
              </span>
              {p.status === "pending" && p.reference && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() => void check(p.reference!)}
                >
                  <RefreshCw size={16} />
                  {busy === p.reference ? "Checking…" : "I have paid"}
                </button>
              )}
              {p.status === "success" && (
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Receipt of ${formatDate(p.date)}`}
                  onClick={() =>
                    void receipt(
                      p,
                      nameOf(p.planId),
                      currentStation?.name || "",
                    ).catch(() => toastError("The receipt could not be made."))
                  }
                >
                  <FileDown size={16} /> Receipt
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

async function receipt(p: SubscriptionPayment, plan: string, station: string) {
  const { jsPDF } = await import("jspdf");
  const d = new jsPDF({ unit: "mm", format: "a5" });
  d.setFontSize(16);
  d.text("FuelPro: payment received", 12, 18);
  d.setFontSize(11);
  const rows: Array<[string, string]> = [
    ["For", station],
    [
      "Plan",
      `${plan}, ${p.billingPeriod === "yearly" ? "one year" : "one month"}`,
    ],
    ["Amount", `${p.currency} ${p.amount.toFixed(2)}`],
    ["Date", formatDate(p.date)],
    [
      "Paid by",
      p.gateway === "card"
        ? "Card, through Paystack"
        : p.gateway === "founder"
          ? "Given by FuelPro"
          : p.gateway === "mpesa" || p.gateway === "manual"
            ? "M-PESA or bank"
            : p.gateway === "paypal"
              ? "PayPal"
              : p.gateway === "stripe"
                ? "Card, through Stripe"
                : "Flutterwave",
    ],
    ...(p.code ? ([["Code", p.code]] as Array<[string, string]>) : []),
    ["Reference", p.reference || p.id],
  ];
  rows.forEach(([a, b], i) => {
    d.setFont("helvetica", "bold");
    d.text(a, 12, 32 + i * 9);
    d.setFont("helvetica", "normal");
    d.text(d.splitTextToSize(b, 95), 40, 32 + i * 9);
  });
  d.save(`FuelPro-receipt-${p.date.slice(0, 10)}.pdf`);
}
