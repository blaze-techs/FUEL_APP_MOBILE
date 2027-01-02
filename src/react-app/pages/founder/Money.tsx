import type { PayWay } from "@/react-app/lib/plans";
import { useMemo, useState } from "react";
import { Check, Download, RefreshCw, X } from "lucide-react";
import { Ask, Empty, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { founder, money, saveCsv, useDo, useFounder, when } from "./api";
import { Again, BOX, HEAD, Loaded, Page, PayTag, Tag, TEXT } from "./parts";

export interface PaymentRow {
  id: string;
  station: string;
  stationId: string;
  status: string;
  gateway: PayWay | "founder";
  amount: number;
  currency: string;
  planId: string;
  billingPeriod: string;
  date: string;
  code?: string;
  coupon?: string;
  email?: string;
  phone?: string;
  note?: string;
}
const WAY: Record<string, string> = {
  card: "Paystack",
  flutterwave: "Flutterwave",
  stripe: "Stripe",
  paypal: "PayPal",
  mpesa: "M-PESA request",
  manual: "paid to your number",
  founder: "given by you",
};

export function Payments({
  open,
}: {
  open: (page: string, id?: string) => void;
}) {
  const from = useFounder<{ payments: PaymentRow[] }>("payments");
  const { doing, run } = useDo(from.load);
  const [find, setFind] = useState("");
  const [ask, setAsk] = useState<{ p: PaymentRow; yes: boolean } | null>(null);
  const [why, setWhy] = useState("");
  const all = from.data?.payments || [];
  const list = useMemo(() => {
    const q = find.trim().toLowerCase();
    return all.filter(
      (p) =>
        !q ||
        [p.station, p.code, p.email, p.phone, p.id, p.planId]
          .join(" ")
          .toLowerCase()
          .includes(q),
    );
  }, [all, find]);
  const waiting = all.filter((p) => p.status === "waiting");
  const got = (days: number) => {
    const out: Record<string, number> = {};
    for (const p of all)
      if (
        p.status === "success" &&
        Date.now() - Date.parse(p.date) < days * 864e5
      )
        out[p.currency] = (out[p.currency] || 0) + p.amount;
    return (
      Object.entries(out)
        .map(([c, n]) => money(n, c))
        .join(" + ") || "0"
    );
  };
  const row = (p: PaymentRow) => (
    <li key={p.id} className={`${BOX} flex flex-wrap items-center gap-3`}>
      <div className="min-w-0 flex-1 basis-60 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <b className="tabular-nums text-gray-900 dark:text-white">
            {money(p.amount, p.currency)}
          </b>
          <PayTag status={p.status} />
        </p>
        <p className={`break-words ${TEXT}`}>
          <button
            type="button"
            className="text-blue-700 underline dark:text-blue-300"
            onClick={() => open("stations", p.stationId)}
          >
            {p.station}
          </button>
          , {p.planId},{" "}
          {p.billingPeriod === "yearly" ? "one year" : "one month"},{" "}
          {WAY[p.gateway] || p.gateway}
        </p>
        <p className={`break-words ${TEXT}`}>
          {when(p.date)}
          {p.code && (
            <>
              , code <b>{p.code}</b>
            </>
          )}
          {p.phone && `, ${p.phone}`}
          {p.coupon && `, coupon ${p.coupon}`}
          {p.email && `, ${p.email}`}
        </p>
        {p.note && <p className={TEXT}>{p.note}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {p.status === "pending" && p.gateway !== "manual" && (
          <button
            type="button"
            className="btn btn-outline"
            disabled={!!doing}
            onClick={() =>
              void run(
                p.id,
                () => founder("payment-answer", { id: p.id, answer: "check" }),
                "Asked the payment company again.",
              )
            }
          >
            <RefreshCw size={16} /> Check
          </button>
        )}
        {p.status === "waiting" && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!doing}
              onClick={() => setAsk({ p, yes: true })}
            >
              <Check size={16} /> It came in
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!!doing}
              onClick={() => {
                setWhy("");
                setAsk({ p, yes: false });
              }}
            >
              <X size={16} /> Not found
            </button>
          </>
        )}
      </div>
    </li>
  );
  return (
    <Page
      title="Payments"
      about="What the stations paid for their plans."
      tools={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!list.length}
            onClick={() =>
              saveCsv("fuelpro-payments.csv", [
                [
                  "Date",
                  "Station",
                  "Plan",
                  "Period",
                  "Amount",
                  "Currency",
                  "Way",
                  "Status",
                  "Code",
                  "Coupon",
                  "Email",
                  "Reference",
                ],
                ...list.map((p) => [
                  p.date,
                  p.station,
                  p.planId,
                  p.billingPeriod,
                  p.amount,
                  p.currency,
                  p.gateway,
                  p.status,
                  p.code,
                  p.coupon,
                  p.email,
                  p.id,
                ]),
              ])
            }
          >
            <Download size={16} /> Excel
          </button>
          <Again from={from} />
        </>
      }
    >
      <Loaded from={from}>
        {() => (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat
                label="Waiting for you"
                value={waiting.length}
                tone={waiting.length ? "warn" : "good"}
              />
              <Stat label="Last 30 days" value={got(30)} />
              <Stat label="Last 12 months" value={got(365)} />
              <Stat
                label="Payments"
                value={all.filter((p) => p.status === "success").length}
              />
            </div>
            {waiting.length > 0 && (
              <section className="space-y-2">
                <h3 className={HEAD}>Look these up in your M-PESA or bank</h3>
                <ul className="space-y-2">{waiting.map(row)}</ul>
              </section>
            )}
            <input
              type="search"
              aria-label="Find a payment"
              placeholder="Station, code, email or phone"
              className={inputClass}
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
            {!list.length && <Empty>There are no payments yet.</Empty>}
            <ul className="space-y-2">
              {list
                .filter((p) => p.status !== "waiting")
                .slice(0, 100)
                .map(row)}
            </ul>
          </>
        )}
      </Loaded>
      {ask && (
        <Ask
          title={ask.yes ? "Did this money come in?" : "Refuse this payment?"}
          yes={ask.yes ? "Yes, start the plan" : "Refuse"}
          onNo={() => setAsk(null)}
          onYes={() => {
            const { p, yes } = ask;
            setAsk(null);
            void run(
              p.id,
              () =>
                founder("payment-answer", {
                  id: p.id,
                  answer: yes ? "approve" : "refuse",
                  why,
                }),
              yes ? `The plan of ${p.station} is on.` : "Refused.",
            );
          }}
        >
          {ask.yes ? (
            <>
              Check that {money(ask.p.amount, ask.p.currency)}
              {ask.p.code ? ` with code ${ask.p.code}` : ""} is really in your
              account. {ask.p.station} then gets{" "}
              {ask.p.billingPeriod === "yearly" ? "one year" : "one month"}.
            </>
          ) : (
            <input
              aria-label="Why"
              className={inputClass}
              placeholder="Why, for the station to read"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          )}
        </Ask>
      )}
    </Page>
  );
}

interface Till {
  payments: Array<{
    id: string;
    station: string;
    provider: string;
    amount: number;
    status: string;
    receipt: string;
    why: string;
    at: string;
    from: string;
  }>;
  odd: Array<{
    id: string;
    station: string;
    kind: string;
    severity: string;
    details: Record<string, unknown>;
    at: string;
  }>;
}
const ODD: Record<string, string> = {
  payment_mismatch: "The amount or the answer of M-PESA does not fit",
  duplicate_transaction: "One M-PESA code came twice",
  backwards_meter: "A pump meter went backwards",
  continuity_break: "Opening and last closing are different",
  large_variance: "A big difference in a shift",
  suspicious_meter_jump: "A pump meter jumped",
};

export function TillPayments() {
  const from = useFounder<Till>("till-payments");
  const { doing, run } = useDo(from.load);
  return (
    <Page
      title="Payments at the tills"
      about="M-PESA requests that the stations sent to their customers, 30 days. The money goes to the station, not to you."
      tools={<Again from={from} />}
    >
      <Loaded from={from}>
        {(d) => {
          const of = (s: string) => d.payments.filter((p) => p.status === s);
          const paid = of("confirmed");
          const ended = paid.length + of("failed").length;
          return (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Paid" value={paid.length} tone="good" />
                <Stat
                  label="Amount"
                  value={money(
                    paid.reduce((n, p) => n + p.amount, 0),
                    "KES",
                  )}
                />
                <Stat label="Without an answer" value={of("pending").length} />
                <Stat
                  label="Went through"
                  value={
                    ended ? `${Math.round((paid.length / ended) * 100)}%` : "–"
                  }
                />
              </div>
              {d.odd.length > 0 && (
                <section className="space-y-2">
                  <h3 className={HEAD}>To look at</h3>
                  {d.odd.map((o) => (
                    <div
                      key={o.id}
                      className={`${BOX} flex flex-wrap items-center gap-3 text-sm`}
                    >
                      <div className="min-w-0 flex-1 basis-60">
                        <p className="font-medium text-gray-900 dark:text-white">
                          {ODD[o.kind] || o.kind}{" "}
                          <Tag
                            tone={o.severity === "critical" ? "bad" : "warn"}
                          >
                            {o.severity}
                          </Tag>
                        </p>
                        <p className={TEXT}>
                          {o.station}, {when(o.at)}
                        </p>
                        <p className={`break-words ${TEXT}`}>
                          {Object.entries(o.details || {})
                            .map(
                              ([k, v]) =>
                                `${k.replace(/_/g, " ")}: ${String(v)}`,
                            )
                            .join(", ")}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={!!doing}
                        onClick={() =>
                          void run(
                            o.id,
                            () => founder("odd-close", { id: o.id }),
                            "Put away.",
                          )
                        }
                      >
                        <Check size={16} /> Looked at
                      </button>
                    </div>
                  ))}
                </section>
              )}
              {!d.payments.length && (
                <Empty>
                  No station has asked for an M-PESA payment in 30 days.
                </Empty>
              )}
              <ul
                className={`${BOX} divide-y divide-gray-100 !p-0 dark:divide-gray-700`}
              >
                {d.payments.slice(0, 150).map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-52 break-words text-gray-900 dark:text-white">
                      {p.station}
                      <span className={`block ${TEXT}`}>
                        {when(p.at)}
                        {p.receipt && `, ${p.receipt}`}
                        {p.status === "failed" && p.why && `, ${p.why}`}
                      </span>
                    </span>
                    <PayTag status={p.status} />
                    <span className="tabular-nums text-gray-900 dark:text-white">
                      {money(p.amount, "KES")}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
