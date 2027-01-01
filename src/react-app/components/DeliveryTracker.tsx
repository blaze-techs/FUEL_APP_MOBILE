/* Fuel Statement Report: fuel given to a customer on account, what was paid,
 * and what is owed. Each customer has a sheet in state.clients; the open one is
 * state.deliveryData. Sums come from lib/delivery-ledger. */
import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useKnownCustomers } from "@/react-app/components/DocumentFields";
import { useDocumentSetup } from "@/react-app/components/InvoiceEditor";
import { PdfDialog } from "@/react-app/components/PdfPreview";
import SignatureCanvas from "@/react-app/components/SignatureCanvas";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useFuel, type DeliveryData } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { resolveContractPrice } from "@/react-app/lib/contract-pricing";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { byName } from "@/react-app/lib/names";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  isDeliverySale,
  markPosSalesPaid,
  POS_REG,
  recalculateLedger,
  statementBetween,
  statementSheets,
} from "@/react-app/lib/delivery-ledger";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  navigateToTab,
  type InvoicePrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import { buildStatementPdf } from "@/react-app/lib/statement-pdf";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const rowId = () =>
  `dlv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const OWED = "Carried Over Debt";
const FIXED = new Set(["date", "reg", "fuel", "litres", "amount", "debt"]);
const isMoney = (key: string) => key === "amount" || key === "debt";

type Adding = "fuel" | "payment" | "debt" | "column" | null;

export default function DeliveryTracker() {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { company, currency } = useDocumentSetup();
  const symbol = getCurrencySymbol(currency);
  const fuels = useStationFuelTypes(stationId);
  const known = useKnownCustomers();
  const { data: rules } = useCloudKV<any[]>(
    "customer_price_lists",
    stationId,
    [],
  );
  const { data: signatures, setData: setSignatures } = useCloudKV<{
    manager?: string;
    director?: string;
  }>("delivery_signatures", stationId, {});
  const today = todayLocalISO();

  const customer = state.deliveredTo || "";
  const sheet = state.deliveryData;
  const rows: any[] = sheet.rows || [];
  const columns = sheet.columns;
  const columnLabel = (c: { key: string; label: string }) =>
    isMoney(c.key)
      ? `${c.label.replace(/\s*\([^()]*\)$/, "")} (${symbol})`
      : c.label;

  const [adding, setAdding] = useState<Adding>(null);
  const [form, setForm] = useState({
    date: today,
    reg: "",
    fuel: "",
    litres: "",
    price: "",
    amount: "",
    name: "",
  });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [viewing, setViewing] = useState(false);
  const [deleting, setDeleting] = useState<
    { row: number } | { sheet: string } | { column: number } | null
  >(null);
  const [signing, setSigning] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);

  const fuelNames = fuels.activeFuelTypes.map(
    (f) => fuels.labelOf(f.name) || f.name,
  );
  /** The customer's agreed price, or else the pump price. */
  const priceOf = (fuel: string) =>
    resolveContractPrice(
      customer,
      fuel,
      fuels.getPriceFor(fuel),
      Array.isArray(rules) ? rules : [],
    );

  /** Save the sheet, under the customer's name too when it has one. */
  const keep = (next: DeliveryData, name = customer) => {
    const done = recalculateLedger(next);
    dispatch({ type: "SET_DELIVERY_DATA", payload: done });
    if (!name.trim()) return;
    const key = keyOf(name) || name.trim();
    dispatch({
      type: "SET_CLIENTS",
      payload: {
        ...state.clients,
        [key]: {
          // The customer's phone and address are in the same record.
          ...state.clients[key],
          columns: done.columns,
          rows: done.rows,
          totals: done.totals,
          deliveredTo: name.trim(),
          year: state.deliveryYear,
        },
      },
    });
  };
  const keyOf = (name: string) =>
    // Exactly this name first. "Amref" and "AMREF" can both have a sheet, and
    // the second used to open, and overwrite, the rows of the first.
    Object.keys(state.clients || {}).find(
      (k) =>
        Array.isArray(state.clients[k]?.rows) &&
        (state.clients[k].deliveredTo || k) === name,
    ) ||
    Object.keys(state.clients || {}).find(
      (k) =>
        Array.isArray(state.clients[k]?.rows) &&
        sameCustomer(state.clients[k].deliveredTo || k, name),
    );
  const setRows = (list: any[]) => keep({ ...sheet, rows: list });

  const sheets = useMemo(
    () =>
      statementSheets(state).sort(
        (a, b) => b.sheet.totals.balanceDue - a.sheet.totals.balanceDue,
      ),
    [state.clients, state.deliveredTo, state.deliveryData],
  );
  const twoSheets = useMemo(
    () =>
      byName("customer", sheets, (s) => s.name)
        .filter((g) => g.rows.length > 1)
        .map((g) => g.rows.map((s) => s.name)),
    [sheets],
  );
  const owed = sheets.reduce(
    (s, x) => s + Math.max(0, x.sheet.totals.balanceDue),
    0,
  );

  const open = (name: string) => {
    // The sheet that was open is kept before another one takes its place.
    if (customer && rows.length) keep(sheet);
    const saved = state.clients[keyOf(name) || ""];
    dispatch({
      type: "SET_DELIVERY_DATA",
      payload: recalculateLedger({
        columns: saved?.columns?.length ? saved.columns : columns,
        rows: saved?.rows || [],
        totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
      }),
    });
    dispatch({
      type: "SET_DELIVERY_INFO",
      payload: { deliveredTo: name, totalOrder: "" },
    });
    setAdding(null);
    setNewName(null);
  };
  /** Rows written before a name was chosen go to that customer. */
  const name = (n: string) => {
    if (!n.trim()) return toastError("Enter the customer's name.");
    if (customer || !rows.length || keyOf(n)) return open(n.trim());
    dispatch({
      type: "SET_DELIVERY_INFO",
      payload: { deliveredTo: n.trim() },
    });
    keep(sheet, n.trim());
    setNewName(null);
  };

  const start = (what: Adding) => {
    const fuel = fuelNames[0] || "";
    const last = [...rows].reverse().find((r) => isDeliverySale(r));
    setForm({
      date: today,
      reg: "",
      fuel: last?.fuel || fuel,
      litres: "",
      price: String(priceOf(last?.fuel || fuel) ?? ""),
      amount: "",
      name: "",
    });
    setAdding(adding === what ? null : what);
  };
  const cost =
    Math.round((Number(form.litres) || 0) * (Number(form.price) || 0) * 100) /
    100;

  const save = () => {
    if (adding === "column") {
      const label = form.name.trim();
      if (!label) return toastError("Enter the heading.");
      const key = label.toLowerCase().replace(/[^a-z0-9]+/g, "_") || rowId();
      if (columns.some((c) => c.key === key))
        return toastError("There is a column with this heading.");
      keep({
        ...sheet,
        columns: [...columns, { key, label, editable: true }],
      });
      setAdding(null);
      return;
    }
    if (!customer.trim()) return toastError("Choose the customer first.");
    const base = Object.fromEntries(columns.map((c) => [c.key, ""]));
    const amount =
      adding === "fuel" ? Number(form.amount) || cost : Number(form.amount);
    if (!(amount > 0))
      return toastError(
        adding === "fuel"
          ? "Enter the litres and the price."
          : "Enter the amount.",
      );
    if (adding === "fuel" && !(Number(form.litres) > 0))
      return toastError("Enter the litres.");
    const row =
      adding === "fuel"
        ? {
            reg: form.reg.trim().toUpperCase(),
            fuel: form.fuel,
            litres: Number(form.litres),
            amount,
          }
        : adding === "payment"
          ? { reg: "PAYMENT", fuel: "-", litres: 0, amount: -amount }
          : { reg: OWED, fuel: "-", litres: 0, amount };
    const next = {
      ...base,
      ...row,
      _id: rowId(),
      date: form.date,
      name: form.name.trim(),
      debt: 0,
    } as any;
    // A debt from before this sheet stands at the top of it.
    setRows(adding === "debt" ? [next, ...rows] : [...rows, next]);
    toastSuccess(
      adding === "payment"
        ? "Payment saved."
        : adding === "debt"
          ? "Earlier debt saved."
          : "Fuel saved.",
    );
    setForm({ ...form, reg: "", litres: "", amount: "", name: "" });
    if (adding !== "fuel") setAdding(null);
  };

  const setCell = (i: number, key: string, value: string) =>
    setRows(
      rows.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r, [key]: value };
        if (key === "litres" || key === "amount")
          next[key] = value === "" ? "" : Number(value);
        // New litres or fuel: the amount follows, at the customer's price.
        if (
          (key === "litres" || key === "fuel") &&
          isDeliverySale({ ...r, amount: 1 })
        ) {
          const price = priceOf(next.fuel);
          if (price)
            next.amount =
              Math.round((Number(next.litres) || 0) * price * 100) / 100;
        }
        return next;
      }),
    );
  const move = (i: number, by: number) => {
    const list = [...columns];
    const [c] = list.splice(i, 1);
    list.splice(i + by, 0, c);
    keep({ ...sheet, columns: list });
  };

  const part = useMemo(
    () => statementBetween(sheet, from, to),
    [sheet, from, to],
  );
  const shown = new Set(part.rows.map((r) => r._id));
  const phone = known.find((k) => sameCustomer(k.name, customer))?.phone || "";
  const posRows = rows.filter((r) => r.reg === POS_REG);
  const saved = signatures || {};
  // Rows from before there were ids cannot be told apart otherwise.
  useEffect(() => {
    if (rows.some((r) => !r._id))
      dispatch({
        type: "SET_DELIVERY_DATA",
        payload: {
          ...sheet,
          rows: rows.map((r) => (r._id ? r : { ...r, _id: rowId() })),
        },
      });
  }, [rows]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold">Fuel Statement Report</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Fuel taken on account, payments, and what each customer owes.
        </p>
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Customer" className="min-w-[14rem] flex-1">
            <select
              className={inputClass}
              value={customer}
              onChange={(e) => e.target.value && open(e.target.value)}
            >
              <option value="">Choose a customer</option>
              {customer &&
                !sheets.some((s) => sameCustomer(s.name, customer)) && (
                  <option value={customer}>{customer}</option>
                )}
              {sheets.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}: {symbol}{" "}
                  {formatNumber(s.sheet.totals.balanceDue, 2)}
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setNewName(newName === null ? "" : null)}
          >
            <UserPlus size={16} /> New customer
          </button>
          {customer && (
            <button
              type="button"
              className="btn btn-outline text-red-700 dark:text-red-400"
              onClick={() => setDeleting({ sheet: customer })}
            >
              <Trash2 size={16} /> Delete sheet
            </button>
          )}
        </div>
        {twoSheets.length > 0 && (
          <p
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <span className="min-w-0 flex-1 basis-56">
              {twoSheets[0].join(" and ")} are one customer with{" "}
              {twoSheets[0].length} sheets. Join them, so that the balance is
              right.
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigateToTab("settings", { subTab: "names" })}
            >
              Join them
            </button>
          </p>
        )}
        {newName !== null && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              name(newName);
            }}
          >
            <Field label="Name" className="min-w-[14rem] flex-1">
              <input
                autoFocus
                className={inputClass}
                list="statement-customers"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <datalist id="statement-customers">
                {known.map((k) => (
                  <option key={k.name} value={k.name} />
                ))}
              </datalist>
            </Field>
            <button type="submit" className="btn btn-primary">
              Open sheet
            </button>
          </form>
        )}
        {!customer && rows.length > 0 && (
          <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
            These {rows.length} rows have no customer. Press New customer to
            name them.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={part.balance < 0 ? "Paid ahead" : "Balance due"}
          value={`${symbol} ${formatNumber(Math.abs(part.balance), 2)}`}
          tone={part.balance > 0 ? "warn" : "good"}
        />
        <Stat
          label="Fuel supplied"
          value={`${formatNumber(part.supplied, 2)} L`}
        />
        <Stat
          label="Payments"
          value={`${symbol} ${formatNumber(part.paid, 2)}`}
        />
        <Stat
          label="All customers owe"
          value={`${symbol} ${formatNumber(owed, 2)}`}
          note={`${sheets.length} sheets`}
        />
      </div>

      {posRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-100 p-3 text-sm text-amber-950">
          <p className="flex-1">
            {posRows.length} card or bank sales of the till are listed here as
            debt. They were paid at the time.
          </p>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              keep(markPosSalesPaid(sheet));
              toastSuccess("Marked as paid.");
            }}
          >
            Mark as paid
          </button>
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => start("fuel")}
          >
            <Plus size={16} /> Add fuel
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => start("payment")}
          >
            <Wallet size={16} /> Payment
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => start("debt")}
          >
            <History size={16} /> Earlier debt
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => start("column")}
          >
            <Columns3 size={16} /> Column
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={rows.length < 2}
            onClick={() => {
              const key = (r: any) =>
                r.reg === OWED ? "" : String(r.date || "9999");
              setRows([...rows].sort((a, b) => key(a).localeCompare(key(b))));
              toastSuccess("In order of date.");
            }}
          >
            <ArrowDownUp size={16} /> Sort by date
          </button>
        </div>

        {adding && (
          <form
            className="grid items-end gap-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            {adding === "column" ? (
              <Field label="Heading">
                <input
                  autoFocus
                  className={inputClass}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
            ) : (
              <>
                <Field label="Date">
                  <input
                    type="date"
                    required
                    className={inputClass}
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                  />
                </Field>
                {adding === "fuel" && (
                  <>
                    <Field label="Vehicle">
                      <input
                        className={inputClass}
                        list="statement-vehicles"
                        value={form.reg}
                        onChange={(e) =>
                          setForm({ ...form, reg: e.target.value })
                        }
                      />
                      <datalist id="statement-vehicles">
                        {[
                          ...new Set(
                            rows
                              .filter((r) => isDeliverySale(r))
                              .map((r) => r.reg)
                              .filter(Boolean),
                          ),
                        ].map((r) => (
                          <option key={r} value={r} />
                        ))}
                      </datalist>
                    </Field>
                    <Field label="Fuel">
                      <select
                        className={inputClass}
                        value={form.fuel}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            fuel: e.target.value,
                            price: String(priceOf(e.target.value) ?? ""),
                          })
                        }
                      >
                        {fuelNames.map((f) => (
                          <option key={f}>{f}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Litres">
                      <input
                        autoFocus
                        inputMode="decimal"
                        className={inputClass}
                        value={form.litres}
                        onChange={(e) =>
                          setForm({ ...form, litres: e.target.value })
                        }
                      />
                    </Field>
                    <Field
                      label={`Price a litre (${symbol})`}
                      hint={
                        priceOf(form.fuel) !== fuels.getPriceFor(form.fuel)
                          ? "Agreed price of this customer"
                          : undefined
                      }
                    >
                      <input
                        inputMode="decimal"
                        className={inputClass}
                        value={form.price}
                        onChange={(e) =>
                          setForm({ ...form, price: e.target.value })
                        }
                      />
                    </Field>
                  </>
                )}
                <Field label={`Amount (${symbol})`}>
                  <input
                    autoFocus={adding !== "fuel"}
                    inputMode="decimal"
                    className={inputClass}
                    placeholder={
                      adding === "fuel" && cost ? formatNumber(cost, 2) : ""
                    }
                    value={form.amount}
                    onChange={(e) =>
                      setForm({ ...form, amount: e.target.value })
                    }
                  />
                </Field>
                <Field
                  label={
                    adding === "payment"
                      ? "Paid by, or reference"
                      : adding === "fuel"
                        ? "Driver"
                        : "Note"
                  }
                >
                  <input
                    className={inputClass}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
              </>
            )}
            <div className="flex gap-2">
              <button type="submit" className="btn btn-primary">
                Save
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setAdding(null)}
              >
                Close
              </button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <Field label="From">
            <input
              type="date"
              className={inputClass}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <Field label="To">
            <input
              type="date"
              className={inputClass}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </Field>
          {(from || to) && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setFrom("");
                setTo("");
              }}
            >
              <X size={16} /> All days
            </button>
          )}
          <span className="flex-1" />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!rows.length}
            onClick={() => setViewing(true)}
          >
            <Eye size={16} /> Preview statement
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!rows.length}
            onClick={() =>
              window.open(
                (() => {
                  const text = [
                    `${company.name}: fuel statement`,
                    `For ${customer}`,
                    `Fuel: ${formatNumber(part.supplied, 2)} L`,
                    `Paid: ${symbol} ${formatNumber(part.paid, 2)}`,
                    `${part.balance < 0 ? "Paid ahead" : "Balance due"}: ${symbol} ${formatNumber(Math.abs(part.balance), 2)}`,
                  ].join("\n");
                  return phone
                    ? buildWhatsAppWebUrl(phone, text)
                    : `https://wa.me/?text=${encodeURIComponent(text)}`;
                })(),
                "_blank",
                "noopener",
              )
            }
          >
            <MessageCircle size={16} /> WhatsApp
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                `statement-${customer.replace(/\s+/g, "-") || "customer"}-${today}.csv`,
                [
                  columns.map(columnLabel),
                  ...(part.brought
                    ? [
                        columns.map((c, i) =>
                          c.key === "debt"
                            ? part.brought
                            : i === 0
                              ? "Brought forward"
                              : "",
                        ),
                      ]
                    : []),
                  ...part.rows.map((r) => columns.map((c) => r[c.key])),
                ],
              )
            }
          >
            <FileSpreadsheet size={16} /> CSV
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!(part.balance > 0)}
            onClick={() =>
              navigateToTab("invoice", {
                customerName: customer,
                customerPhone: phone,
                amount: Math.round(part.balance * 100) / 100,
                description: `Fuel on account${to ? ` to ${to}` : ` to ${today}`}`,
              } satisfies InvoicePrefill)
            }
          >
            <FileText size={16} /> Invoice
          </button>
        </div>

        {rows.length === 0 ? (
          <Empty>
            {customer
              ? "No fuel on this sheet yet."
              : "Choose a customer, or add a new one."}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr className="border-b border-gray-300 text-left dark:border-gray-600">
                  {columns.map((c, i) => (
                    <th
                      key={c.key}
                      className={`p-2 ${isMoney(c.key) || c.key === "litres" ? "text-right" : ""}`}
                    >
                      {columnLabel(c)}
                      <span className="block whitespace-nowrap font-normal">
                        <button
                          type="button"
                          className="p-1 disabled:opacity-30"
                          aria-label={`Move ${c.label} left`}
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <button
                          type="button"
                          className="p-1 disabled:opacity-30"
                          aria-label={`Move ${c.label} right`}
                          disabled={i === columns.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ChevronRight size={14} />
                        </button>
                        {!FIXED.has(c.key) && (
                          <button
                            type="button"
                            className="p-1 text-red-600"
                            aria-label={`Delete column ${c.label}`}
                            onClick={() => setDeleting({ column: i })}
                          >
                            <X size={14} />
                          </button>
                        )}
                      </span>
                    </th>
                  ))}
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {part.brought !== 0 && (
                  <tr className="border-b border-gray-100 font-medium dark:border-gray-800">
                    <td className="p-2" colSpan={columns.length}>
                      Brought forward: {symbol} {formatNumber(part.brought, 2)}
                    </td>
                    <td />
                  </tr>
                )}
                {rows.map((r, i) => {
                  if (r._id && !shown.has(r._id)) return null;
                  const sale = r.reg !== "PAYMENT" && r.reg !== OWED;
                  const box =
                    "w-full min-w-[5rem] rounded border border-transparent bg-transparent px-1 py-1 hover:border-gray-300 focus:border-amber-600 dark:hover:border-gray-600";
                  return (
                    <tr
                      key={r._id || i}
                      className={`border-b border-gray-100 dark:border-gray-800 ${r.reg === "PAYMENT" ? "bg-emerald-50 dark:bg-emerald-950/30" : ""}`}
                    >
                      {columns.map((c) => (
                        <td key={c.key} className="p-1">
                          {c.key === "debt" ? (
                            <span className="block px-1 text-right font-semibold">
                              {formatNumber(Number(r.debt) || 0, 2)}
                            </span>
                          ) : c.key === "fuel" ? (
                            sale ? (
                              <select
                                aria-label="Fuel"
                                className={box}
                                value={r.fuel || ""}
                                onChange={(e) =>
                                  setCell(i, "fuel", e.target.value)
                                }
                              >
                                {[...new Set([r.fuel || "", ...fuelNames])].map(
                                  (f) => (
                                    <option key={f}>{f}</option>
                                  ),
                                )}
                              </select>
                            ) : null
                          ) : c.key === "reg" && !sale ? (
                            <span className="px-1">
                              {r.reg === "PAYMENT" ? "Payment" : "Earlier debt"}
                            </span>
                          ) : c.key === "litres" && !sale ? null : (
                            <input
                              aria-label={c.label}
                              type={
                                c.key === "date" &&
                                /^(\d{4}-\d{2}-\d{2})?$/.test(r.date || "")
                                  ? "date"
                                  : c.key === "litres" || c.key === "amount"
                                    ? "number"
                                    : "text"
                              }
                              step="any"
                              className={`${box} ${isMoney(c.key) || c.key === "litres" ? "text-right" : ""}`}
                              value={r[c.key] ?? ""}
                              onChange={(e) =>
                                setCell(i, c.key, e.target.value)
                              }
                            />
                          )}
                        </td>
                      ))}
                      <td className="p-1 text-right">
                        <button
                          type="button"
                          className="p-2 text-red-600"
                          aria-label={`Delete row ${i + 1}`}
                          onClick={() => setDeleting({ row: i })}
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-semibold">Signatures on the statement</h3>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {[saved.manager && "Manager", saved.director && "Director"]
                .filter(Boolean)
                .join(" and ") || "None yet"}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setSigning(!signing)}
          >
            <Pencil size={16} /> {signing ? "Close" : "Sign"}
          </button>
        </div>
        {signing && (
          <div className="grid gap-4 md:grid-cols-2">
            {(["manager", "director"] as const).map((who) => (
              <div key={who}>
                <h4 className="mb-2 text-sm font-semibold capitalize">{who}</h4>
                {saved[who] && (
                  <div className="mb-2 flex items-center gap-2">
                    <img
                      src={saved[who]}
                      alt={`Signature of the ${who}`}
                      className="max-h-20 rounded border border-gray-200 bg-white dark:border-gray-700"
                    />
                    <button
                      type="button"
                      className="p-2 text-red-600"
                      aria-label={`Delete the signature of the ${who}`}
                      onClick={() => setSignatures({ ...saved, [who]: "" })}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                )}
                <SignatureCanvas
                  onSave={(img) => setSignatures({ ...saved, [who]: img })}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {viewing && (
        <PdfDialog
          title={`Fuel statement ${customer}`}
          onClose={() => setViewing(false)}
          build={() =>
            buildStatementPdf({
              company,
              customer,
              currency,
              from,
              to: to || (from ? today : ""),
              order: state.totalOrder,
              columns: columns.map((c) => ({
                key: c.key,
                label: columnLabel(c),
              })),
              part,
              signatures: saved,
            })
          }
        />
      )}
      {deleting && (
        <Ask
          title={
            "row" in deleting
              ? "Delete this row?"
              : "column" in deleting
                ? `Delete the column ${columns[deleting.column]?.label}?`
                : `Delete the sheet of ${deleting.sheet}?`
          }
          yes="Delete"
          onNo={() => setDeleting(null)}
          onYes={() => {
            const d = deleting;
            setDeleting(null);
            if ("row" in d) setRows(rows.filter((_, i) => i !== d.row));
            else if ("column" in d)
              keep({
                ...sheet,
                columns: columns.filter((_, i) => i !== d.column),
              });
            else {
              const key = keyOf(d.sheet);
              if (key) {
                const {
                  columns: _c,
                  rows: _r,
                  totals: _t,
                  deliveredTo: _d,
                  year: _y,
                  ...person
                } = state.clients[key];
                const { [key]: _gone, ...others } = state.clients;
                // The customer's phone and address stay for other tabs.
                dispatch({
                  type: "SET_CLIENTS",
                  payload: person.name ? { ...others, [key]: person } : others,
                });
              }
              dispatch({
                type: "SET_DELIVERY_DATA",
                payload: recalculateLedger({ ...sheet, rows: [] }),
              });
              dispatch({
                type: "SET_DELIVERY_INFO",
                payload: { deliveredTo: "", totalOrder: "" },
              });
            }
            toastSuccess("Deleted.");
          }}
        >
          {"row" in deleting
            ? "The balance is worked out again without it."
            : "column" in deleting
              ? "What is written in it goes too."
              : `${rows.length} rows with a balance of ${symbol} ${formatNumber(part.balance, 2)} are deleted for good.`}
        </Ask>
      )}
    </div>
  );
}
