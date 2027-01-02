import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Banknote,
  Check,
  CreditCard,
  Landmark,
  Loader2,
  Smartphone,
  Undo2,
  UserRound,
} from "lucide-react";
import { formatNumber } from "@/react-app/utils/formatUtils";
import type { GatewayState } from "@/react-app/hooks/useTillGateway";
import type { UnclaimedPayment } from "@/react-app/hooks/useUnclaimedPayments";
import type { PortalPaymentMethod } from "@/react-app/lib/pay-ways";
import {
  cents,
  leftToPay,
  likelyCash,
  METHOD_NAMES,
  readMpesaCode,
  type PayMethod,
  type SalePayment,
} from "@/react-app/lib/sale-payments";

const ICONS: Record<PayMethod, ReactNode> = {
  cash: <Banknote size={20} />,
  mpesa: <Smartphone size={20} />,
  card: <CreditCard size={20} />,
  bank: <Landmark size={20} />,
  credit: <UserRound size={20} />,
};
const FIELD =
  "w-full min-h-[44px] px-3 py-2 rounded-lg border border-gray-300 bg-white text-gray-900 dark:bg-gray-800 dark:border-gray-600 dark:text-white";
const QUIET =
  "min-h-[40px] px-3 rounded-lg border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-800 dark:text-gray-100 disabled:opacity-50";
const MAIN =
  "w-full min-h-[48px] rounded-lg bg-green-700 hover:bg-green-800 text-white text-lg font-semibold disabled:opacity-50 disabled:cursor-not-allowed";
const NOTE = "text-sm text-gray-600 dark:text-gray-300";

export interface CodeCheck {
  /** The sale that already has it. */
  usedOn?: string;
  /** Found on a statement or in Live Transaction. */
  found?: { amount: number; from: string };
}

interface Props {
  total: number;
  symbol: string;
  taken: SalePayment[];
  method: PayMethod;
  onMethod: (m: PayMethod) => void;
  onTake: (p: SalePayment) => void;
  onUndo: (index: number) => void;
  busy: boolean;
  ways: PortalPaymentMethod[];
  gateway: GatewayState;
  onSetUp: () => void;
  phone: string;
  onPhone: (v: string) => void;
  request: {
    state: "idle" | "pending" | "unknown" | "failed";
    waiting: { amount: number; phone: string } | null;
    send: (amount: number) => void;
    checkAgain: () => void;
    stop: () => void;
  };
  checkCode: (code: string) => CodeCheck;
  unclaimed: UnclaimedPayment[];
  credit: {
    id: string;
    accounts: Array<{
      id: string;
      customerName: string;
      balanceUsed: number;
      creditLimit: number;
    }>;
    onChoose: (id: string) => void;
  };
}

/** How the customer pays: in one go, or in parts. */
export default function PaymentPanel(p: Props) {
  const { total, symbol, taken, method } = p;
  const left = leftToPay(total, taken);
  const money = (n: number) => `${symbol} ${formatNumber(n, 2)}`;
  const [part, setPart] = useState("");
  const [given, setGiven] = useState("");
  const [code, setCode] = useState("");
  const [last4, setLast4] = useState("");
  const [account, setAccount] = useState("");
  const [byCode, setByCode] = useState(false);

  // A new amount to pay starts every field again.
  useEffect(() => {
    setPart("");
    setGiven("");
    setCode("");
    setLast4("");
  }, [left, method]);

  const waiting = p.request.waiting;
  const amount = part.trim() === "" ? left : cents(Number(part));
  const amountOk = Number.isFinite(amount) && amount > 0 && amount <= left;
  const banks = p.ways.filter((w) => w.kind === "bank");
  const tills = p.ways.filter((w) => w.kind !== "bank");
  const useCode = byCode || p.gateway !== "live";

  const read = useMemo(() => readMpesaCode(code), [code]);
  const ref = method === "mpesa" ? read.code || "" : code.trim().toUpperCase();
  const check = ref ? p.checkCode(ref) : {};
  // The message or the statement knows what was really paid.
  const really =
    method === "mpesa" ? (check.found?.amount ?? read.amount) : null;
  const pays = really == null ? amount : Math.min(really, left);

  const cash = given.trim() === "" ? amount : Number(given);
  const change = cents(cash - amount);
  const done = (n: number) =>
    n >= left
      ? "Complete sale"
      : `Take ${money(n)}, ${money(cents(left - n))} stays`;

  const empty = total <= 0;
  const off = empty || p.busy || !!waiting;

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">Payment Method</span>
        {taken.length > 0 && (
          <span className="text-sm font-semibold" aria-live="polite">
            {money(left)} left to pay
          </span>
        )}
      </div>

      {taken.length > 0 && (
        <ul className="space-y-1" aria-label="Paid so far">
          {taken.map((t, i) => (
            <li
              key={i}
              className="flex items-center gap-2 rounded-lg bg-green-50 dark:bg-green-900/20 px-3 py-2 text-sm"
            >
              <Check size={15} className="text-green-700 dark:text-green-300" />
              <span className="flex-1">
                {METHOD_NAMES[t.method]} {money(t.amount)}
                {t.reference ? `, ${t.reference}` : ""}
              </span>
              <button
                type="button"
                onClick={() => p.onUndo(i)}
                disabled={!!waiting}
                aria-label={`Take back ${METHOD_NAMES[t.method]} ${money(t.amount)}`}
                className="p-2 -m-1 disabled:opacity-50"
              >
                <Undo2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div
        className="grid grid-cols-2 gap-2"
        role="group"
        aria-label="How the customer pays"
      >
        {(Object.keys(METHOD_NAMES) as PayMethod[]).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            disabled={!!waiting && m !== "mpesa"}
            onClick={() => p.onMethod(m)}
            className={`p-3 rounded-lg border-2 flex items-center justify-center gap-2 disabled:opacity-50 ${
              m === "credit" ? "col-span-2" : "flex-col"
            } ${
              method === m
                ? "border-green-700 bg-green-50 dark:border-green-400 dark:bg-green-900/30"
                : "border-gray-200 dark:border-gray-700"
            }`}
          >
            {ICONS[m]}
            <span className="text-sm">
              {m === "credit" ? "On account (pays later)" : METHOD_NAMES[m]}
            </span>
          </button>
        ))}
      </div>

      {p.unclaimed.length > 0 && !waiting && (
        <div className="rounded-lg border border-amber-400 bg-amber-50 dark:bg-amber-900/20 p-3 space-y-2">
          <p className="text-sm font-semibold">
            Paid by M-PESA, but on no sale yet
          </p>
          {p.unclaimed.slice(0, 4).map((u) => (
            <div key={u.id} className="flex items-center gap-2 text-sm">
              <span className="flex-1 min-w-0 break-words">
                {money(u.amount)} from {u.phone || "a customer"}
                {u.receipt ? `, ${u.receipt}` : ""},{" "}
                {new Date(u.at).toLocaleString(undefined, {
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <button
                type="button"
                className={QUIET}
                disabled={off || left <= 0}
                onClick={() =>
                  p.onTake({
                    method: "mpesa",
                    amount: Math.min(u.amount, left),
                    charged: u.amount,
                    reference: u.receipt || undefined,
                    request: u.request,
                    phone: u.phone || undefined,
                    checked: true,
                  })
                }
              >
                Use
              </button>
            </div>
          ))}
          <p className="text-xs text-gray-700 dark:text-gray-300">
            Ring up what was bought, then press Use.
          </p>
        </div>
      )}

      {!waiting &&
        !empty &&
        !(method === "mpesa" && useCode && really != null) && (
          <label className="block text-sm">
            <span className="text-gray-700 dark:text-gray-300">
              Amount paid this way
            </span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={part}
              onChange={(e) => setPart(e.target.value)}
              placeholder={formatNumber(left, 2)}
              className={`${FIELD} mt-1`}
            />
            {!amountOk && (
              <span className="text-red-700 dark:text-red-300">
                Enter an amount up to {money(left)}.
              </span>
            )}
          </label>
        )}

      {method === "cash" && !empty && (
        <div className="space-y-2">
          <label className="block text-sm">
            <span className="text-gray-700 dark:text-gray-300">
              Cash given by the customer
            </span>
            <input
              type="number"
              inputMode="decimal"
              min="0"
              value={given}
              onChange={(e) => setGiven(e.target.value)}
              placeholder={formatNumber(amount || 0, 2)}
              className={`${FIELD} mt-1`}
            />
          </label>
          {amountOk && (
            <div className="flex flex-wrap gap-2">
              {likelyCash(amount).map((n) => (
                <button
                  key={n}
                  type="button"
                  className={QUIET}
                  onClick={() => setGiven(String(n))}
                >
                  {n === amount ? "Exact" : formatNumber(n, 0)}
                </button>
              ))}
            </div>
          )}
          <p
            className={`text-lg font-bold ${change < 0 ? "text-red-700 dark:text-red-300" : ""}`}
            aria-live="polite"
          >
            {change < 0
              ? `${money(-change)} too little`
              : `Change: ${money(change)}`}
          </p>
          <button
            type="button"
            className={MAIN}
            disabled={off || !amountOk || !(change >= 0)}
            onClick={() =>
              p.onTake({
                method: "cash",
                amount,
                ...(given.trim() && { given: cents(cash), change }),
              })
            }
          >
            {done(amount)}
          </button>
        </div>
      )}

      {method === "mpesa" && !empty && (
        <div className="space-y-2">
          {waiting ? (
            <div
              className="rounded-lg border border-green-600 p-3 space-y-2"
              role="status"
            >
              <p className="flex items-center gap-2 font-semibold">
                {p.request.state === "pending" ? (
                  <Loader2 size={17} className="animate-spin" />
                ) : (
                  <AlertTriangle size={17} className="text-amber-600" />
                )}
                {money(waiting.amount)} asked from {waiting.phone}
              </p>
              <p className={NOTE}>
                {p.request.state === "pending"
                  ? "The customer enters their PIN on their phone. The sale completes by itself when M-PESA says it is paid."
                  : "No answer yet. The customer may still have paid, so check before taking another payment."}
              </p>
              <div className="flex gap-2">
                {p.request.state === "unknown" && (
                  <button
                    type="button"
                    className={`${QUIET} flex-1`}
                    onClick={p.request.checkAgain}
                  >
                    Check again
                  </button>
                )}
                <button
                  type="button"
                  className={`${QUIET} flex-1`}
                  onClick={p.request.stop}
                >
                  Stop waiting
                </button>
              </div>
            </div>
          ) : (
            <>
              {p.gateway === "live" && (
                <div className="grid grid-cols-2 gap-2">
                  {[false, true].map((x) => (
                    <button
                      key={String(x)}
                      type="button"
                      aria-pressed={byCode === x}
                      onClick={() => setByCode(x)}
                      className={`${QUIET} ${byCode === x ? "border-green-700 bg-green-50 dark:border-green-400 dark:bg-green-900/30" : ""}`}
                    >
                      {x ? "Already paid" : "Ask their phone"}
                    </button>
                  ))}
                </div>
              )}
              {p.gateway === "test" && (
                <p className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-400 p-2 text-sm">
                  M-PESA is in test mode, so a request moves no money. Take the
                  code of the customer instead, or{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={p.onSetUp}
                  >
                    switch it to live
                  </button>
                  .
                </p>
              )}
              {!useCode ? (
                <>
                  <input
                    type="tel"
                    aria-label="Customer phone number"
                    value={p.phone}
                    onChange={(e) => p.onPhone(e.target.value)}
                    placeholder="Customer phone number"
                    className={FIELD}
                  />
                  {amountOk && Math.round(amount) !== amount && (
                    <p className={NOTE}>
                      M-PESA takes whole shillings: {money(Math.round(amount))}{" "}
                      is asked.
                    </p>
                  )}
                  <button
                    type="button"
                    className={MAIN}
                    disabled={
                      off ||
                      !amountOk ||
                      amount < 1 ||
                      !p.phone ||
                      p.request.state === "pending"
                    }
                    onClick={() => p.request.send(amount)}
                  >
                    Send M-PESA request
                  </button>
                </>
              ) : (
                <>
                  {tills.length > 0 ? (
                    tills.map((w) => (
                      <p
                        key={w.kind + w.number}
                        className="rounded-lg bg-gray-50 dark:bg-gray-800 p-2 text-sm"
                      >
                        {w.label}: <b className="text-lg">{w.number}</b>
                        {w.accountRef ? `, account ${w.accountRef}` : ""}
                      </p>
                    ))
                  ) : (
                    <p className={NOTE}>
                      Your till or paybill number is not set up.{" "}
                      <button
                        type="button"
                        className="underline"
                        onClick={p.onSetUp}
                      >
                        Add it
                      </button>{" "}
                      to show it here.
                    </p>
                  )}
                  <textarea
                    aria-label="M-PESA code or message"
                    rows={2}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="M-PESA code, or paste the whole message"
                    className={FIELD}
                  />
                  {code.trim() && !read.code && (
                    <p className="text-sm text-red-700 dark:text-red-300">
                      No M-PESA code found. It has 10 letters and numbers.
                    </p>
                  )}
                  <CodeNote check={check} money={money} code={ref} typed />
                  {really != null && !check.usedOn && (
                    <p className="text-sm">
                      {money(really)} was paid
                      {read.sender || check.found?.from
                        ? ` by ${check.found?.from || read.sender}`
                        : ""}
                      .
                      {really < left
                        ? ` ${money(cents(left - really))} is still to pay.`
                        : really > left
                          ? ` That is ${money(cents(really - left))} more than this sale.`
                          : ""}
                    </p>
                  )}
                  <button
                    type="button"
                    className={MAIN}
                    disabled={
                      off ||
                      !ref ||
                      !!check.usedOn ||
                      !(pays > 0) ||
                      (really == null && !amountOk)
                    }
                    onClick={() =>
                      p.onTake({
                        method: "mpesa",
                        amount: pays,
                        charged: really ?? undefined,
                        reference: ref,
                        phone: p.phone || undefined,
                        checked: !!check.found,
                      })
                    }
                  >
                    {done(pays)}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}

      {(method === "card" || method === "bank") && !empty && (
        <div className="space-y-2">
          {method === "bank" && banks.length > 0 && (
            <div className="text-sm space-y-1">
              {banks.map((b) => (
                <label
                  key={b.number}
                  className="flex items-center gap-2 rounded-lg bg-gray-50 dark:bg-gray-800 p-2"
                >
                  <input
                    type="radio"
                    name="pos-bank"
                    checked={(account || banks[0].number) === b.number}
                    onChange={() => setAccount(b.number)}
                  />
                  {b.label}, {b.number}
                </label>
              ))}
            </div>
          )}
          <input
            aria-label={
              method === "card"
                ? "Approval code on the card slip"
                : "Bank reference"
            }
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={
              method === "card"
                ? "Approval code on the card slip"
                : "Bank reference"
            }
            className={FIELD}
          />
          {method === "card" && (
            <input
              aria-label="Last 4 digits of the card"
              inputMode="numeric"
              maxLength={4}
              value={last4}
              onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
              placeholder="Last 4 digits of the card (optional)"
              className={FIELD}
            />
          )}
          <p className={NOTE}>
            {method === "card"
              ? "Take the payment on your card machine first. Only complete the sale when its slip says approved."
              : "Complete the sale when the money shows in the account."}
          </p>
          <CodeNote check={check} money={money} code={ref} />
          <button
            type="button"
            className={MAIN}
            disabled={off || !amountOk || !ref || !!check.usedOn}
            onClick={() =>
              p.onTake({
                method,
                amount,
                reference: ref,
                ...(last4.length === 4 && { last4 }),
                ...(method === "bank" &&
                  banks.length > 0 && { account: account || banks[0].number }),
              })
            }
          >
            {done(amount)}
          </button>
        </div>
      )}

      {method === "credit" && !empty && (
        <CreditChoice {...p.credit} adds={amount} money={money}>
          <button
            type="button"
            className={MAIN}
            disabled={off || !amountOk || !p.credit.id}
            onClick={() =>
              p.onTake({ method: "credit", amount, account: p.credit.id })
            }
          >
            {done(amount)}
          </button>
        </CreditChoice>
      )}
      {empty && <p className={NOTE}>Add fuel or an item first.</p>}
    </div>
  );
}

function CodeNote({
  check,
  money,
  code,
  typed,
}: {
  check: CodeCheck;
  money: (n: number) => string;
  code: string;
  typed?: boolean;
}) {
  if (!code) return null;
  if (check.usedOn)
    return (
      <p
        role="alert"
        className="text-sm font-semibold text-red-700 dark:text-red-300"
      >
        {code} already paid for {check.usedOn}. It cannot be used twice.
      </p>
    );
  if (!typed) return null;
  return check.found ? (
    <p className="text-sm text-green-800 dark:text-green-300">
      Found in your M-PESA records: {money(check.found.amount)}.
    </p>
  ) : (
    <p className="text-sm text-amber-800 dark:text-amber-300">
      Not in your M-PESA records yet. Check that the message really came to the
      station's phone. It is compared when you import the statement.
    </p>
  );
}

function CreditChoice({
  id,
  accounts,
  onChoose,
  adds,
  money,
  children,
}: Props["credit"] & {
  adds: number;
  money: (n: number) => string;
  children: ReactNode;
}) {
  const a = accounts.find((x) => x.id === id);
  return (
    <div className="space-y-2">
      <select
        aria-label="Credit account"
        value={id}
        onChange={(e) => onChoose(e.target.value)}
        className={FIELD}
      >
        <option value="">Choose the customer</option>
        {accounts.map((x) => (
          <option key={x.id} value={x.id}>
            {x.customerName}
          </option>
        ))}
      </select>
      <p className={NOTE}>
        {a
          ? `Owes ${money(a.balanceUsed)} now, ${money(a.balanceUsed + (adds || 0))} after this sale.`
          : accounts.length
            ? "The sale is added to this customer's account."
            : "No credit accounts yet. Make one in Credit Management."}
      </p>
      {children}
    </div>
  );
}
