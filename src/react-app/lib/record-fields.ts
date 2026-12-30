/**
 * Canonical field readers for records shared between tabs.
 *
 * Several report views read keys the writers never save: Credit Management
 * stores `balanceUsed` (not `balance`), Point of Sale stores `timestamp` and
 * `paymentMethod` (not `date`/`payment`), purchase orders store
 * `liters`/`expectedDate`/`actualDate`. Every such view compiled, rendered, and
 * silently showed zeros. Read these records through here, not by key.
 */
import { localDateISO } from "@/react-app/lib/dates";

type Rec = object | null | undefined;

function field(rec: Rec, key: string): unknown {
  return (rec as Record<string, unknown> | null | undefined)?.[key];
}

function firstText(rec: Rec, keys: string[]): string {
  for (const key of keys) {
    const v = field(rec, key);
    if (typeof v === "string" && v) return v;
  }
  return "";
}

/** What a credit customer owes. */
export function creditBalance(account: Rec): number {
  for (const key of ["balanceUsed", "balance", "outstandingBalance"]) {
    const v = field(account, key);
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

/** When a POS sale happened (ISO), or "" when the record carries no date. */
export function posSaleDate(txn: Rec): string {
  return firstText(txn, [
    "timestamp",
    "date",
    "createdAt",
    "created_at",
    "transaction_time",
  ]);
}

/** How a POS sale was paid; "cash" when unrecorded. */
export function posPaymentMethod(txn: Rec): string {
  return (
    firstText(txn, ["paymentMethod", "payment", "payment_method", "method"]) ||
    "cash"
  );
}

/** Litres on a POS line. Non-fuel lines have none. */
export function posItemLitres(item: Rec): number {
  const litres = Number(field(item, "litres"));
  if (Number.isFinite(litres) && litres > 0) {
    // `litres` is per unit; the cart's +/- buttons change `quantity`.
    const qty = Number(field(item, "quantity"));
    return litres * (Number.isFinite(qty) && qty > 0 ? qty : 1);
  }
  return 0;
}

/** Rejected expenses were never paid, so they are not spending. */
export function isSpentExpense(expense: Rec): boolean {
  return field(expense, "status") !== "rejected";
}

/**
 * Parse a stored date. A bare YYYY-MM-DD is a calendar day, so it is read as
 * LOCAL midnight; `new Date("2026-12-30")` would be UTC midnight, which is a
 * different day west of UTC and 03:00 in Kenya.
 */
export function parseRecordDate(value: unknown): Date {
  if (typeof value === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return new Date(value as string);
}

/** The local calendar day of a stored date, or "" when it is not a date. */
export function recordDay(value: unknown): string {
  const d = parseRecordDate(value);
  return Number.isNaN(d.getTime()) ? "" : localDateISO(d);
}
