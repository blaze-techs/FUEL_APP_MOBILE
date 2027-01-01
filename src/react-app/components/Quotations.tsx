/* Quotations, from draft to invoice, with the preview next to the form. Kept
 * per station in `quotations`. */
import {
  Check,
  Eye,
  FilePlus2,
  FileText,
  MessageCircle,
  Pencil,
  Save,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  blankLine,
  CustomerFields,
  filledLines,
  LineItems,
  Sums,
  type Customer,
  type Line,
} from "@/react-app/components/DocumentFields";
import { useDocumentSetup } from "@/react-app/components/InvoiceEditor";
import { LivePreview, PdfDialog } from "@/react-app/components/PdfPreview";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  buildDocumentNumber,
  PDF_TEMPLATES,
  type PdfTemplate,
} from "@/react-app/lib/invoice-config";
import {
  buildInvoicePdf,
  type InvoicePdfData,
} from "@/react-app/lib/invoice-pdf";
import { sumsOf } from "@/react-app/lib/invoices";
import {
  navigateToTab,
  type InvoicePrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import { recordDay } from "@/react-app/lib/record-fields";
import { recordLinkWorkflows } from "@/react-app/lib/record-relationship-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { getSupabaseClient } from "@/supabase/client";

export type QuoteStatus =
  "draft" | "sent" | "accepted" | "declined" | "expired";

export interface Quotation {
  id: string;
  quoteNumber: string;
  customerName: string;
  customerAddress: string;
  customerPhone: string;
  date: string;
  validUntil: string;
  items: Line[];
  status: QuoteStatus;
  notes: string;
  termsConditions: string;
  currency: string;
  subtotalAmount?: number;
  taxRate?: number;
  taxAmount?: number;
  totalAmount: number;
  createdAt: string;
  sourceInvoiceId?: string;
  sourceInvoiceNumber?: string;
  customerId?: string;
  convertedInvoiceId?: string;
  convertedAt?: string;
}

const LABELS: Record<QuoteStatus, string> = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
};
const TONES: Record<QuoteStatus, string> = {
  draft: "bg-gray-200 text-gray-800",
  sent: "bg-blue-100 text-blue-900",
  accepted: "bg-emerald-100 text-emerald-900",
  declined: "bg-red-100 text-red-900",
  expired: "bg-amber-100 text-amber-900",
};
const NOBODY: Customer = { name: "", address: "", phone: "" };
const after = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** One not answered in time has expired. Older ones keep dd/mm/yyyy. */
const statusOf = (q: Quotation, today: string): QuoteStatus => {
  const until = recordDay(q.validUntil);
  return (q.status === "draft" || q.status === "sent") && until && until < today
    ? "expired"
    : q.status;
};

export default function Quotations({
  prefill,
  onPrefillConsumed,
}: {
  prefill?: InvoicePrefill | null;
  onPrefillConsumed?: () => void;
}) {
  const { currentStation } = useStations();
  const { state, dispatch } = useFuel();
  const stationId = currentStation?.id;
  const {
    config,
    saveConfig,
    currency: stationCurrency,
    company,
  } = useDocumentSetup();
  const { data, setData } = useCloudKV<Quotation[]>(
    "quotations",
    stationId,
    [],
  );
  const quotes = useMemo(
    () => (Array.isArray(data) ? data.filter((q) => q?.id) : []),
    [data],
  );
  const today = todayLocalISO();

  const [editing, setEditing] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer>(NOBODY);
  const [date, setDate] = useState(today);
  const [until, setUntil] = useState(after(today, 30));
  const [taxRate, setTaxRate] = useState(0);
  const [items, setItems] = useState<Line[]>([blankLine()]);
  const [notes, setNotes] = useState<string | null>(null);
  const [terms, setTerms] = useState<string | null>(null);
  const [currency, setCurrency] = useState("");
  const source = useRef<InvoicePrefill | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QuoteStatus | "all">("all");
  const [viewing, setViewing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Quotation | null>(null);
  const [limit, setLimit] = useState(25);

  const nextNumber = useMemo(() => {
    // Invoices and quotations counted under one prefix got the same numbers.
    const numbering =
      config.numbering.prefix.trim().toUpperCase() === "INV"
        ? { ...config.numbering, prefix: "QUO" }
        : { ...config.numbering, prefix: `${config.numbering.prefix}Q` };
    const used = new Set(quotes.map((q) => q.quoteNumber));
    let n = Math.max(1, config.quotationNextNumber);
    while (used.has(buildDocumentNumber(numbering, n))) n += 1;
    return { n, text: buildDocumentNumber(numbering, n) };
  }, [config, quotes]);

  const clear = () => {
    source.current = null;
    setEditing(null);
    setCustomer(NOBODY);
    setDate(todayLocalISO());
    setUntil(after(todayLocalISO(), 30));
    setTaxRate(0);
    setItems([blankLine()]);
    setNotes(null);
    setTerms(null);
    setCurrency("");
  };

  // An invoice copied into a new quotation.
  useEffect(() => {
    if (!prefill) return;
    clear();
    source.current = prefill;
    setCustomer({
      name: prefill.customerName || "",
      address: prefill.customerAddress || "",
      phone: prefill.customerPhone || "",
    });
    setTaxRate(Math.min(100, Math.max(0, Number(prefill.taxRate) || 0)));
    setCurrency(prefill.currency || "");
    if (prefill.items?.length)
      setItems(
        prefill.items.map((i) => ({
          desc: String(i.desc || ""),
          qty: Number(i.qty) || 0,
          price: Number(i.price) || 0,
          total: Number(i.total) || 0,
        })),
      );
    onPrefillConsumed?.();
  }, [prefill]);

  const lines = filledLines(items);
  const sums = sumsOf(lines, taxRate);
  const code = currency || stationCurrency;
  const old = quotes.find((q) => q.id === editing);

  const pdfOf = (q: Quotation): InvoicePdfData => ({
    documentType: "quotation",
    companyData: company,
    currency: q.currency || stationCurrency,
    invoiceNumber: q.quoteNumber,
    invoiceDate: recordDay(q.date) || q.date,
    validUntil: recordDay(q.validUntil) || q.validUntil,
    customerName: q.customerName,
    customerAddress: q.customerAddress,
    customerPhone: q.customerPhone,
    invoiceItems: q.items,
    subtotal: q.subtotalAmount,
    taxRate: q.taxRate,
    taxAmount: q.taxAmount,
    totalDue: q.totalAmount,
    paymentTerms: config.defaultPaymentTerms,
    notes: q.notes,
    termsConditions: q.termsConditions,
    bankDetails: config.bankDetails,
    invoiceTemplate: config.quotationTemplate,
  });
  const draft: Quotation = {
    status: "draft",
    createdAt: "",
    ...old,
    id: old?.id || "",
    quoteNumber: old?.quoteNumber || nextNumber.text,
    customerName: customer.name.trim(),
    customerAddress: customer.address.trim(),
    customerPhone: customer.phone.trim(),
    date,
    validUntil: until,
    items: lines,
    notes: notes ?? config.defaultCustomerNotes,
    termsConditions: terms ?? config.defaultTermsConditions,
    currency: code,
    subtotalAmount: sums.subtotal,
    taxRate,
    taxAmount: sums.tax,
    totalAmount: sums.total,
  };
  const draftPdf = pdfOf(draft);

  const save = () => {
    if (!draft.customerName) return toastError("Enter the customer.");
    if (!lines.length || !(sums.total > 0))
      return toastError("Add an item with a quantity and a price.");
    const empty = lines.find((l) => !(Number(l.qty) > 0));
    if (empty)
      return toastError(`Enter the quantity of ${empty.desc || "each item"}.`);
    if (until < date)
      return toastError("It ends before the date of the quotation.");
    const now = new Date().toISOString();
    const key = draft.customerPhone || draft.customerName;
    const known: any = state.clients[key];
    const customerId =
      old?.customerId ||
      source.current?.customerId ||
      known?.id ||
      `cust_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const q: Quotation = {
      ...draft,
      id:
        old?.id ||
        `quo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      customerId,
      createdAt: old?.createdAt || now,
      sourceInvoiceId: old?.sourceInvoiceId || source.current?.sourceInvoiceId,
      sourceInvoiceNumber:
        old?.sourceInvoiceNumber || source.current?.sourceInvoiceNumber,
    };
    setData((list) =>
      old
        ? (list || []).map((x) => (x.id === q.id ? q : x))
        : [...(list || []), q],
    );
    if (!old) saveConfig({ quotationNextNumber: nextNumber.n + 1 });
    dispatch({
      type: "SET_CLIENTS",
      payload: {
        ...state.clients,
        [key]: {
          ...known,
          id: customerId,
          name: q.customerName,
          phone: q.customerPhone || known?.phone || "",
          address: q.customerAddress || known?.address || "",
          email: known?.email || "",
          company: known?.company || q.customerName,
          createdAt: known?.createdAt || now,
          updatedAt: now,
        },
      },
    });
    toastSuccess(`Quotation ${q.quoteNumber} saved.`);
    const invoiceId = old ? undefined : source.current?.sourceInvoiceId;
    clear();
    // Links for the records of other tabs. The quotation is kept without them.
    if (stationId)
      void (async () => {
        const { data: auth } = await getSupabaseClient().auth.getUser();
        const userId = auth.user?.id;
        if (!userId) return;
        await recordLinkWorkflows.customerToDocument({
          stationId,
          customerId,
          documentType: "quotation",
          documentId: q.id,
          userId,
        });
        if (invoiceId)
          await recordLinkWorkflows.invoiceToQuotation({
            stationId,
            invoiceId,
            quotationId: q.id,
            userId,
          });
      })().catch((e) => console.error("Quotation links were not saved:", e));
  };

  const edit = (q: Quotation) => {
    source.current = null;
    setEditing(q.id);
    setCustomer({
      name: q.customerName,
      address: q.customerAddress || "",
      phone: q.customerPhone || "",
    });
    setDate(recordDay(q.date) || today);
    setUntil(recordDay(q.validUntil) || after(today, 30));
    setTaxRate(Number(q.taxRate) || 0);
    setNotes(q.notes || "");
    setTerms(q.termsConditions || "");
    setCurrency(q.currency || "");
    setItems(q.items.map((i) => ({ ...i })));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const mark = (q: Quotation, status: QuoteStatus) =>
    setData((list) =>
      (list || []).map((x) => (x.id === q.id ? { ...x, status } : x)),
    );
  const toInvoice = (q: Quotation) =>
    navigateToTab("invoice", {
      customerName: q.customerName,
      customerId: q.customerId,
      customerAddress: q.customerAddress,
      customerPhone: q.customerPhone,
      items: q.items.map((i) => ({
        desc: i.desc,
        qty: Number(i.qty) || 0,
        price: Number(i.price) || 0,
      })),
      taxRate: q.taxRate ?? 0,
      currency: q.currency,
      sourceQuotationId: q.id,
      sourceQuotationNumber: q.quoteNumber,
    } satisfies InvoicePrefill);
  const send = (q: Quotation) => {
    const s = getCurrencySymbol(q.currency || stationCurrency);
    const text = [
      `${company.name || "FuelPro"}: quotation ${q.quoteNumber}`,
      `For ${q.customerName}`,
      ...q.items.map(
        (i) =>
          `${i.desc}: ${i.qty} x ${formatNumber(Number(i.price) || 0, 2)} = ${formatNumber(Number(i.total) || 0, 2)}`,
      ),
      ...(q.taxAmount
        ? [`Tax ${q.taxRate}%: ${s} ${formatNumber(q.taxAmount, 2)}`]
        : []),
      `Total: ${s} ${formatNumber(q.totalAmount, 2)}`,
      `Valid until ${recordDay(q.validUntil) || q.validUntil}`,
    ].join("\n");
    window.open(
      q.customerPhone
        ? buildWhatsAppWebUrl(q.customerPhone, text)
        : `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener",
    );
    if (q.status === "draft") mark(q, "sent");
  };

  const q = search.trim().toLowerCase();
  const listed = quotes
    .map((x) => ({ quote: x, status: statusOf(x, today) }))
    .filter(
      (x) =>
        (filter === "all" || x.status === filter) &&
        (!q ||
          (x.quote.quoteNumber || "").toLowerCase().includes(q) ||
          (x.quote.customerName || "").toLowerCase().includes(q)),
    )
    .sort((a, b) =>
      (b.quote.createdAt || "").localeCompare(a.quote.createdAt || ""),
    );
  const worth = (s: QuoteStatus[]) =>
    quotes
      .filter((x) => s.includes(statusOf(x, today)))
      .reduce((t, x) => t + (Number(x.totalAmount) || 0), 0);
  const answered = quotes.filter((x) =>
    ["accepted", "declined"].includes(x.status),
  );
  const symbol = getCurrencySymbol(stationCurrency);
  const view = quotes.find((x) => x.id === viewing);

  return (
    <div className="space-y-6">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form
          className="card space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-bold">
              {old ? `Change quotation ${old.quoteNumber}` : "New quotation"}
            </h3>
            <button type="button" className="btn btn-outline" onClick={clear}>
              <FilePlus2 size={16} /> {old ? "Stop changing" : "Clear"}
            </button>
          </div>
          <CustomerFields value={customer} onChange={setCustomer} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Date">
              <input
                type="date"
                required
                className={inputClass}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field
              label="Valid until"
              hint={
                <span className="flex gap-2">
                  {[7, 14, 30, 60].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="underline"
                      onClick={() => setUntil(after(date || today, n))}
                    >
                      {n} days
                    </button>
                  ))}
                </span>
              }
            >
              <input
                type="date"
                required
                className={inputClass}
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </Field>
            <Field label="Look">
              <select
                className={inputClass}
                value={config.quotationTemplate}
                onChange={(e) =>
                  saveConfig({
                    quotationTemplate: e.target.value as PdfTemplate,
                  })
                }
              >
                {Object.values(PDF_TEMPLATES).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <LineItems
            items={items}
            onChange={setItems}
            currency={code}
            customer={customer.name}
          />
          <Sums {...sums} taxRate={taxRate} currency={code} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Tax (%)">
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                className={inputClass}
                value={taxRate || ""}
                placeholder="0"
                onChange={(e) =>
                  setTaxRate(
                    Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                  )
                }
              />
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <textarea
                rows={2}
                className={inputClass}
                value={draft.notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <Field label="Terms and conditions" className="sm:col-span-3">
              <textarea
                rows={2}
                className={inputClass}
                value={draft.termsConditions}
                onChange={(e) => setTerms(e.target.value)}
              />
            </Field>
          </div>
          <button type="submit" className="btn btn-primary">
            <Save size={16} /> {old ? "Save changes" : "Save quotation"}
          </button>
        </form>
        <LivePreview
          build={() => buildInvoicePdf(draftPdf)}
          signature={JSON.stringify(draftPdf)}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Waiting for an answer"
          value={`${symbol} ${formatNumber(worth(["draft", "sent"]), 2)}`}
        />
        <Stat
          label="Accepted"
          tone="good"
          value={`${symbol} ${formatNumber(worth(["accepted"]), 2)}`}
        />
        <Stat
          label="Accepted of those answered"
          value={
            answered.length
              ? `${Math.round((answered.filter((x) => x.status === "accepted").length / answered.length) * 100)}%`
              : "None yet"
          }
        />
        <Stat label="Quotations" value={quotes.length} />
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
            />
            <input
              aria-label="Search quotations"
              placeholder="Number or customer"
              className={`${inputClass} pl-9`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Show"
            className={`${inputClass} !w-auto`}
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">All quotations</option>
            {Object.entries(LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {listed.length === 0 ? (
          <Empty>
            {quotes.length ? "No quotation matches." : "No quotations yet."}
          </Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {listed.slice(0, limit).map(({ quote: x, status }) => (
              <li key={x.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="min-w-[10rem] flex-1">
                    <span className="font-semibold">{x.quoteNumber}</span>{" "}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[status]}`}
                    >
                      {LABELS[status]}
                    </span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {[
                        x.customerName,
                        recordDay(x.date),
                        `valid until ${recordDay(x.validUntil) || x.validUntil}`,
                        x.convertedInvoiceId
                          ? `invoice ${x.convertedInvoiceId}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums">
                    {getCurrencySymbol(x.currency || stationCurrency)}{" "}
                    {formatNumber(x.totalAmount || 0, 2)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setViewing(x.id)}
                  >
                    <Eye size={14} /> Preview
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => send(x)}
                  >
                    <MessageCircle size={14} /> WhatsApp
                  </button>
                  {status === "draft" && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => mark(x, "sent")}
                    >
                      <Send size={14} /> Mark sent
                    </button>
                  )}
                  {status !== "accepted" && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => mark(x, "accepted")}
                    >
                      <Check size={14} /> Accepted
                    </button>
                  )}
                  {(status === "draft" || status === "sent") && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => mark(x, "declined")}
                    >
                      <X size={14} /> Declined
                    </button>
                  )}
                  {status === "accepted" && !x.convertedInvoiceId && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => toInvoice(x)}
                    >
                      <FileText size={14} /> Make invoice
                    </button>
                  )}
                  {!x.convertedInvoiceId && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => edit(x)}
                    >
                      <Pencil size={14} /> Change
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm text-red-700 dark:text-red-400"
                    onClick={() => setDeleting(x)}
                  >
                    <Trash2 size={14} /> Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {listed.length > limit && (
          <button
            type="button"
            className="btn btn-outline w-full"
            onClick={() => setLimit(limit + 25)}
          >
            Show more ({listed.length - limit} left)
          </button>
        )}
      </div>
      {view && (
        <PdfDialog
          title={`Quotation ${view.quoteNumber}`}
          build={() => buildInvoicePdf(pdfOf(view))}
          onClose={() => setViewing(null)}
        />
      )}
      {deleting && (
        <Ask
          title={`Delete quotation ${deleting.quoteNumber}?`}
          yes="Delete quotation"
          onNo={() => setDeleting(null)}
          onYes={() => {
            setData((list) => (list || []).filter((x) => x.id !== deleting.id));
            if (editing === deleting.id) clear();
            setDeleting(null);
            toastSuccess("Quotation deleted.");
          }}
        >
          For {deleting.customerName}.
          {deleting.convertedInvoiceId &&
            ` Invoice ${deleting.convertedInvoiceId} stays.`}
        </Ask>
      )}
    </div>
  );
}
