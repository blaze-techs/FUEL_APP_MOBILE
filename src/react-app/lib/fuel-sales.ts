/**
 * What the saved shifts say was sold, for every report.
 *
 * Fuel Sales Report, Fuel Mix, Cash Flow and Nozzle Analysis each added up the
 * shifts (or only the till sales) in their own way, so the same month showed a
 * different figure on every screen. They all read it here.
 */
import {
  shiftFuelTotals,
  shiftPumpsByFuel,
} from "@/react-app/lib/shift-totals";
import { shiftOrder } from "@/react-app/lib/shift-close";
import { recordDay } from "@/react-app/lib/record-fields";

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface SoldShift {
  key: string;
  date: string;
  shift: "Day" | "Night";
  fuels: Record<string, { amount: number; litres: number }>;
  amount: number;
  litres: number;
  /** M-PESA tills. */
  till: number;
  /** Cash handed over, when the shift was closed with it. */
  cash: number | null;
  expenses: number;
}

/** Shifts with sales between two days (YYYY-MM-DD), oldest first. */
export function soldShifts(
  history: Record<string, any> | undefined,
  from = "",
  to = "9999",
): SoldShift[] {
  const out: SoldShift[] = [];
  for (const [key, entry] of Object.entries(history || {})) {
    const m = /^(\d{4}-\d{2}-\d{2})_(day|night)$/i.exec(key);
    if (!m || m[1] < from || m[1] > to) continue;
    const fuels: SoldShift["fuels"] = {};
    let amount = 0;
    let litres = 0;
    for (const [fuel, t] of Object.entries(shiftFuelTotals(entry))) {
      if (!t.amount && !t.litres) continue;
      fuels[fuel] = { amount: r2(t.amount), litres: r2(t.litres) };
      amount += t.amount;
      litres += t.litres;
    }
    // Opened but never filled in is not a shift that sold nothing.
    if (!entry?.shiftClose && !amount && !litres) continue;
    const cash = entry?.shiftClose?.cash;
    out.push({
      key,
      date: m[1],
      shift: /night/i.test(m[2]) ? "Night" : "Day",
      fuels,
      amount: r2(amount),
      litres: r2(litres),
      till: num(entry?.tillPayment),
      cash: typeof cash === "number" ? cash : null,
      expenses: r2(
        (entry?.expenses || []).reduce(
          (s: number, e: any) => s + num(e?.amount),
          0,
        ),
      ),
    });
  }
  return out.sort((a, b) => (shiftOrder(a.key) < shiftOrder(b.key) ? -1 : 1));
}

/** The same shifts added up per fuel, best seller first. */
export function fuelMix(shifts: SoldShift[]) {
  const by: SoldShift["fuels"] = {};
  for (const s of shifts)
    for (const [fuel, t] of Object.entries(s.fuels)) {
      const row = (by[fuel] ??= { amount: 0, litres: 0 });
      row.amount = r2(row.amount + t.amount);
      row.litres = r2(row.litres + t.litres);
    }
  const amount = r2(Object.values(by).reduce((s, t) => s + t.amount, 0));
  const litres = r2(Object.values(by).reduce((s, t) => s + t.litres, 0));
  return {
    amount,
    litres,
    rows: Object.entries(by)
      .map(([fuel, t]) => ({
        fuel,
        ...t,
        amountShare: amount ? (t.amount / amount) * 100 : 0,
        litreShare: litres ? (t.litres / litres) * 100 : 0,
      }))
      .sort((a, b) => b.amount - a.amount),
  };
}

export interface NozzleRow {
  id: string;
  fuel: string;
  pumpId: string;
  name: string;
  litres: number;
  amount: number;
  shifts: number;
  opening: number | null;
  closing: number | null;
}

/** Each nozzle's sales over the period, from the saved readings. */
export function nozzleSales(
  history: Record<string, any> | undefined,
  from: string,
  to: string,
): NozzleRow[] {
  const by = new Map<string, NozzleRow>();
  for (const s of soldShifts(history, from, to)) {
    const entry = history![s.key];
    if (entry?.totalsOnly) continue;
    for (const [fuel, pumps] of Object.entries(shiftPumpsByFuel(entry)))
      for (const p of pumps as any[]) {
        const id = `${fuel}-${p?.id ?? p?.name ?? "?"}`;
        const row =
          by.get(id) ??
          ({
            id,
            fuel,
            pumpId: String(p?.id ?? ""),
            name:
              p?.name || (p?.nozzleNo ? `No.${p.nozzleNo}` : p?.id) || "Pump",
            litres: 0,
            amount: 0,
            shifts: 0,
            opening: num(p?.openingL) || null,
            closing: null,
          } satisfies NozzleRow);
        row.litres = r2(row.litres + num(p?.salesL));
        row.amount = r2(row.amount + num(p?.salesKsh));
        if (num(p?.salesL) || num(p?.salesKsh)) row.shifts += 1;
        if (num(p?.closingL)) row.closing = num(p.closingL);
        by.set(id, row);
      }
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

interface MoneyMonth {
  month: string;
  fuel: number;
  shop: number;
  /** Sold on account: no money came in yet. */
  onCredit: number;
  /** Paid off by account customers. */
  collected: number;
  expenses: number;
  in: number;
  out: number;
  net: number;
}

export interface CreditMove {
  date: string;
  /** What was taken on account; negative for a payment. */
  amount: number;
}

/** Money in and out per month, newest first. */
export function cashFlow(src: {
  shifts: SoldShift[];
  shop: { date: string; amount: number }[];
  credit: CreditMove[];
  expenses: { date?: string; amount?: number }[];
}): MoneyMonth[] {
  const by = new Map<string, MoneyMonth>();
  const row = (date: string) => {
    const month = date.slice(0, 7);
    let m = by.get(month);
    if (!m) {
      m = {
        month,
        fuel: 0,
        shop: 0,
        onCredit: 0,
        collected: 0,
        expenses: 0,
        in: 0,
        out: 0,
        net: 0,
      };
      by.set(month, m);
    }
    return m;
  };
  for (const s of src.shifts) {
    const m = row(s.date);
    m.fuel += s.amount;
    m.expenses += s.expenses;
  }
  for (const s of src.shop) row(s.date).shop += s.amount;
  for (const c of src.credit) {
    const day = recordDay(c.date);
    if (!day) continue;
    if (c.amount > 0) row(day).onCredit += c.amount;
    else row(day).collected -= c.amount;
  }
  for (const e of src.expenses) {
    const day = recordDay(e.date);
    if (day) row(day).expenses += num(e.amount);
  }
  return [...by.values()]
    .map((m) => {
      const money = r2(m.fuel + m.shop - m.onCredit + m.collected);
      const out = r2(m.expenses);
      return { ...m, in: money, out, net: r2(money - out) };
    })
    .sort((a, b) => b.month.localeCompare(a.month));
}
