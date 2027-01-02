/**
 * Takes out records that say nothing ("3, Other, Cash") and the lesser of two
 * that are the same money. What is taken out is kept, and can be put back; a
 * record that somebody put back, or called right, is never taken out again.
 */
import { isName, sameExpense, unclear } from "@/react-app/lib/expense-check";
import { allSpending, type Expense } from "@/react-app/lib/spending";

export const REMOVED_KEY = "records_removed";

export interface Removed {
  id: string;
  kind: "expense" | "delivery";
  at: string;
  why: string;
  record: any;
}

const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const text = (v: unknown) => String(v ?? "").trim();
const num = (v: unknown) => Number(v) || 0;

/** How much is known about an expense: the one that says more is kept. */
function worth(e: any): number {
  return (
    (e.receiptUrl ? 16 : 0) +
    (e.status === "approved" ? 8 : 0) +
    (text(e.reference) ? 4 : 0) +
    (text(e.vendor) ? 2 : 0) +
    (e.category && e.category !== "other" ? 2 : 0) +
    Math.min(text(e.description).length, 60) / 60
  );
}
/** The better of two, with what only the other one had. */
function best<T extends Record<string, any>>(a: T, b: T): [keep: T, drop: T] {
  const [keep, drop] = worth(b) > worth(a) ? [b, a] : [a, b];
  const out: Record<string, any> = { ...keep };
  for (const k of ["receiptUrl", "vendor", "reference", "monthly"])
    if (!out[k] && drop[k]) out[k] = drop[k];
  if (out.category === "other" && drop.category) out.category = drop.category;
  return [out as T, drop];
}

const asked = (e: any) => ({
  date: text(e.date),
  amount: num(e.amount),
  description: text(e.description),
  reference: text(e.reference),
});

export function tidyExpenses(
  expenses: unknown,
  history: Record<string, any> | undefined,
  at: string,
): { expenses: any[]; removed: Removed[] } {
  const rows = list(expenses);
  const onShifts = allSpending({ expenses: [], history }).map((s) => ({
    date: s.date,
    amount: s.amount,
    description: s.words,
  }));
  const removed: Removed[] = [];
  const out = (record: any, why: string) =>
    removed.push({ id: text(record.id), kind: "expense", at, why, record });
  const kept: any[] = [];
  let changed = false;
  for (let e of rows) {
    if (e.checked || e.status === "rejected") {
      kept.push(e);
      continue;
    }
    const why = unclear(e.description);
    if (why) {
      // A receipt, or who was paid, still says what it was.
      if (e.receiptUrl) {
        kept.push(e);
        continue;
      }
      if (!isName(e.vendor)) {
        out(e, why);
        continue;
      }
      e = { ...e, description: `Paid to ${text(e.vendor)}` };
      changed = true;
    }
    if (
      !e.receiptUrl &&
      onShifts.some((s) => sameExpense(s, { ...asked(e), reference: "" }))
    ) {
      out(e, "The same money is on the shift page, which is kept.");
      continue;
    }
    const n = kept.findIndex(
      (k) =>
        !k.checked &&
        k.status !== "rejected" &&
        sameExpense(asked(k), asked(e)),
    );
    if (n < 0) {
      kept.push(e);
      continue;
    }
    const [keep, drop] = best(kept[n], e);
    kept[n] = keep;
    out(
      drop,
      `The same as "${text(keep.description)}", which says more and is kept.`,
    );
  }
  return removed.length || changed
    ? { expenses: kept, removed }
    : { expenses: expenses as any[], removed };
}

/** One delivery that was saved twice: the same invoice, or the same all over. */
export function tidyDeliveries(
  deliveries: unknown,
  at: string,
): { deliveries: any[]; removed: Removed[] } {
  const rows = list(deliveries);
  const low = (v: unknown) =>
    text(v)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  const same = (a: any, b: any) =>
    low(a.fuelType) === low(b.fuelType) &&
    text(a.date) === text(b.date) &&
    num(a.quantity) > 0 &&
    Math.abs(num(a.quantity) - num(b.quantity)) < 0.01 &&
    (low(a.invoiceNo) || low(b.invoiceNo)
      ? low(a.invoiceNo) === low(b.invoiceNo)
      : ["time", "truckReg", "driverName", "supplier"].every(
          (k) => low(a[k]) === low(b[k]),
        ) && !!low(a.truckReg));
  const filled = (r: any) =>
    Object.values(r).filter((v) => v !== "" && v != null && v !== 0).length;
  const removed: Removed[] = [];
  const kept: any[] = [];
  for (const r of rows) {
    const n = r.checked ? -1 : kept.findIndex((k) => !k.checked && same(k, r));
    if (n < 0) {
      kept.push(r);
      continue;
    }
    const [keep, drop] =
      filled(r) > filled(kept[n]) ? [r, kept[n]] : [kept[n], r];
    kept[n] = keep;
    removed.push({
      id: text(drop.id),
      kind: "delivery",
      at,
      why: "This delivery was saved twice.",
      record: drop,
    });
  }
  return { deliveries: removed.length ? kept : (deliveries as any[]), removed };
}

const DAYS = 180;
/** The list of what was taken out, with these added. Old ones go at last. */
export function withRemoved(now: unknown, more: Removed[], at: string) {
  const seen = new Set(more.map((r) => `${r.kind}|${r.id}`));
  const last = Date.parse(at) - DAYS * 864e5;
  return [
    ...more,
    ...list(now).filter(
      (r) => !seen.has(`${r.kind}|${r.id}`) && Date.parse(r.at) > last,
    ),
  ] as Removed[];
}
/** As it is put back: it stays. */
export const putBack = (r: Removed): Expense | any => ({
  ...r.record,
  checked: true,
});
