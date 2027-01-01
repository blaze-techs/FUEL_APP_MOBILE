/* Write an invoice next to its preview, and follow it until it is paid. */
import {
  Ban,
  CreditCard,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  MessageCircle,
  Pencil,
  Save,
  ScrollText,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CustomerFields,
  filledLines,
  LineItems,
  Sums,
  type Customer,
  type Line,
} from "@/react-app/components/DocumentFields";
import { LivePreview, PdfDialog } from "@/react-app/components/PdfPreview";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  getCurrencySymbol,
  getDetectedCurrency,
} from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  buildDocumentNumber,
  normalizeDocumentsConfig,
  PDF_TEMPLATES,
  type PdfTemplate,
} from "@/react-app/lib/invoice-config";
import {
  buildInvoicePdf,
  type InvoicePdfData,
} from "@/react-app/lib/invoice-pdf";
import {
  balanceOf,
  dueOf,
  paidOf,
  STATE_LABELS,
  stateOf,
  sumsOf,
  withoutPayment,
  withPayment,
  type InvoiceState,
  type SavedInvoice,
} from "@/react-app/lib/invoices";
import { miniSiteShareLine } from "@/react-app/lib/mini-site-service";
import {
  navigateToTab,
  type InvoicePrefill,
  type StkPushPrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import { recordDay } from "@/react-app/lib/record-fields";
import {
  markQuotationConverted,
  recordLinkWorkflows,
} from "@/react-app/lib/record-relationship-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { exportInvoiceExcel } from "@/react-app/utils/exportUtils";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { getSupabaseClient } from "@/supabase/client";

const TONES: Record<InvoiceState, string> = {
  paid: "bg-emerald-100 text-emerald-900",
  part: "bg-blue-100 text-blue-900",
  unpaid: "bg-amber-100 text-amber-900",
  overdue: "bg-red-100 text-red-900",
  void: "bg-gray-200 text-gray-800",
};
const METHODS = ["Cash", "M-PESA", "Bank Transfer", "Card", "Cheque"];
const NOBODY: Customer = { name: "", address: "", phone: "" };
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const isCode = (s?: string): s is string => !!s && /^[A-Z]{3}$/.test(s);

export function useDocumentSetup() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const { data, setData } = useCloudKV<unknown>(
    "documents_config",
    currentStation?.id,
    null,
  );
  const config = useMemo(() => normalizeDocumentsConfig(data), [data]);
  // The company profile can hold a symbol there instead of a code.
  const currency = isCode(state.companyData?.currency)
    ? state.companyData.currency
    : currentStation?.currency || getDetectedCurrency();
  const company = {
    ...state.companyData,
    name: state.companyData?.name || currentStation?.name || "",
  };
  return {
    config,
    saveConfig: (change: Partial<typeof config>) =>
      setData((now: unknown) => ({
        ...normalizeDocumentsConfig(now),
        ...change,
      })),
    currency,
    company,
  };
}

export default function InvoiceEditor({
  prefill,
}: {
  prefill: { id: number; data: InvoicePrefill } | null;
}) {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const { user } = useAuth();
  const {
    config,
    saveConfig,
    currency: stationCurrency,
    company,
  } = useDocumentSetup();
  const today = todayLocalISO();
  const invoices = (state.invoices || {}) as Record<string, SavedInvoice>;
  const items = (state.invoiceItems || []) as Line[];
  const setItems = (list: Line[]) =>
    dispatch({ type: "SET_INVOICE_ITEMS", payload: list as any });
  const qtyLabel = state.invoiceSettings?.quantityLabel || "Qty";
  const termDays = /due on receipt/i.test(config.defaultPaymentTerms)
    ? 0
    : Number(/\d+/.exec(config.defaultPaymentTerms)?.[0] || 30);

  /** The next number that no invoice has. */
  const nextNumber = useMemo(() => {
    let n = Math.max(
      1,
      state.invoiceCounter || 1,
      config.invoiceNextNumber || 1,
    );
    while (invoices[buildDocumentNumber(config.numbering, n)]) n += 1;
    return { n, text: buildDocumentNumber(config.numbering, n) };
  }, [state.invoiceCounter, config, invoices]);

  const [editing, setEditing] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer>(NOBODY);
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(today);
  const [due, setDue] = useState("");
  const [taxRate, setTaxRate] = useState(0);
  const [notes, setNotes] = useState("");
  const [currency, setCurrency] = useState("");
  const source = useRef<{
    id: string;
    number?: string;
    customerId?: string;
  } | null>(null);
  const saving = useRef(false);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"open" | "all" | InvoiceState>("open");
  const [limit, setLimit] = useState(25);
  const [viewing, setViewing] = useState<string | null>(null);
  const [paying, setPaying] = useState<string | null>(null);
  const [payment, setPayment] = useState({
    amount: "",
    method: "M-PESA",
    date: today,
    reference: "",
  });
  const [voiding, setVoiding] = useState<{ no: string; reason: string } | null>(
    null,
  );

  const code = currency || stationCurrency;
  const no = editing || number.trim() || nextNumber.text;
  const dueDay = due || addDays(date || today, termDays);
  const lines = filledLines(items);
  const sums = sumsOf(lines, taxRate);

  const clear = () => {
    source.current = null;
    setEditing(null);
    setCustomer(NOBODY);
    setNumber("");
    setDate(todayLocalISO());
    setDue("");
    setNotes("");
    setCurrency("");
    setItems([]);
  };

  // Credit, loyalty, projects and quotations can start an invoice here.
  const used = useRef(0);
  useEffect(() => {
    if (!prefill || prefill.id === used.current) return;
    used.current = prefill.id;
    const p = prefill.data;
    setEditing(null);
    setNumber("");
    if (p.customerName)
      setCustomer({
        name: p.customerName,
        address: p.customerAddress || "",
        phone: p.customerPhone || "",
      });
    source.current = p.sourceQuotationId
      ? {
          id: p.sourceQuotationId,
          number: p.sourceQuotationNumber,
          customerId: p.customerId,
        }
      : null;
    if (p.currency) setCurrency(p.currency);
    if (p.items?.length) {
      setItems(
        p.items.map((i) => ({
          desc: String(i.desc || ""),
          qty: Number(i.qty) || 0,
          price: Number(i.price) || 0,
          total:
            Math.round((Number(i.qty) || 0) * (Number(i.price) || 0) * 100) /
            100,
        })),
      );
      setTaxRate(Math.min(100, Math.max(0, Number(p.taxRate) || 0)));
    } else if (p.amount || p.description) {
      const line = {
        desc: p.description || "Outstanding balance",
        qty: 1,
        price: p.amount ?? 0,
        total: p.amount ?? 0,
      };
      // Added to what is being written for the same customer.
      const same = !customer.name || customer.name === p.customerName;
      setItems(same ? [...filledLines(items), line] : [line]);
    }
  }, [prefill]);

  const pdfOf = (n: string, inv: SavedInvoice): InvoicePdfData => {
    const s = stateOf(inv, today);
    return {
      documentType: "invoice",
      companyData: company,
      currency: inv.currency || stationCurrency,
      invoiceNumber: n,
      invoiceDate: inv.date,
      dueDate: s === "paid" || s === "void" ? "" : dueOf(inv),
      customerName: inv.customer?.name || inv.customerName,
      customerAddress: inv.customer?.address,
      customerPhone: inv.customer?.phone,
      invoiceItems: inv.items,
      quantityLabel: inv.quantityLabel || qtyLabel,
      subtotal: inv.subtotalAmount,
      taxRate: inv.taxRate,
      taxAmount: inv.taxAmount,
      totalDue: inv.totalAmount,
      amountPaid: s === "void" ? 0 : paidOf(inv),
      stamp: s === "paid" ? "Paid" : s === "void" ? "Void" : undefined,
      invoiceTemplate: config.invoiceTemplate,
      bankDetails: config.bankDetails,
      paymentTerms: config.defaultPaymentTerms,
      notes: inv.notes ?? config.defaultCustomerNotes,
      termsConditions: config.defaultTermsConditions,
    };
  };
  const draft: SavedInvoice = {
    ...(editing ? invoices[editing] : {}),
    customer,
    date,
    dueDate: dueDay,
    items: lines,
    quantityLabel: qtyLabel,
    currency: code,
    subtotalAmount: sums.subtotal,
    taxRate,
    taxAmount: sums.tax,
    totalAmount: sums.total,
    notes: notes || undefined,
  };
  const draftPdf = pdfOf(no, draft);

  const put = (n: string, inv: SavedInvoice) =>
    dispatch({
      type: "SET_INVOICES",
      payload: { ...state.invoices, [n]: inv },
    });

  const save = async () => {
    if (saving.current) return;
    if (!customer.name.trim()) return toastError("Enter the customer.");
    if (!lines.length || !(sums.total > 0))
      return toastError("Add an item with a quantity and a price.");
    const empty = lines.find((l) => !(Number(l.qty) > 0));
    if (empty)
      return toastError(`Enter the quantity of ${empty.desc || "each item"}.`);
    if (!editing && invoices[no])
      return toastError(`There is an invoice ${no} already.`);
    if (dueDay < date)
      return toastError("The due day is before the invoice date.");
    saving.current = true;
    try {
      const now = new Date().toISOString();
      const key = customer.phone.trim() || customer.name.trim();
      const known: any = state.clients[key];
      const customerId =
        (editing && invoices[editing]?.customerId) ||
        source.current?.customerId ||
        known?.id ||
        `cust_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const inv: SavedInvoice = {
        ...draft,
        customerId,
        customer: {
          name: customer.name.trim(),
          address: customer.address.trim(),
          phone: customer.phone.trim(),
        },
        ...(source.current
          ? {
              sourceQuotationId: source.current.id,
              sourceQuotationNumber: source.current.number,
            }
          : {}),
        status: "unpaid",
        createdAt: draft.createdAt || now,
        updatedAt: now,
      };
      if (balanceOf(inv) < 0.005) inv.status = "paid";
      put(no, inv);
      if (!editing)
        dispatch({
          type: "SET_INVOICE_COUNTER",
          payload: nextNumber.text === no ? nextNumber.n + 1 : nextNumber.n,
        });
      dispatch({
        type: "SET_CLIENTS",
        payload: {
          ...state.clients,
          [key]: {
            ...known,
            id: customerId,
            name: inv.customer!.name,
            phone: inv.customer!.phone || known?.phone || "",
            address: inv.customer!.address || known?.address || "",
            email: known?.email || "",
            company: known?.company || inv.customer!.name,
            createdAt: known?.createdAt || now,
            updatedAt: now,
          },
        },
      });
      const from = editing ? null : source.current;
      toastSuccess(`Invoice ${no} saved.`);
      clear();

      // Links for the records of other tabs. The invoice is kept without them.
      const stationId = currentStation?.id;
      if (!stationId) return;
      try {
        if (from) await markQuotationConverted(stationId, from.id, no);
        const { data } = await getSupabaseClient().auth.getUser();
        const userId = data.user?.id;
        if (!userId) return;
        await recordLinkWorkflows.customerToDocument({
          stationId,
          customerId,
          documentType: "invoice",
          documentId: no,
          userId,
        });
        if (from)
          await recordLinkWorkflows.quotationToInvoice({
            stationId,
            quotationId: from.id,
            invoiceId: no,
            userId,
          });
      } catch (e) {
        console.error("Invoice links were not saved:", e);
        if (from)
          toastError(
            `Invoice ${no} is saved, but quotation ${from.number || ""} could not be marked as invoiced.`,
          );
      }
    } finally {
      saving.current = false;
    }
  };

  const edit = (n: string) => {
    const inv = invoices[n];
    setEditing(n);
    source.current = null;
    setCustomer({
      name: inv.customer?.name || inv.customerName || "",
      address: inv.customer?.address || "",
      phone: inv.customer?.phone || "",
    });
    setDate(recordDay(inv.date) || today);
    setDue(dueOf(inv));
    setTaxRate(Number(inv.taxRate) || 0);
    setNotes(inv.notes || "");
    setCurrency(inv.currency || "");
    setItems((inv.items || []).map((i) => ({ ...i })));
    if (inv.quantityLabel)
      dispatch({
        type: "SET_INVOICE_SETTINGS",
        payload: { quantityLabel: inv.quantityLabel },
      });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const pay = (n: string) => {
    const inv = invoices[n];
    const amount = Number(payment.amount);
    if (!(amount > 0)) return toastError("Enter the amount received.");
    if (amount > balanceOf(inv) + 0.005)
      return toastError(
        `Only ${getCurrencySymbol(inv.currency)} ${formatNumber(balanceOf(inv), 2)} is left to pay.`,
      );
    const next = withPayment(inv, {
      id: `ip_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      amount,
      date: payment.date,
      method: payment.method,
      reference: payment.reference.trim(),
      by: user?.name || user?.email?.split("@")[0] || "",
    });
    put(n, next);
    setPaying(null);
    toastSuccess(
      next.status === "paid"
        ? `Invoice ${n} is paid.`
        : `${getCurrencySymbol(inv.currency)} ${formatNumber(balanceOf(next), 2)} left to pay.`,
    );
  };

  const message = (n: string, inv: SavedInvoice) => {
    const s = getCurrencySymbol(inv.currency || stationCurrency);
    const site = miniSiteShareLine(currentStation?.id, "Our prices and hours:");
    const left = balanceOf(inv);
    return [
      `${company.name || "FuelPro"}: invoice ${n}`,
      `For ${inv.customer?.name || inv.customerName}, ${inv.date}`,
      ...(inv.items || []).map(
        (i) =>
          `${i.desc}: ${formatNumber(Number(i.qty) || 0, Number.isInteger(Number(i.qty)) ? 0 : 2)} x ${formatNumber(Number(i.price) || 0, 2)} = ${formatNumber(Number(i.total) || 0, 2)}`,
      ),
      ...(inv.taxAmount
        ? [`Tax ${inv.taxRate}%: ${s} ${formatNumber(inv.taxAmount, 2)}`]
        : []),
      `Total: ${s} ${formatNumber(inv.totalAmount || 0, 2)}`,
      ...(left > 0 && left < (inv.totalAmount || 0)
        ? [`Left to pay: ${s} ${formatNumber(left, 2)}`]
        : []),
      ...(left > 0 ? [`Due ${dueOf(inv)}`] : ["Paid, thank you."]),
      ...(site ? ["", site] : []),
    ].join("\n");
  };

  const all = Object.entries(invoices)
    .filter(([, inv]) => inv)
    .map(([n, inv]) => ({ n, inv, state: stateOf(inv, today) }));
  const open = all.filter((x) => x.state !== "paid" && x.state !== "void");
  const late = all.filter((x) => x.state === "overdue");
  const sum = (l: typeof all) => l.reduce((t, x) => t + balanceOf(x.inv), 0);
  const q = search.trim().toLowerCase();
  const listed = all
    .filter(
      (x) =>
        (show === "all" ||
          (show === "open"
            ? x.state !== "paid" && x.state !== "void"
            : x.state === show)) &&
        (!q ||
          x.n.toLowerCase().includes(q) ||
          (x.inv.customer?.name || x.inv.customerName || "")
            .toLowerCase()
            .includes(q)),
    )
    .sort(
      (a, b) =>
        recordDay(b.inv.date).localeCompare(recordDay(a.inv.date)) ||
        b.n.localeCompare(a.n, undefined, { numeric: true }),
    );
  const month = today.slice(0, 7);

  return (
    <div className="space-y-6">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form
          className="card space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-bold">
              {editing ? `Change invoice ${editing}` : "New invoice"}
            </h3>
            <button type="button" className="btn btn-outline" onClick={clear}>
              <FilePlus2 size={16} /> {editing ? "Stop changing" : "Clear"}
            </button>
          </div>
          <CustomerFields value={customer} onChange={setCustomer} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Invoice no.">
              <input
                className={inputClass}
                disabled={!!editing}
                placeholder={nextNumber.text}
                value={editing || number}
                onChange={(e) => setNumber(e.target.value)}
              />
            </Field>
            <Field label="Date">
              <input
                type="date"
                required
                className={inputClass}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label="Due">
              <input
                type="date"
                className={inputClass}
                value={dueDay}
                onChange={(e) => setDue(e.target.value)}
              />
            </Field>
          </div>
          <LineItems
            items={items}
            onChange={setItems}
            currency={code}
            customer={customer.name}
            qtyLabel={qtyLabel}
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
            <Field label="Quantity heading">
              <input
                className={inputClass}
                value={state.invoiceSettings?.quantityLabel ?? ""}
                placeholder="Qty, Litres, Days"
                onChange={(e) =>
                  dispatch({
                    type: "SET_INVOICE_SETTINGS",
                    payload: { quantityLabel: e.target.value },
                  })
                }
              />
            </Field>
            <Field label="Look">
              <select
                className={inputClass}
                value={config.invoiceTemplate}
                onChange={(e) =>
                  saveConfig({ invoiceTemplate: e.target.value as PdfTemplate })
                }
              >
                {Object.values(PDF_TEMPLATES).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Note to the customer" className="sm:col-span-3">
              <textarea
                rows={2}
                className={inputClass}
                value={notes}
                placeholder={config.defaultCustomerNotes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn btn-primary">
              <Save size={16} /> {editing ? "Save changes" : "Save invoice"}
            </button>
            <button
              type="button"
              className="text-sm underline"
              onClick={() => navigateToTab("settings", { subTab: "documents" })}
            >
              Numbering, bank details and terms
            </button>
          </div>
        </form>
        <LivePreview
          build={() => buildInvoicePdf(draftPdf)}
          signature={JSON.stringify(draftPdf)}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="To be paid"
          value={`${getCurrencySymbol(stationCurrency)} ${formatNumber(sum(open), 2)}`}
          note={`${open.length} invoices`}
        />
        <Stat
          label="Overdue"
          tone={late.length ? "bad" : "good"}
          value={`${getCurrencySymbol(stationCurrency)} ${formatNumber(sum(late), 2)}`}
          note={`${late.length} invoices`}
        />
        <Stat
          label="Invoiced this month"
          value={`${getCurrencySymbol(stationCurrency)} ${formatNumber(
            all
              .filter(
                (x) =>
                  x.state !== "void" && recordDay(x.inv.date).startsWith(month),
              )
              .reduce((t, x) => t + (Number(x.inv.totalAmount) || 0), 0),
            2,
          )}`}
        />
        <Stat label="Saved invoices" value={all.length} />
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[12rem] flex-1">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
            />
            <input
              aria-label="Search invoices"
              placeholder="Number or customer"
              className={`${inputClass} pl-9`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Show"
            className={`${inputClass} !w-auto`}
            value={show}
            onChange={(e) => setShow(e.target.value as typeof show)}
          >
            <option value="open">To be paid</option>
            <option value="all">All invoices</option>
            {Object.entries(STATE_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!listed.length}
            onClick={() =>
              downloadCsv(`invoices-${today}.csv`, [
                [
                  "Number",
                  "Date",
                  "Due",
                  "Customer",
                  "Phone",
                  "Currency",
                  "Subtotal",
                  "Tax",
                  "Total",
                  "Paid",
                  "Left",
                  "State",
                ],
                ...listed.map((x) => [
                  x.n,
                  recordDay(x.inv.date),
                  dueOf(x.inv),
                  x.inv.customer?.name || x.inv.customerName,
                  x.inv.customer?.phone,
                  x.inv.currency,
                  x.inv.subtotalAmount ?? x.inv.totalAmount,
                  x.inv.taxAmount || 0,
                  x.inv.totalAmount,
                  x.state === "void" ? 0 : paidOf(x.inv),
                  balanceOf(x.inv),
                  STATE_LABELS[x.state],
                ]),
              ])
            }
          >
            <FileSpreadsheet size={16} /> CSV
          </button>
        </div>
        {listed.length === 0 ? (
          <Empty>
            {all.length ? "No invoice matches." : "No invoices saved yet."}
          </Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {listed.slice(0, limit).map(({ n, inv, state: s }) => {
              const sym = getCurrencySymbol(inv.currency || stationCurrency);
              const live = s !== "void" && s !== "paid";
              return (
                <li key={n} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="min-w-[10rem] flex-1">
                      <span className="font-semibold">{n}</span>{" "}
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[s]}`}
                      >
                        {STATE_LABELS[s]}
                      </span>
                      <span className="block text-sm text-gray-600 dark:text-gray-300">
                        {[
                          inv.customer?.name || inv.customerName,
                          recordDay(inv.date),
                          live ? `due ${dueOf(inv)}` : "",
                          inv.voidReason,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    <span className="text-right tabular-nums">
                      <span className="block font-bold">
                        {sym} {formatNumber(Number(inv.totalAmount) || 0, 2)}
                      </span>
                      {live && paidOf(inv) > 0 && (
                        <span className="block text-sm">
                          {formatNumber(balanceOf(inv), 2)} left
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setViewing(n)}
                    >
                      <Eye size={14} /> Preview
                    </button>
                    {live && (
                      <>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => {
                            setPaying(paying === n ? null : n);
                            setPayment({
                              amount: String(balanceOf(inv)),
                              method: "M-PESA",
                              date: today,
                              reference: "",
                            });
                          }}
                        >
                          <Wallet size={14} /> Record payment
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() =>
                            navigateToTab("livetransaction", {
                              phone: inv.customer?.phone || "",
                              amount: balanceOf(inv),
                              account_reference: n,
                              transaction_desc: `Invoice ${n} payment`,
                              openStkPush: true,
                            } satisfies StkPushPrefill)
                          }
                        >
                          <CreditCard size={14} /> Collect via M-PESA
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => edit(n)}
                        >
                          <Pencil size={14} /> Change
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        window.open(
                          inv.customer?.phone
                            ? buildWhatsAppWebUrl(
                                inv.customer.phone,
                                message(n, inv),
                              )
                            : `https://wa.me/?text=${encodeURIComponent(message(n, inv))}`,
                          "_blank",
                          "noopener",
                        )
                      }
                    >
                      <MessageCircle size={14} /> WhatsApp
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        exportInvoiceExcel({
                          ...pdfOf(n, inv),
                          currency: inv.currency || stationCurrency,
                        })
                      }
                    >
                      <FileSpreadsheet size={14} /> Excel
                    </button>
                    {s !== "void" && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() =>
                          navigateToTab("invoice", {
                            targetDocumentType: "quotation",
                            customerName:
                              inv.customer?.name || inv.customerName || "",
                            customerId: inv.customerId,
                            customerAddress: inv.customer?.address || "",
                            customerPhone: inv.customer?.phone || "",
                            items: (inv.items || []).map((i) => ({ ...i })),
                            taxRate: Number(inv.taxRate) || 0,
                            currency: inv.currency || stationCurrency,
                            sourceInvoiceId: n,
                            sourceInvoiceNumber: n,
                          } satisfies InvoicePrefill)
                        }
                      >
                        <ScrollText size={14} /> Copy to quotation
                      </button>
                    )}
                    {live && !paidOf(inv) && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm text-red-700 dark:text-red-400"
                        onClick={() => setVoiding({ no: n, reason: "" })}
                      >
                        <Ban size={14} /> Void
                      </button>
                    )}
                  </div>
                  {paying === n && (
                    <form
                      className="grid items-end gap-2 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40 sm:grid-cols-5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        pay(n);
                      }}
                    >
                      <Field label={`Received (${sym})`}>
                        <input
                          autoFocus
                          inputMode="decimal"
                          className={inputClass}
                          value={payment.amount}
                          onChange={(e) =>
                            setPayment({ ...payment, amount: e.target.value })
                          }
                        />
                      </Field>
                      <Field label="How">
                        <select
                          className={inputClass}
                          value={payment.method}
                          onChange={(e) =>
                            setPayment({ ...payment, method: e.target.value })
                          }
                        >
                          {METHODS.map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label="On">
                        <input
                          type="date"
                          required
                          max={today}
                          className={inputClass}
                          value={payment.date}
                          onChange={(e) =>
                            setPayment({ ...payment, date: e.target.value })
                          }
                        />
                      </Field>
                      <Field label="Reference">
                        <input
                          className={inputClass}
                          value={payment.reference}
                          onChange={(e) =>
                            setPayment({
                              ...payment,
                              reference: e.target.value,
                            })
                          }
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary">
                        Save payment
                      </button>
                    </form>
                  )}
                  {(inv.payments || []).length > 0 && (
                    <ul className="text-sm">
                      {inv.payments!.map((p) => (
                        <li key={p.id} className="flex items-center gap-2">
                          <span>
                            {[
                              p.date,
                              `${sym} ${formatNumber(p.amount, 2)}`,
                              p.method,
                              p.reference,
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </span>
                          {s !== "void" && (
                            <button
                              type="button"
                              aria-label={`Delete the payment of ${p.date}`}
                              className="p-1 text-red-600"
                              onClick={() => {
                                put(n, withoutPayment(inv, p.id));
                                toastSuccess("Payment taken off.");
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {voiding?.no === n && (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!voiding.reason.trim())
                          return toastError("Say why it is voided.");
                        put(n, {
                          ...inv,
                          status: "void",
                          voidedAt: new Date().toISOString(),
                          voidReason: voiding.reason.trim(),
                        });
                        if (editing === n) clear();
                        setVoiding(null);
                        toastSuccess(`Invoice ${n} is void. Its record stays.`);
                      }}
                    >
                      <Field
                        label="Why is it voided?"
                        className="min-w-[14rem] flex-1"
                      >
                        <input
                          autoFocus
                          className={inputClass}
                          value={voiding.reason}
                          onChange={(e) =>
                            setVoiding({ ...voiding, reason: e.target.value })
                          }
                        />
                      </Field>
                      <button type="submit" className="btn btn-primary">
                        Void invoice
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => setVoiding(null)}
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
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
      {viewing && invoices[viewing] && (
        <PdfDialog
          title={`Invoice ${viewing}`}
          build={() => buildInvoicePdf(pdfOf(viewing, invoices[viewing]))}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}
