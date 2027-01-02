import { useEffect, useRef, useState } from "react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import type { Money, PayWay, Period, Plan } from "@/react-app/lib/plans";
import {
  askBilling,
  currencySymbol,
  type BillingState,
} from "@/react-app/lib/subscription-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const NAMES: Record<PayWay, string> = {
  mpesa: "M-PESA on my phone",
  manual: "Pay to your number",
  card: "Card (Paystack)",
  flutterwave: "Card or bank (Flutterwave)",
  stripe: "Card (Stripe)",
  paypal: "PayPal",
};

const PAY_PAGES =
  /^https:\/\/([\w-]+\.)*(paystack\.(com|co)|flutterwave\.com|stripe\.com|paypal\.com)\//;

/** Paying for one plan, in one of the ways that are open. */
export default function PlanPayment({
  plan,
  period,
  state,
  ways,
  token,
  stationId,
  close,
  check,
  reload,
}: {
  plan: Plan;
  period: Period;
  state: BillingState;
  ways: PayWay[];
  token: string;
  stationId: string;
  close: () => void;
  check: (reference: string, quiet?: boolean) => Promise<string>;
  reload: () => Promise<void>;
}) {
  const [way, setWay] = useState<PayWay>(ways[0]);
  const [coupon, setCoupon] = useState("");
  const [used, setUsed] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [price, setPrice] = useState<{
    amount: number;
    full: number;
    currency: Money;
  } | null>(null);
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const alive = useRef(true);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    alive.current = true;
    box.current?.scrollIntoView({ block: "center" });
    return () => {
      alive.current = false;
    };
  }, []);

  const body = { stationId, way, planId: plan.id, billingPeriod: period };
  useEffect(() => {
    let on = true;
    setPrice(null);
    setWhy("");
    askBilling<{ amount: number; full: number; currency: Money }>(token, {
      action: "quote",
      stationId,
      way,
      planId: plan.id,
      billingPeriod: period,
      coupon: used,
    })
      .then((q) => on && setPrice(q))
      .catch((e) => {
        if (!on) return;
        setWhy((e as Error).message);
        if (used) setUsed("");
      });
    return () => {
      on = false;
    };
  }, [token, stationId, way, plan.id, period, used]);

  const money = (n: number, c: Money) =>
    `${currencySymbol(c)} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

  const pay = async () => {
    setBusy(true);
    setSaid("");
    try {
      const r = await askBilling<{
        reference: string;
        status: string;
        url?: string;
      }>(token, {
        ...body,
        action: "pay",
        coupon: used,
        phone,
        code,
        returnTo: location.origin,
      });
      if (r.url) {
        // Only to the page of a payment company.
        if (!PAY_PAGES.test(r.url))
          throw new Error("The payment page has a wrong address.");
        return location.assign(r.url);
      }
      if (r.status === "waiting") {
        toastSuccess("Sent. Your plan starts when we have found the payment.");
        await reload();
        return close();
      }
      setSaid(`Enter your M-PESA PIN on ${phone}.`);
      for (let i = 0; i < 20 && alive.current; i++) {
        await new Promise((next) => setTimeout(next, 5000));
        const s = await check(r.reference, true);
        if (s === "success") return close();
        if (s === "failed")
          return setSaid("It was not paid. You can try again.");
      }
      setSaid(
        'No answer from M-PESA yet. If you paid, press "I have paid" under Payments.',
      );
    } catch (e) {
      toastError((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const m = state.ways.manual;
  return (
    <section
      ref={box}
      aria-label={`Pay for ${plan.name}`}
      className="space-y-4 rounded-xl border-2 border-blue-600 bg-white p-4 dark:border-blue-400 dark:bg-gray-800"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-gray-900 dark:text-white">
          {plan.name}, {period === "yearly" ? "one year" : "one month"}
        </h3>
        <p
          className="text-xl font-bold tabular-nums text-gray-900 dark:text-white"
          aria-live="polite"
        >
          {price ? money(price.amount, price.currency) : "…"}
          {price && price.amount < price.full && (
            <s className="ml-2 text-sm font-normal text-gray-600 dark:text-gray-300">
              {money(price.full, price.currency)}
            </s>
          )}
        </p>
      </div>
      {ways.length > 1 && (
        <div
          role="radiogroup"
          aria-label="How to pay"
          className="flex flex-wrap gap-2"
        >
          {ways.map((w) => (
            <button
              key={w}
              type="button"
              role="radio"
              aria-checked={way === w}
              disabled={busy}
              className={`btn ${way === w ? "btn-primary" : "btn-outline"}`}
              onClick={() => setWay(w)}
            >
              {NAMES[w]}
            </button>
          ))}
        </div>
      )}
      {why && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {why}
        </p>
      )}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void pay();
        }}
      >
        {way === "manual" && m && (
          <>
            <ul className="space-y-1 rounded-lg bg-gray-50 p-3 text-sm text-gray-900 dark:bg-gray-700 dark:text-white">
              {m.till && (
                <li>
                  M-PESA, Buy Goods: <b className="text-lg">{m.till}</b>
                </li>
              )}
              {m.paybill && (
                <li>
                  M-PESA, Paybill: <b className="text-lg">{m.paybill}</b>
                  {m.account && (
                    <>
                      , account <b>{m.account}</b>
                    </>
                  )}
                </li>
              )}
              {m.bank && <li>Bank: {m.bank}</li>}
              {m.note && <li>{m.note}</li>}
            </ul>
            <Field label="The code of your payment">
              <input
                required
                minLength={5}
                className={inputClass}
                placeholder="M-PESA code or bank reference"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
              />
            </Field>
          </>
        )}
        {way === "mpesa" && (
          <Field label="Phone that pays">
            <input
              required
              type="tel"
              className={inputClass}
              placeholder="07…"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Coupon, if you have one" className="w-48">
            <input
              className={inputClass}
              value={coupon}
              onChange={(e) => setCoupon(e.target.value.toUpperCase())}
            />
          </Field>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!coupon.trim() || coupon === used}
            onClick={() => setUsed(coupon.trim())}
          >
            Use it
          </button>
        </div>
        {said && (
          <p
            role="status"
            className="text-sm font-medium text-gray-900 dark:text-white"
          >
            {said}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !price}
          >
            {busy
              ? "One moment…"
              : way === "manual"
                ? "I have paid, send the code"
                : way === "mpesa"
                  ? "Ask my phone"
                  : "Go to the card page"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={busy && way !== "mpesa"}
            onClick={close}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}
