/**
 * Everything the station spent, from every tab that keeps it.
 *
 * Expenses showed only what was typed there, so it was empty for a station
 * that writes its expenses on the shift page or pays its fuel deliveries.
 */
import { sameExpense, unclear } from "@/react-app/lib/expense-check";
import { recordDay, isSpentExpense } from "@/react-app/lib/record-fields";

export const CATEGORIES = [
  { id: "fuel_purchase", label: "Fuel Purchase" },
  { id: "salaries", label: "Salaries & Wages" },
  { id: "maintenance", label: "Maintenance" },
  { id: "transport", label: "Transport & Logistics" },
  { id: "rent", label: "Rent & Utilities" },
  { id: "supplies", label: "Office Supplies" },
  { id: "taxes", label: "Taxes & Licenses" },
  { id: "other", label: "Other" },
] as const;
export const categoryLabel = (id: string) =>
  CATEGORIES.find((c) => c.id === id)?.label || "Other";

export interface Expense {
  id: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  paymentMethod: string;
  reference: string;
  vendor?: string;
  receiptUrl?: string;
  approvedBy: string;
  status: "pending" | "approved" | "rejected";
  stationId: string;
  createdAt: string;
  /** Somebody looked at it: it is right as it is. */
  checked?: boolean;
  /** Comes back every month. */
  monthly?: boolean;
}

export type SpendSource = "expense" | "shift" | "delivery" | "maintenance";
export const SOURCE_LABELS: Record<SpendSource, string> = {
  expense: "Expenses",
  shift: "Shift page",
  delivery: "Fuel delivery",
  maintenance: "Maintenance",
};

export interface Spending {
  id: string;
  source: SpendSource;
  date: string;
  category: string;
  description: string;
  amount: number;
  /** Counted in the total of running costs, as in the other reports. */
  counted: boolean;
  /** Where it can be changed. */
  tab: string;
  expense?: Expense;
  /** As it is written, without the shift. */
  words: string;
}

const num = (v: unknown) =>
  Number.isFinite(Number(v)) && v !== "" ? Number(v) : 0;

/** A typed or imported expense, with every field. */
export function fullExpense(e: any): Expense {
  return {
    ...e,
    id: String(e.id),
    date: recordDay(e.date) || String(e.date || ""),
    category: CATEGORIES.some((c) => c.id === e.category)
      ? e.category
      : "other",
    description: e.description || "",
    amount: num(e.amount),
    paymentMethod: e.paymentMethod || "Cash",
    reference: e.reference || "",
    approvedBy: e.approvedBy || "",
    status: ["pending", "approved", "rejected"].includes(e.status)
      ? e.status
      : "pending",
    stationId: e.stationId || "default",
    createdAt: e.createdAt || "",
  };
}

const GUESS: Array<[RegExp, string]> = [
  // "KCN (60 x 231.10)": litres at the price of fuel, for a vehicle.
  [/^K[A-Z]{2}\b.*\([\d.,]+ x [1-3]\d\d(\.\d+)?\)/, "fuel_purchase"],
  [/salar|wage|advance|staff|lunch|food|tea|meal/i, "salaries"],
  [/repair|spare|service|mainten|plumb|electrician|welding/i, "maintenance"],
  [/transport|boda|fare|taxi|lorry|delivery|parcel/i, "transport"],
  [/rent|electric|kplc|token|water|internet|airtime|wifi/i, "rent"],
  [/stationer|paper|book|pen|toner|soap|clean|tissue/i, "supplies"],
  [/tax|permit|licen|kra|county|epra|nema|fine/i, "taxes"],
  [/generator|diesel|petrol|fuel/i, "fuel_purchase"],
];
/** A shift page has only words: the kind is taken from them. */
export const guessCategory = (words: string) =>
  GUESS.find(([re]) => re.test(words))?.[1] ?? "other";

export function allSpending(src: {
  expenses: unknown;
  history?: Record<string, any>;
  deliveries?: any[];
  maintenance?: unknown;
}): Spending[] {
  const list = (v: unknown): any[] =>
    Array.isArray(v) ? v.filter(Boolean) : [];
  const typed = list(src.expenses)
    .filter((e) => e.id)
    .map(fullExpense);
  const out: Spending[] = typed.map((e) => ({
    id: e.id,
    source: "expense",
    date: e.date,
    category: e.category,
    description: e.description,
    amount: e.amount,
    counted: isSpentExpense(e),
    tab: "expenses",
    expense: e,
    words: e.description,
  }));
  /** Written in Expenses too: by its reference, or the same day and amount. */
  const typedToo = (date: string, amount: number, ...refs: unknown[]) =>
    typed.some(
      (e) =>
        refs.some((r) => r && e.reference === String(r)) ||
        (e.date === date && Math.abs(e.amount - amount) < 0.01),
    );
  for (const [key, entry] of Object.entries(src.history || {})) {
    const m = /^(\d{4}-\d{2}-\d{2})_(day|night)$/i.exec(key);
    if (!m) continue;
    list(entry?.expenses).forEach((e, i) => {
      if (!num(e.amount)) return;
      const name = String(e.name || e.desc || e.description || "Shift expense");
      out.push({
        id: `${key}-${i}`,
        source: "shift",
        date: m[1],
        category: guessCategory(name),
        description: `${name}, ${/night/i.test(m[2]) ? "Night" : "Day"} shift`,
        amount: num(e.amount),
        counted: true,
        tab: "sales",
        words: name,
      });
    });
  }
  for (const d of list(src.deliveries)) {
    const amount =
      num(d.totalAmount ?? d.totalCost) || num(d.quantity) * num(d.rate);
    const date = recordDay(d.date);
    if (!amount || !date || typedToo(date, amount, d.invoiceNo, d.id)) continue;
    out.push({
      id: `delivery-${d.id}`,
      source: "delivery",
      date,
      category: "fuel_purchase",
      description: [
        `${num(d.quantity).toLocaleString("en-US")} L ${d.fuelType || d.product || "fuel"}`,
        d.supplier,
      ]
        .filter(Boolean)
        .join(", "),
      amount,
      // Fuel is a cost when it is sold, which the profit reports work out.
      counted: false,
      tab: "offloading",
      words: "",
    });
  }
  for (const r of list(src.maintenance)) {
    const date = recordDay(r.completedDate || r.scheduledDate || r.createdAt);
    if (r.status !== "completed" || !num(r.cost) || !date) continue;
    if (typedToo(date, num(r.cost), r.id)) continue;
    out.push({
      id: `job-${r.id}`,
      source: "maintenance",
      date,
      category: "maintenance",
      description: [r.equipmentName, r.description].filter(Boolean).join(": "),
      amount: num(r.cost),
      counted: false,
      tab: "maintenance",
      words: "",
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export interface Doubt {
  spending: Spending;
  /** What is wrong with it. */
  why: string;
  /** Where the same money is written down too. */
  copy?: Spending;
}

/** Expenses that say nothing, and money that is written down twice. */
export function doubtful(all: Spending[]): Doubt[] {
  const list = all.filter(
    (s) =>
      (s.source === "expense" || s.source === "shift") &&
      s.expense?.status !== "rejected",
  );
  const asked = (s: Spending) => ({
    date: s.date,
    amount: s.amount,
    description: s.words,
    reference: s.expense?.reference,
  });
  const byDay = new Map<string, Spending[]>();
  for (const s of list) {
    const key = `${s.date}|${s.amount.toFixed(2)}`;
    byDay.set(key, [...(byDay.get(key) || []), s]);
  }
  const out: Doubt[] = [];
  const copies = new Set<string>();
  for (const same of byDay.values())
    for (const [n, s] of same.entries()) {
      // A shift and another shift can both pay for lunch.
      if (!s.expense || s.expense.checked) continue;
      const copy =
        same.find(
          (x) => x.source === "shift" && sameExpense(asked(x), asked(s)),
        ) ??
        same
          .slice(n + 1)
          .find((x) => x.expense && sameExpense(asked(x), asked(s)));
      if (!copy) continue;
      copies.add(s.id);
      out.push({
        spending: s,
        copy,
        why:
          copy.source === "shift"
            ? "The same money is on the shift page."
            : "The same money is written down twice.",
      });
    }
  for (const s of list) {
    if (s.expense?.checked || copies.has(s.id)) continue;
    const why = unclear(s.words);
    if (why) out.push({ spending: s, why });
  }
  return out.sort((a, b) => b.spending.date.localeCompare(a.spending.date));
}

/** What was spent in these days, by kind, the biggest first. */
export function byKind(all: Spending[], from: string, to: string) {
  const sums = new Map<string, number>();
  for (const s of all)
    if (s.counted && s.date >= from && s.date <= to)
      sums.set(s.category, (sums.get(s.category) || 0) + s.amount);
  return [...sums]
    .filter(([, total]) => total > 0)
    .map(([id, total]) => ({ id, label: categoryLabel(id), total }))
    .sort((a, b) => b.total - a.total);
}
