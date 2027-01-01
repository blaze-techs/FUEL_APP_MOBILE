/** The station's FuelPro plan: where it stands, paying for it, past payments. */
import { useCallback, useEffect, useState } from "react";
import { Check, CreditCard, FileDown, RefreshCw } from "lucide-react";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStaff } from "@/react-app/hooks/useStaff";
import {
  askBilling,
  currencySymbol,
  formatDate,
  planById,
  PLANS,
  planPrice,
  planState,
  returnedReference,
  stationOfReference,
  trialDaysLeft,
  type BillingState,
  type SubscriptionPayment,
  type SubscriptionPlan,
  type SubscriptionState,
} from "@/react-app/lib/subscription-service";
import { getStationMembers } from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";
const money = (n: number, cur: string) =>
  `${currencySymbol(cur)}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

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
    async (reference: string) => {
      if (!token) return;
      setBusy(reference);
      try {
        await askBilling<{ subscription: SubscriptionState }>(token, {
          action: "verify",
          stationId: stationOfReference(reference) || stationId,
          reference,
        });
        toastSuccess("The payment came in. Thank you.");
      } catch (e) {
        toastError((e as Error).message);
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

  const pay = async (plan: SubscriptionPlan) => {
    if (!token) return;
    setBusy(plan.id);
    try {
      const r = await askBilling<{ authorizationUrl: string }>(token, {
        action: "initialize",
        stationId,
        planId: plan.id,
        billingPeriod: period,
        returnTo: location.origin,
      });
      location.assign(r.authorizationUrl);
    } catch (e) {
      toastError((e as Error).message);
      setBusy("");
    }
  };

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
  const now = planById(s.planId);
  const until =
    where === "trial"
      ? `${trialDaysLeft(s)} days left`
      : formatDate(s.subscriptionPaidUntil || s.trialEndsAt);
  const used = people ?? 1;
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
        {!state.canPay && (
          <p
            className={`${text} rounded-lg border border-amber-300 p-3 dark:border-amber-700`}
          >
            Card payments are not set up on the server yet, so plans cannot be
            paid here now.
          </p>
        )}
        <ul className="grid gap-3 md:grid-cols-3">
          {PLANS.map((plan) => {
            const price = planPrice(plan, period);
            const mine = plan.id === s.planId;
            const saving =
              period === "yearly" && plan.yearlyPrice
                ? plan.price * 12 - plan.yearlyPrice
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
                  {price ? money(price, plan.currency) : "Free"}
                  {price > 0 && (
                    <span className="text-sm font-normal">
                      {" "}
                      a {period === "yearly" ? "year" : "month"}
                    </span>
                  )}
                </p>
                {saving > 0 && (
                  <p className="text-sm text-emerald-700 dark:text-emerald-400">
                    {money(saving, plan.currency)} less than by the month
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
                {price > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!state.canPay || !!busy}
                    onClick={() => void pay(plan)}
                  >
                    <CreditCard size={16} />
                    {busy === plan.id
                      ? "One moment…"
                      : mine && where === "paid"
                        ? `Add a ${period === "yearly" ? "year" : "month"}`
                        : `Pay for ${plan.name}`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          You pay on the page of Paystack. FuelPro never sees your card. Nothing
          is taken again by itself: you pay again when you want to go on.
        </p>
      </section>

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
                {planById(p.planId)?.name || p.planId},{" "}
                {p.billingPeriod === "yearly" ? "one year" : "one month"}
                <span className="block text-gray-600 dark:text-gray-300">
                  {formatDate(p.date)},{" "}
                  {p.status === "success"
                    ? "paid"
                    : p.status === "pending"
                      ? "not finished"
                      : "did not work"}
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
                    void receipt(p, currentStation?.name || "").catch(() =>
                      toastError("The receipt could not be made."),
                    )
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

async function receipt(p: SubscriptionPayment, station: string) {
  const { jsPDF } = await import("jspdf");
  const d = new jsPDF({ unit: "mm", format: "a5" });
  d.setFontSize(16);
  d.text("FuelPro: payment received", 12, 18);
  d.setFontSize(11);
  const rows: Array<[string, string]> = [
    ["For", station],
    [
      "Plan",
      `${planById(p.planId)?.name || p.planId}, ${p.billingPeriod === "yearly" ? "one year" : "one month"}`,
    ],
    ["Amount", `${p.currency} ${p.amount.toFixed(2)}`],
    ["Date", formatDate(p.date)],
    ["Paid by", "Card, through Paystack"],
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
