/**
 * The records a credit customer may view, download and print.
 *
 * Only the credit ledger carries a customer id. Invoices, fuel statements, POS
 * receipts and quotations are linked by the NAME typed at the time, so they are
 * matched exactly (ignoring case and spacing) and withheld altogether when two
 * accounts share a name: showing nothing is recoverable, showing a stranger's
 * records is not.
 *
 * Each record is a plain table, so the page, PDF, CSV and print versions are
 * one set of figures. Columns are chosen here, never copied from the source
 * row: station-added columns and staff names stay internal.
 */
import { todayLocalISO } from "./dates";
import { sameName } from "./names";
import { balanceOf, STATE_LABELS, stateOf } from "@/react-app/lib/invoices";
import type { DeliveryData } from "@/react-app/context/FuelContext";
import { buildStatement, type StatementTxn } from "./credit-statement";
import { recalculateLedger, statementSheets } from "./delivery-ledger";
import {
  posItemLitres,
  posPaymentMethod,
  posSaleDate,
  recordDay,
} from "./record-fields";

export type RecordCell = string | number;

export interface RecordColumn {
  label: string;
  kind: "text" | "number" | "money";
}

export interface CustomerRecord {
  id: string;
  title: string;
  columns: RecordColumn[];
  rows: RecordCell[][];
  summary: { label: string; value: number; kind: "number" | "money" }[];
  /** Older rows left out to keep the page small. */
  omitted: number;
}

/** Newest rows kept per record; the shared document has to stay loadable. */
export const RECORD_ROW_LIMIT = 300;

export interface CustomerRecordSources {
  accountId: string;
  accountName: string;
  /** Other spellings of this customer, which the owner linked to the account. */
  otherNames?: string[];
  /** Every credit account's name, to detect two customers sharing one. */
  allAccountNames: string[];
  creditTransactions?: StatementTxn[];
  /** Saved Fuel Statement sheets, keyed by client name. */
  clients?: Record<string, Partial<DeliveryData> & { deliveredTo?: string }>;
  /** The sheet open in Fuel Statement Report, which may not be saved yet. */
  currentSheet?: { deliveredTo?: string; data?: DeliveryData };
  /** Keyed by invoice number: the invoice itself does not carry it. */
  invoices?: Record<string, any>;
  posTransactions?: any[];
  quotations?: any[];
  receipts?: any[];
}

const text = (label: string): RecordColumn => ({ label, kind: "text" });
const number = (label: string): RecordColumn => ({ label, kind: "number" });
const money = (label: string): RecordColumn => ({ label, kind: "money" });

/** One customer, however the name is written or linked (lib/names). */
export const sameCustomer = (a: unknown, b: unknown): boolean =>
  sameName("customer", a, b);

/** True when name-linked records cannot be attributed to one account. */
export function isNameShared(name: string, allNames: string[]): boolean {
  return allNames.filter((n) => sameCustomer(n, name)).length > 1;
}

/**
 * The other names to SAVE on an account: what was linked before stays, also
 * when it counts as one already (`namesOf` leaves those out, and saving its
 * answer would undo the link).
 */
export function linkedNames(
  a: { customerName?: string; otherNames?: unknown },
  name: string,
  ...more: string[]
): string[] {
  const plain = (x: string) => x.trim().replace(/\s+/g, " ").toLowerCase();
  const all = [
    ...(Array.isArray(a.otherNames) ? a.otherNames : []),
    ...more,
  ].map((x) => String(x ?? "").trim());
  return all.filter(
    (x, i) =>
      x &&
      plain(x) !== plain(name) &&
      all.findIndex((y) => plain(y) === plain(x)) === i,
  );
}

/** Every spelling of one account, each once. */
export function namesOf(a: {
  customerName?: string;
  name?: string;
  otherNames?: unknown;
}): string[] {
  const all = [
    a.customerName || a.name || "",
    ...(Array.isArray(a.otherNames) ? a.otherNames : []),
  ].map((x) => String(x ?? "").trim());
  return all.filter(
    (x, i) => x && all.findIndex((y) => sameCustomer(x, y)) === i,
  );
}

/** Is this record, by the name typed on it, this customer's? */
const isMine = (src: CustomerRecordSources, name: unknown) =>
  [src.accountName, ...(src.otherNames || [])].some((m) =>
    sameCustomer(name, m),
  );

const n = (v: unknown): number => {
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : 0;
};
const sum = (rows: RecordCell[][], column: number) =>
  rows.reduce((s, r) => s + n(r[column]), 0);
const byFirstColumn = (a: RecordCell[], b: RecordCell[]) =>
  String(a[0]).localeCompare(String(b[0]));

function make(
  id: string,
  title: string,
  columns: RecordColumn[],
  rows: RecordCell[][],
  summary: CustomerRecord["summary"],
): CustomerRecord | null {
  if (rows.length === 0) return null;
  const omitted = Math.max(0, rows.length - RECORD_ROW_LIMIT);
  // Totals are taken before trimming, so they always cover the full history.
  return { id, title, columns, rows: rows.slice(omitted), summary, omitted };
}

function accountStatement(src: CustomerRecordSources) {
  const s = buildStatement(src.creditTransactions || [], src.accountId, "", "");
  return make(
    "account-statement",
    "Account statement",
    [
      text("Date"),
      text("Type"),
      text("Description"),
      money("Amount"),
      money("Balance"),
    ],
    s.rows.map((r) => [
      recordDay(r.date || r.createdAt),
      r.type === "purchase" ? "Purchase" : "Payment",
      r.description || "",
      r.delta,
      r.balance,
    ]),
    [
      { label: "Purchases", value: s.purchases, kind: "money" },
      { label: "Payments", value: s.payments, kind: "money" },
      { label: "Closing balance", value: s.closing, kind: "money" },
    ],
  );
}

function fuelStatement(src: CustomerRecordSources) {
  // The open sheet is the latest version of the saved one with the same name.
  const sheets = statementSheets({
    clients: src.clients as Record<string, any>,
    deliveredTo: src.currentSheet?.deliveredTo,
    deliveryData: src.currentSheet?.data,
  }).filter((s) => isMine(src, s.name));
  if (!sheets.length) return null;
  const ledger = recalculateLedger({
    columns: [],
    rows: sheets.flatMap((s) => s.sheet.rows),
    totals: { totalSupplied: 0, totalPayments: 0, balanceDue: 0 },
  });
  const rows = ledger.rows
    .filter((r) => r.date || n(r.litres) || n(r.amount))
    .map((r) => [
      String(r.date || ""),
      String(r.reg || ""),
      String(r.fuel || ""),
      n(r.litres),
      n(r.amount),
      n(r.debt),
    ]);
  return make(
    "fuel-statement",
    "Fuel statement",
    [
      text("Date"),
      text("Vehicle / entry"),
      text("Fuel"),
      number("Litres"),
      money("Amount"),
      money("Balance"),
    ],
    rows,
    [
      {
        label: "Litres supplied",
        value: ledger.totals.totalSupplied,
        kind: "number",
      },
      { label: "Payments", value: ledger.totals.totalPayments, kind: "money" },
      { label: "Balance due", value: ledger.totals.balanceDue, kind: "money" },
    ],
  );
}

function invoices(src: CustomerRecordSources) {
  const rows = Object.entries(src.invoices || {})
    .filter(
      ([, inv]) =>
        inv &&
        inv.status !== "void" &&
        isMine(src, inv.customer?.name || inv.customerName),
    )
    .map(([num, inv]) => [
      recordDay(inv.date),
      String(inv.number || num),
      STATE_LABELS[stateOf(inv, todayLocalISO())],
      n(inv.totalAmount),
      balanceOf(inv),
    ])
    .sort(byFirstColumn);
  return make(
    "invoices",
    "Invoices",
    [
      text("Date"),
      text("Invoice no."),
      text("Status"),
      money("Total"),
      money("Left to pay"),
    ],
    rows,
    [
      { label: "Invoiced", value: sum(rows, 3), kind: "money" },
      {
        label: "Unpaid",
        value: sum(rows, 4),
        kind: "money",
      },
    ],
  );
}

function purchases(src: CustomerRecordSources) {
  const rows = (src.posTransactions || [])
    .filter((t) => isMine(src, t?.customerName))
    .map((t) => {
      const items: any[] = Array.isArray(t.items) ? t.items : [];
      return [
        recordDay(posSaleDate(t)),
        String(t.invoiceNumber || t.receiptNumber || ""),
        items
          .map((i) => i?.name)
          .filter(Boolean)
          .join(", "),
        items.reduce((s, i) => s + posItemLitres(i), 0),
        posPaymentMethod(t).toUpperCase(),
        n(t.total),
      ];
    })
    .sort(byFirstColumn);
  return make(
    "purchases",
    "Purchase receipts",
    [
      text("Date"),
      text("Receipt no."),
      text("Items"),
      number("Litres"),
      text("Paid by"),
      money("Total"),
    ],
    rows,
    [
      { label: "Litres", value: sum(rows, 3), kind: "number" },
      { label: "Total paid", value: sum(rows, 5), kind: "money" },
    ],
  );
}

function quotations(src: CustomerRecordSources) {
  const rows = (src.quotations || [])
    .filter(
      // A draft is the station's working copy, not something it has offered.
      (q) => q && q.status !== "draft" && isMine(src, q.customerName),
    )
    .map((q) => [
      recordDay(q.date),
      String(q.quoteNumber || ""),
      recordDay(q.validUntil),
      String(q.status || ""),
      n(q.totalAmount),
    ])
    .sort(byFirstColumn);
  return make(
    "quotations",
    "Quotations",
    [
      text("Date"),
      text("Quote no."),
      text("Valid until"),
      text("Status"),
      money("Total"),
    ],
    rows,
    [],
  );
}

function receipts(src: CustomerRecordSources) {
  const rows = (src.receipts || [])
    .filter((r) => isMine(src, r?.customerName))
    .map((r) => {
      const lines: any[] = Array.isArray(r.items) ? r.items : [];
      const subtotal = lines.reduce((s, i) => s + n(i.quantity) * n(i.rate), 0);
      const total =
        n(r.totalAmount) ||
        subtotal * (r.taxEnabled ? 1 + n(r.taxRate) / 100 : 1);
      return [
        recordDay(r.receiptDate),
        String(r.receiptNumber || ""),
        String(r.invoiceReference || ""),
        String(r.paymentMethod || ""),
        total,
      ];
    })
    .sort(byFirstColumn);
  return make(
    "receipts",
    "Official receipts",
    [
      text("Date"),
      text("Receipt no."),
      text("For invoice"),
      text("Paid by"),
      money("Amount"),
    ],
    rows,
    [{ label: "Received", value: sum(rows, 4), kind: "money" }],
  );
}

export function buildCustomerRecords(
  src: CustomerRecordSources,
): CustomerRecord[] {
  const nameLinked = [src.accountName, ...(src.otherNames || [])].some((x) =>
    isNameShared(x, src.allAccountNames),
  )
    ? []
    : [fuelStatement, invoices, purchases, receipts, quotations];
  return [accountStatement, ...nameLinked]
    .map((build) => build(src))
    .filter((r): r is CustomerRecord => r !== null);
}
