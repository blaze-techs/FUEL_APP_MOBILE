/* Sales Invoices: every sale of the till, as a receipt that can be seen,
 * printed and sent. The till keeps its sales in `pos_transactions`; the shop
 * checkout keeps them in the `sales_enhanced` table. Both are shown. */
import { Eye, FileSpreadsheet, Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDocumentSetup } from "@/react-app/components/InvoiceEditor";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { PdfDialog } from "@/react-app/components/PdfPreview";
import { Empty, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { buildInvoicePdf } from "@/react-app/lib/invoice-pdf";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { fetchSales } from "@/react-app/lib/pos-service";
import {
  posPaymentMethod,
  posSaleDate,
  recordDay,
} from "@/react-app/lib/record-fields";
import { formatNumber } from "@/react-app/utils/formatUtils";

export interface SaleReceipt {
  id: string;
  number: string;
  at: string;
  customer: string;
  phone: string;
  method: string;
  reference: string;
  items: Array<{ desc: string; qty: number; price: number; total: number }>;
  tax: number;
  discount: number;
  total: number;
}
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const METHODS: Record<string, string> = {
  cash: "Cash",
  mpesa: "M-PESA",
  card: "Card",
  credit: "On account",
  bank: "Bank transfer",
};
const methodName = (m: string) => METHODS[m?.toLowerCase()] || m || "Cash";

export const fromTill = (t: any): SaleReceipt => ({
  id: String(t.id),
  number: String(t.invoiceNumber || t.receiptNumber || t.receiptNo || t.id),
  at: String(posSaleDate(t) || ""),
  customer: t.customerName || t.customer || "",
  phone: t.customerPhone || "",
  method: methodName(posPaymentMethod(t)),
  reference: t.reference || t.mpesaCode || t.mpesaReceipt || "",
  items: (Array.isArray(t.items) ? t.items : []).map((i: any) => {
    const qty = num(i.quantity ?? i.qty ?? i.litres) || 1;
    const total = num(i.total ?? i.amount ?? qty * num(i.price));
    return {
      desc: String(i.name || i.desc || "Sale"),
      qty,
      price: num(i.price ?? i.unitPrice) || total / qty,
      total,
    };
  }),
  tax: num(t.totalVat ?? t.taxAmount ?? t.tax),
  discount: num(t.discount ?? t.discountAmount),
  total: num(t.total ?? t.totalAmount),
});
export const fromTable = (s: any): SaleReceipt => ({
  id: String(s.id),
  number: String(s.invoice_number || s.id),
  at: String(s.created_at || ""),
  customer: s.customers?.name || "",
  phone: s.customers?.phone || "",
  method: methodName(s.payment_method),
  reference: s.payment_reference || "",
  items: (Array.isArray(s.sale_items) ? s.sale_items : []).map((i: any) => {
    const qty = num(i.quantity) || 1;
    return {
      desc: String(i.product_name || i.description || "Sale item"),
      qty,
      price: num(i.total_amount) / qty,
      total: num(i.total_amount),
    };
  }),
  tax: num(s.tax_amount),
  discount: num(s.discount_amount),
  total: num(s.total_amount),
});

export default function SalesInvoices() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { company, currency } = useDocumentSetup();
  const symbol = getCurrencySymbol(currency);
  const period = useReportPeriod();
  const { data: till } = useCloudKV<any[]>("pos_transactions", stationId, []);
  const [table, setTable] = useState<SaleReceipt[]>([]);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState("all");
  const [limit, setLimit] = useState(25);
  const [viewing, setViewing] = useState<SaleReceipt | null>(null);

  const load = useCallback(async () => {
    if (!stationId) return;
    try {
      setTable(
        (await fetchSales(stationId, period.from, period.to)).map(fromTable),
      );
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [stationId, period.from, period.to]);
  useEffect(() => {
    setTable([]);
    void load();
  }, [load]);

  const sales = useMemo(() => {
    const mine = (Array.isArray(till) ? till : [])
      .filter((t) => t?.id && !t.voided)
      .map(fromTill);
    const have = new Set(mine.flatMap((s) => [s.id, s.number]));
    return [
      ...mine,
      ...table.filter((s) => !have.has(s.id) && !have.has(s.number)),
    ]
      .filter((s) => {
        const day = recordDay(s.at);
        return day >= period.from && day <= period.to;
      })
      .sort((a, b) => b.at.localeCompare(a.at));
  }, [till, table, period.from, period.to]);

  const q = search.trim().toLowerCase();
  const shown = sales.filter(
    (s) =>
      (method === "all" || s.method === method) &&
      (!q ||
        [
          s.number,
          s.customer,
          s.phone,
          s.reference,
          ...s.items.map((i) => i.desc),
        ]
          .join(" ")
          .toLowerCase()
          .includes(q)),
  );
  const sum = shown.reduce((t, s) => t + s.total, 0);
  const when = (s: SaleReceipt) => {
    const d = new Date(s.at);
    return s.at.length > 10 && !Number.isNaN(d.getTime())
      ? d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
      : recordDay(s.at);
  };

  return (
    <div className="space-y-4" data-ux-surface="sales-invoices">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Sales" value={shown.length} />
        <Stat label="Total" value={`${symbol} ${formatNumber(sum, 2)}`} />
        <Stat
          label="Tax in it"
          value={`${symbol} ${formatNumber(
            shown.reduce((t, s) => t + s.tax, 0),
            2,
          )}`}
        />
        <Stat
          label="Average sale"
          value={`${symbol} ${formatNumber(shown.length ? sum / shown.length : 0, 2)}`}
        />
      </div>
      {failed && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-100 p-3 text-sm text-amber-950">
          The sales of the shop checkout could not be read. Sales of the till
          are shown.
          <button
            type="button"
            className="underline"
            onClick={() => void load()}
          >
            <RefreshCw size={14} className="inline" /> Try again
          </button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <input
            aria-label="Search sales"
            placeholder="Receipt, customer, M-PESA code or item"
            className={`${inputClass} pl-9`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <PeriodPicker value={period.period} onChange={period.setPeriod} />
        <select
          aria-label="Paid by"
          className={`${inputClass} !w-auto`}
          value={method}
          onChange={(e) => setMethod(e.target.value)}
        >
          <option value="all">Any payment</option>
          {[...new Set(sales.map((s) => s.method))].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`sales-${period.from}-to-${period.to}.csv`, [
              [
                "Receipt",
                "When",
                "Customer",
                "Phone",
                "Items",
                "Paid by",
                "Reference",
                "Tax",
                "Discount",
                "Total",
              ],
              ...shown.map((s) => [
                s.number,
                when(s),
                s.customer,
                s.phone,
                s.items.map((i) => `${i.desc} x ${i.qty}`).join("; "),
                s.method,
                s.reference,
                s.tax,
                s.discount,
                s.total,
              ]),
            ])
          }
        >
          <FileSpreadsheet size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => navigateToTab("invoice", { subTab: "invoice" })}
        >
          <Plus size={16} /> New Invoice
        </button>
      </div>
      {shown.length === 0 ? (
        <Empty>No sales found in this period.</Empty>
      ) : (
        <ul className="card divide-y divide-gray-200 dark:divide-gray-700">
          {shown.slice(0, limit).map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
            >
              <span className="min-w-[10rem] flex-1">
                <span className="font-semibold">{s.number}</span>
                <span className="block text-sm text-gray-600 dark:text-gray-300">
                  {[
                    when(s),
                    s.customer || "Walk-in",
                    s.method,
                    s.items.map((i) => i.desc).join(", "),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              <span className="font-bold tabular-nums">
                {symbol} {formatNumber(s.total, 2)}
              </span>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setViewing(s)}
              >
                <Eye size={14} /> Preview
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <button
          type="button"
          className="btn btn-outline w-full"
          onClick={() => setLimit(limit + 25)}
        >
          Show more ({shown.length - limit} left)
        </button>
      )}
      {viewing && (
        <PdfDialog
          title={`Receipt ${viewing.number}`}
          onClose={() => setViewing(null)}
          build={() =>
            buildInvoicePdf({
              documentType: "receipt",
              companyData: company,
              currency,
              invoiceNumber: viewing.number,
              invoiceDate: when(viewing),
              customerName: viewing.customer || "Walk-in customer",
              customerPhone: viewing.phone,
              invoiceItems: viewing.items.length
                ? viewing.items
                : [
                    {
                      desc: "Sale",
                      qty: 1,
                      price: viewing.total,
                      total: viewing.total,
                    },
                  ],
              subtotal: viewing.total - viewing.tax + viewing.discount,
              taxAmount: viewing.tax,
              discount: viewing.discount,
              pricesIncludeTax: viewing.tax > 0,
              totalDue: viewing.total,
              notes: [
                `Paid by ${viewing.method}`,
                viewing.reference ? `Reference ${viewing.reference}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            })
          }
        />
      )}
    </div>
  );
}
