/**
 * CustomerAccount — the PUBLIC, no-login account page for ONE customer.
 *
 * This is the second mini site, and it is deliberately not the station page:
 * the station page (`/site/<slug>`) advertises the business to anyone, while
 * this shows one named customer their own balance and recent activity. It is
 * reached through an unguessable, expiring, revocable link the owner sends.
 *
 * Render rules that keep it honest and private:
 *  • The document is read through the SERVER resolver, never the public bucket,
 *    so expiry and revocation cannot be bypassed by fetching storage directly.
 *  • Always `noindex` — a private balance must never appear in a search result.
 *  • Figures shown are the snapshot the owner issued, stamped with an "as at"
 *    time, so nothing reads as a live balance.
 *  • Missing data is omitted, never substituted (no invented limit or balance).
 *  • No customer-identifying detail is logged or put in the URL beyond the token.
 */

import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import {
  Loader2,
  AlertTriangle,
  Wallet,
  CalendarClock,
  Phone,
  Mail,
  Copy,
  Check,
  ArrowDownLeft,
  ArrowUpRight,
  FileText,
  MessageCircle,
} from "lucide-react";
import {
  fetchCustomerPortalDoc,
  recordCustomerPortalView,
  customerPortalUrl,
  type CustomerPortalDocument,
} from "@/react-app/lib/customer-portal-service";
import { intlPhone } from "@/react-app/lib/intl-phone";
import { whatsappLink } from "@/react-app/lib/mini-site-service";
import CustomerRecordsList from "@/react-app/components/CustomerRecordsList";

type LoadState = "loading" | "missing" | "ready";

function money(symbol: string, n: number): string {
  const value = Number.isFinite(n) ? n : 0;
  return `${symbol} ${value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  return new Date(t).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Force noindex for this page, always — it is private data. */
function useAlwaysNoindex() {
  useEffect(() => {
    const el = document.head.querySelector<HTMLMetaElement>(
      'meta[name="robots"]',
    );
    if (el) el.setAttribute("content", "noindex, nofollow");
    else {
      const meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      meta.setAttribute("content", "noindex, nofollow");
      document.head.appendChild(meta);
    }
    const canonical = document.head.querySelector('link[rel="canonical"]');
    canonical?.remove();
  }, []);
}

export default function CustomerAccount() {
  const { token = "" } = useParams();
  const [state, setState] = useState<LoadState>("loading");
  const [doc, setDoc] = useState<CustomerPortalDocument | null>(null);
  const [copied, setCopied] = useState(false);
  // Guards the view counter against React's double-invoked effects in dev,
  // which would otherwise record two views for one visit.
  const countedRef = useRef(false);
  const [wrong, setWrong] = useState(false);

  useAlwaysNoindex();

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    setDoc(null);
    // Opened again after a while: the station may have written something new.
    const again = () => {
      if (document.visibilityState !== "visible") return;
      void fetchCustomerPortalDoc(token).then(
        (d) => !cancelled && d && setDoc(d),
      );
    };
    document.addEventListener("visibilitychange", again);
    (async () => {
      const found = await fetchCustomerPortalDoc(token);
      if (cancelled) return;
      if (!found) {
        // A revoked and an expired link are both "not available"; we do not
        // distinguish an unknown token from a dead one beyond the generic body.
        setState("missing");
        return;
      }
      setDoc(found);
      setState("ready");

      // Best-effort, once per page load. Never blocks rendering.
      if (!countedRef.current) {
        countedRef.current = true;
        void recordCustomerPortalView(token);
      }
    })();
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", again);
    };
  }, [token]);

  useEffect(() => {
    document.title = doc
      ? `Account — ${doc.stationName || "Station"}`
      : "Account link — FuelPro";
  }, [doc]);

  if (state === "loading") {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-[#0a0e17] flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" />
          <p className="mt-3 text-sm text-gray-500 dark:text-gray-400">
            Loading your account…
          </p>
        </div>
      </div>
    );
  }

  if (state === "missing" || !doc) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-[#0a0e17] flex items-center justify-center p-6">
        <div className="max-w-md w-full text-center">
          <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
          <h1 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">
            This account link is not available
          </h1>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
            The link may have ended, or you may be without a connection. Ask the
            station to send you a new one.
          </p>
          <button
            type="button"
            className="btn btn-outline mx-auto mt-4"
            onClick={() => window.location.reload()}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const hasLimit = typeof doc.utilisation === "number";
  const utilisation = hasLimit ? Math.max(0, doc.utilisation as number) : 0;
  const barWidth = hasLimit ? Math.min(100, utilisation) : 0;
  const overLimit = hasLimit && doc.balance > doc.creditLimit;
  // Count only what is shown; `invoices` may be absent on links issued before
  // this field existed, so it is treated as empty rather than undefined.
  const outstandingCount = (doc.invoices || []).filter(
    (inv) => inv.status !== "paid",
  ).length;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-[#0a0e17]">
      <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Header: who this is from */}
        <header className="flex items-start justify-between gap-3">
          {doc.logoUrl && !wrong && (
            <img
              src={doc.logoUrl}
              alt=""
              onError={() => setWrong(true)}
              className="h-14 w-14 shrink-0 rounded-lg bg-white object-contain p-1"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Your account with
            </p>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white truncate">
              {doc.stationName || "Your station"}
            </h1>
            <p className="text-sm text-gray-600 dark:text-gray-400 truncate">
              {doc.customerName}
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(customerPortalUrl(doc.token))
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  })
                  .catch(() => {});
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-sm text-gray-700 dark:text-gray-300"
              aria-label="Copy account link"
            >
              {copied ? (
                <Check className="w-4 h-4 text-emerald-500" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>
        </header>

        {/* Balance card */}
        <section className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 p-5">
          <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
            <Wallet className="w-4 h-4" />
            <span className="text-sm">
              {doc.balance < 0 ? "Paid ahead" : "To be paid"}
            </span>
          </div>
          <p className="mt-1 text-3xl font-bold text-gray-900 dark:text-white tabular-nums">
            {money(doc.currencySymbol, Math.abs(doc.balance))}
          </p>
          {(doc.overdue || 0) > 0 && (
            <p className="mt-1 text-sm font-medium text-red-700 dark:text-red-300">
              {money(doc.currencySymbol, doc.overdue || 0)} of this is late
              {doc.oldestDays
                ? `, the oldest part for ${doc.oldestDays} days`
                : ""}
              .
            </p>
          )}
          {doc.balance > 0 && !(doc.overdue || 0) && (doc.terms || 0) > 0 && (
            <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">
              Each purchase is to be paid within {doc.terms} days.
            </p>
          )}

          {hasLimit ? (
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-400">
                <span>Limit {money(doc.currencySymbol, doc.creditLimit)}</span>
                <span className={overLimit ? "text-red-600" : ""}>
                  {utilisation}% used
                </span>
              </div>
              <div className="mt-1.5 h-2 rounded-full bg-gray-100 dark:bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full ${overLimit ? "bg-red-500" : "bg-emerald-500"}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
              {overLimit && (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400">
                  Balance exceeds the agreed limit by{" "}
                  {money(doc.currencySymbol, doc.balance - doc.creditLimit)}.
                </p>
              )}
            </div>
          ) : (
            <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
              No credit limit is set on this account.
            </p>
          )}

          <p className="mt-3 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-500">
            <CalendarClock className="w-3.5 h-3.5" />
            From the books of{" "}
            {new Date(doc.asAt).toLocaleString("en-GB", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            {/active/i.test(doc.status) ? "" : `. Account: ${doc.status}`}
          </p>
        </section>

        {/* Payment instructions + channels + contact (only what the station
            configured — a wrong paybill number sends money to a stranger). */}
        {(doc.paymentInstructions ||
          doc.paymentMethods.length > 0 ||
          doc.stationPhone ||
          doc.stationEmail) && (
          <section className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 p-5 space-y-3">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
              Pay your account
            </h2>
            {doc.paymentInstructions && (
              <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-line">
                {doc.paymentInstructions}
              </p>
            )}
            {doc.paymentMethods.length > 0 && (
              <ul className="space-y-2">
                {doc.paymentMethods.map((m) => (
                  <li
                    key={`${m.kind}-${m.number}`}
                    className="rounded-lg border border-gray-200 dark:border-white/10 px-3 py-2"
                  >
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {m.label}
                    </p>
                    <p className="flex items-center justify-between gap-2 font-mono text-base font-semibold text-gray-900 dark:text-white">
                      {m.number}
                      <button
                        type="button"
                        aria-label={`Copy the number ${m.number}`}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 dark:border-white/10"
                        onClick={() =>
                          void navigator.clipboard?.writeText(m.number)
                        }
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                    </p>
                    {m.accountRef && (
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {m.kind === "bank" ? "Name" : "Account"}: {m.accountRef}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {doc.stationPhone && doc.balance > 0 && (
              <PaidNote doc={doc} phone={doc.stationPhone} />
            )}
            <div className="flex flex-wrap gap-2">
              {doc.stationPhone && (
                <a
                  href={`tel:${doc.stationPhone.replace(/[^\d+]/g, "")}`}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-emerald-700 !text-white text-sm"
                  aria-label="Call the station"
                >
                  <Phone className="w-4 h-4" /> Call station
                </a>
              )}
              {doc.stationEmail && (
                <a
                  href={`mailto:${doc.stationEmail}?subject=${encodeURIComponent(
                    `Account query — ${doc.customerName}`,
                  )}&body=${encodeURIComponent(
                    `Hello ${doc.stationName || "there"},\n\nI have a query about my account.\n\nAccount: ${doc.customerName}\nBalance shown: ${money(doc.currencySymbol, doc.balance)}\n\nMy question:\n`,
                  )}`}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 dark:border-white/10 text-sm text-gray-700 dark:text-gray-300"
                  aria-label="Email the station about this account"
                >
                  <Mail className="w-4 h-4" /> Message station
                </a>
              )}
              {doc.stationPhone && (
                <a
                  href={`https://wa.me/${intlPhone(doc.stationPhone, doc.country)}?text=${encodeURIComponent(
                    `Hello ${doc.stationName || "there"}, I have a query about the account of ${doc.customerName} (balance ${money(doc.currencySymbol, doc.balance)}).`,
                  )}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-gray-200 dark:border-white/10 text-sm text-gray-700 dark:text-gray-300"
                  aria-label="Message the station on WhatsApp"
                >
                  <MessageCircle className="w-4 h-4" /> WhatsApp
                </a>
              )}
            </div>
          </section>
        )}

        {/* Statement summary — totals over exactly the rows listed below, so
            the figures and the list can never disagree. */}
        {doc.statement && (
          <section className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 p-5">
            <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
              <FileText className="w-4 h-4" />
              <span className="text-sm">Statement summary</span>
            </div>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Purchases
                </p>
                <p className="text-sm font-semibold text-gray-900 dark:text-white tabular-nums">
                  {money(doc.currencySymbol, doc.statement.purchases)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Payments
                </p>
                <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {money(doc.currencySymbol, doc.statement.payments)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Entries
                </p>
                <p className="text-sm font-semibold text-gray-900 dark:text-white tabular-nums">
                  {doc.statement.count}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Net movement
                </p>
                <p className="text-sm font-semibold text-gray-900 dark:text-white tabular-nums">
                  {money(doc.currencySymbol, doc.statement.net)}
                </p>
              </div>
            </div>
            {doc.statement.from && (
              <p className="mt-3 text-xs text-gray-500 dark:text-gray-500">
                Covering {shortDate(doc.statement.from)} –{" "}
                {shortDate(doc.statement.to)}
              </p>
            )}
          </section>
        )}

        {(doc.records || []).length > 0 && (
          <CustomerRecordsList
            records={doc.records || []}
            party={{
              stationName: doc.stationName || "Station",
              customerName: doc.customerName,
              currencySymbol: doc.currencySymbol,
              asAt: doc.asAt,
              logo: doc.logoUrl,
            }}
          />
        )}

        {/* Invoices — which ones are outstanding, and for how much. */}
        {doc.invoices.length > 0 && (
          <section className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5">
            <div className="px-5 py-3 border-b border-gray-100 dark:border-white/10">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
                Invoices
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {outstandingCount > 0
                  ? `${outstandingCount} awaiting payment`
                  : "All settled"}
              </p>
            </div>
            <ul className="divide-y divide-gray-100 dark:divide-white/10">
              {doc.invoices.map((inv) => {
                const paid = inv.status === "paid";
                return (
                  <li
                    key={inv.number}
                    className="px-5 py-3 flex items-center gap-3"
                  >
                    <span className="min-w-0 flex-1">
                      <p className="text-sm text-gray-900 dark:text-white truncate">
                        {inv.number || "Invoice"}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {shortDate(inv.date)}
                        {!paid && inv.due ? `, due ${shortDate(inv.due)}` : ""}
                      </p>
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full ${
                        paid
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                          : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
                      }`}
                    >
                      {inv.state || (paid ? "Paid" : "Unpaid")}
                    </span>
                    <span className="text-sm font-medium text-gray-900 dark:text-white tabular-nums">
                      {money(
                        doc.currencySymbol,
                        paid ? inv.amount : (inv.left ?? inv.amount),
                      )}
                      {!paid &&
                        inv.left !== undefined &&
                        inv.left < inv.amount && (
                          <span className="block text-xs font-normal text-gray-600 dark:text-gray-400">
                            left of {money(doc.currencySymbol, inv.amount)}
                          </span>
                        )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Recent activity */}
        <section className="rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5">
          <div className="px-5 py-3 border-b border-gray-100 dark:border-white/10">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
              Recent activity
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Your last {doc.transactions.length}{" "}
              {doc.transactions.length === 1 ? "entry" : "entries"}
            </p>
          </div>
          {doc.transactions.length === 0 ? (
            <p className="px-5 py-6 text-sm text-gray-500 dark:text-gray-400">
              No activity recorded on this account yet.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 dark:divide-white/10">
              {doc.transactions.map((t, i) => {
                const isPayment = t.type === "payment";
                return (
                  <li
                    key={`${t.date}-${i}`}
                    className="px-5 py-3 flex items-center gap-3"
                  >
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        isPayment
                          ? "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : "bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300"
                      }`}
                    >
                      {isPayment ? (
                        <ArrowDownLeft className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-gray-900 dark:text-white truncate">
                        {t.description || (isPayment ? "Payment" : "Purchase")}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {shortDate(t.date)}
                      </p>
                    </div>
                    <span
                      className={`text-sm font-medium tabular-nums ${isPayment ? "text-emerald-600 dark:text-emerald-400" : "text-gray-900 dark:text-white"}`}
                    >
                      {isPayment ? "−" : "+"}
                      {money(doc.currencySymbol, Math.abs(t.amount))}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <footer className="text-center text-xs text-gray-500 dark:text-gray-500 pb-6">
          <p>
            This statement was issued by {doc.stationName || "your station"} and
            is valid until {shortDate(doc.expiresAt)}.
          </p>
          <p className="mt-1">
            New purchases and payments appear after the station has written them
            down. Something wrong? Tell the station.
          </p>
        </footer>
      </div>
    </div>
  );
}

/** Tells the station about a payment, with what it needs to find it. */
function PaidNote({
  doc,
  phone,
}: {
  doc: CustomerPortalDocument;
  phone: string;
}) {
  const [amount, setAmount] = useState("");
  const [code, setCode] = useState("");
  const text = `Hello ${doc.stationName}, I paid ${doc.currencySymbol} ${amount} for the account of ${doc.customerName}.${code ? ` The payment code is ${code.toUpperCase()}.` : ""} Please write it in my account.`;
  const field =
    "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-gray-900 dark:border-white/20 dark:bg-white/5 dark:text-white";
  const ok = Number(amount) > 0;
  return (
    <details className="rounded-lg border border-gray-200 p-3 dark:border-white/10">
      <summary className="min-h-8 cursor-pointer text-sm font-medium text-gray-900 dark:text-white">
        I have paid, tell the station
      </summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-gray-800 dark:text-gray-200">
          Amount
          <input
            className={field}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
          />
        </label>
        <label className="text-sm text-gray-800 dark:text-gray-200">
          M-PESA or bank code
          <input
            className={`${field} uppercase`}
            autoCapitalize="characters"
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/[^\w-]/g, "").slice(0, 30))
            }
          />
        </label>
      </div>
      <a
        aria-disabled={!ok}
        className={`btn btn-primary mt-3 ${ok ? "" : "pointer-events-none opacity-50"}`}
        href={
          ok ? whatsappLink(intlPhone(phone, doc.country), text) : undefined
        }
        target="_blank"
        rel="noopener noreferrer"
      >
        <MessageCircle className="h-4 w-4" /> Send on WhatsApp
      </a>
      <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">
        Your balance changes after the station has checked the payment.
      </p>
    </details>
  );
}
