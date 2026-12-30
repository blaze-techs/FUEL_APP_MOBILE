/* CreditCustomerPortal — reverse-engineered Codelab FMS "personalised
 * portal for Credit Customer": a shareable read-only snapshot the station
 * owner can copy and send to a credit customer — their current balance,
 * limit, recent activity, and payment instructions. Unlike the internal
 * Credit Accounts view, this formats a customer-facing card + copies a
 * ready-to-send WhatsApp/SMS text. Uses live credit account data.
 */
import { Copy, Share2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import MiniSiteLink from "@/react-app/components/MiniSiteLink";
import CustomerAccountLinkPanel from "@/react-app/components/CustomerAccountLinkPanel";
import { miniSiteShareLine } from "@/react-app/lib/mini-site-service";
import {
  type CreditTransactionInput,
  type InvoiceInput,
} from "@/react-app/lib/customer-portal-service";
import { toastSuccess } from "@/react-app/lib/toast";
import { creditBalance, recordDay } from "@/react-app/lib/record-fields";
import CustomerRecordsList from "@/react-app/components/CustomerRecordsList";
import { useCustomerRecords } from "@/react-app/hooks/useCustomerRecords";

interface CreditAccountLike {
  id: string;
  customerName?: string;
  name?: string;
  creditLimit?: number;
  phone?: string;
  email?: string;
  status?: string;
  paymentInstructions?: string;
}

interface CreditTransactionLike {
  id: string;
  accountId: string;
  type: string;
  amount: number;
  description?: string;
  date?: string;
  createdAt?: string;
}

function formatMoney(currency: string, n: number): string {
  return `${currency}${n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function CreditCustomerPortal({
  initialAccountId = "",
}: {
  /** Preselects a customer when arriving from the Credit Accounts list. */
  initialAccountId?: string;
} = {}) {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol();
  // The station's saved invoices, so the customer's page can list what they
  // owe. FuelContext is already mounted app-wide, so this is not a new fetch.
  const invoices = useMemo(
    () =>
      // Invoices are keyed by number and do not carry it themselves.
      Object.entries(state.invoices || {}).map(([number, invoice]) => ({
        number,
        ...(invoice as object),
      })),
    [state.invoices],
  );

  const { data: accounts } = useCloudKV<CreditAccountLike[]>(
    "credit_accounts",
    stationId,
    [],
  );
  const { data: transactions } = useCloudKV<CreditTransactionLike[]>(
    "credit_transactions",
    stationId,
    [],
  );

  const [accountId, setAccountId] = useState(initialAccountId);

  // Arriving from the Credit Accounts list ("Account Page") preselects that
  // customer. Applied in an effect, not the initializer, so a later deep-link
  // into the already-mounted portal still switches accounts.
  useEffect(() => {
    if (initialAccountId) setAccountId(initialAccountId);
  }, [initialAccountId]);

  const account = (accounts || []).find((a) => a.id === accountId);
  const accountName = account
    ? account.customerName || account.name || "Customer"
    : "";

  const recent = useMemo(() => {
    if (!account) return [];
    return (transactions || [])
      .filter((t) => t.accountId === account.id)
      .sort((a, b) =>
        (b.date || b.createdAt || "").localeCompare(
          a.date || a.createdAt || "",
        ),
      )
      .slice(0, 5);
  }, [account, transactions]);

  const { records, nameShared } = useCustomerRecords(
    account ?? null,
    stationId,
  );
  const [openedAt] = useState(() => new Date().toISOString());

  const balance = creditBalance(account);
  const limit = account?.creditLimit ?? 0;
  const available = Math.max(0, limit - balance);
  const stationName = currentStation?.name || "Your fuel station";

  const portalText = useMemo(() => {
    if (!account) return "";
    // The station's public page carries the live prices and opening hours, so
    // appending it here means the customer gets one message, not two. It is
    // omitted entirely when nothing is published (miniSiteShareLine returns "").
    const siteLine = miniSiteShareLine(stationId, "Prices and opening hours:");
    const lines = [
      `${stationName} — Credit Account Statement`,
      `Customer: ${accountName}`,
      `Balance: ${formatMoney(currency, balance)} of ${formatMoney(currency, limit)} limit`,
      `Available credit: ${formatMoney(currency, available)}`,
      ``,
      `Recent activity:`,
      ...recent.map(
        (t) =>
          `- ${recordDay(t.date || t.createdAt)}: ${t.type} ${formatMoney(currency, t.amount)}${t.description ? ` (${t.description})` : ""}`,
      ),
      ``,
      `Please settle your balance at the station or via the agreed payment channel.`,
      ...(siteLine ? ["", siteLine] : []),
    ];
    return lines.join("\n");
  }, [
    account,
    accountName,
    balance,
    limit,
    available,
    recent,
    stationName,
    currency,
    stationId,
  ]);

  const copyPortal = async () => {
    if (!portalText) return;
    try {
      await navigator.clipboard.writeText(portalText);
      toastSuccess("Portal snapshot copied — paste into WhatsApp/SMS/email.");
    } catch {
      toastSuccess("Select and copy the snapshot text manually.");
    }
  };

  const shareWhatsApp = () => {
    if (!portalText) return;
    const phone = (account?.phone || "").replace(/\D/g, "");
    const url = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(portalText)}`
      : `https://wa.me/?text=${encodeURIComponent(portalText)}`;
    window.open(url, "_blank", "noopener");
  };

  return (
    <div className="card space-y-4 rounded border">
      <div className="flex items-center gap-2">
        <Share2 className="w-5 h-5 text-sky-500" />
        <div>
          <h4 className="font-bold text-gray-900 dark:text-white">
            Credit Customer Portal
          </h4>
          <p className="text-xs text-gray-500">
            See what a customer owes and share their account page and records
            with them.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="form-group !mb-0">
          <p className="text-xs text-gray-500">Customer account</p>
          <select
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
            className="px-2 py-1 rounded text-xs !min-h-0 h-8"
          >
            <option value="">Select account…</option>
            {(accounts || []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.customerName || a.name}
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={copyPortal}
          className="btn btn-secondary !p-2 !text-xs"
          disabled={!account}
        >
          <Copy className="w-3 h-3" /> Copy Snapshot
        </button>
        <button
          onClick={shareWhatsApp}
          className="btn btn-primary !p-2 !text-xs"
          disabled={!account}
        >
          <Share2 className="w-3 h-3" /> WhatsApp
        </button>
      </div>

      {account && (
        <div className="rounded border border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-900/20 p-4 space-y-2">
          <p className="font-semibold text-sm">
            {stationName} — Credit Account
          </p>
          <p className="text-sm">{accountName}</p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div>
              <p className="text-xs text-gray-500">Balance</p>
              <p className="font-bold text-red-600">
                {formatMoney(currency, balance)}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Limit</p>
              <p className="font-bold">{formatMoney(currency, limit)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Available</p>
              <p className="font-bold text-emerald-600">
                {formatMoney(currency, available)}
              </p>
            </div>
          </div>
          {recent.length > 0 && (
            <div className="text-xs space-y-0.5">
              <p className="font-semibold">Recent activity</p>
              {recent.map((t) => (
                <p key={t.id}>
                  {recordDay(t.date || t.createdAt)} — {t.type}{" "}
                  {formatMoney(currency, t.amount)}
                  {t.description ? ` (${t.description})` : ""}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {nameShared && (
        <p className="rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-900 dark:text-amber-200">
          More than one credit account is named {accountName}. Invoices, fuel
          statements and receipts are linked by name, so they are left out to
          avoid showing one customer another's records. Give each account a
          different name to include them.
        </p>
      )}

      {account && records.length > 0 && (
        <CustomerRecordsList
          records={records}
          party={{
            stationName,
            customerName: accountName,
            currencySymbol: currency,
            asAt: openedAt,
          }}
        />
      )}

      {/* Shareable account PAGE for this one customer — the second mini site.
          Unlike the snapshot above (static text), this is a real link the
          customer opens to see their own balance; unguessable, expiring and
          revocable. */}
      <CustomerAccountLinkPanel
        account={
          account
            ? {
                id: account.id,
                customerName: account.customerName || account.name,
                balance,
                creditLimit: account.creditLimit,
                status: account.status,
                phone: account.phone,
                paymentInstructions: account.paymentInstructions,
              }
            : null
        }
        transactions={(transactions || []) as CreditTransactionInput[]}
        invoices={invoices as InvoiceInput[]}
        station={{
          name: currentStation?.name,
          phone: currentStation?.phone,
          email: currentStation?.email,
        }}
        stationId={stationId}
        currencySymbol={currency}
      />

      {/* The same public link that goes out in the statement above — shown
          here so the owner can preview or send it on its own. */}
      <MiniSiteLink variant="inline" className="pt-1" />
    </div>
  );
}
