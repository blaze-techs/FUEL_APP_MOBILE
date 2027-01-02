/**
 * A station's figures for the pages outside the main app (Station Access and
 * the partner pages). They are worked out by the same code as in the main app,
 * from the same records, each time somebody looks: no page keeps its own copy.
 *
 * The server loads this, so imports are relative and end in `.js`.
 */
import { soldShifts, fuelMix } from "./fuel-sales.js";
import { shiftPumpsByFuel } from "./shift-totals.js";
import { creditBalance } from "./record-fields.js";
import { statementDebt, statementSheets } from "./delivery-ledger.js";
import { sameName } from "./names.js";
import { normalizeFuelType } from "../config/pricing.js";

type Row = Record<string, any>;
const list = (v: unknown): Row[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Today where the station is. The server's own clock is in another country. */
export function dayIn(timeZone: string | undefined, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "Africa/Nairobi",
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}
export const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export interface BranchFigures {
  today: number;
  week: number;
  weekBefore: number;
  month: number;
  litresMonth: number;
  days: Array<{ day: string; amount: number; litres: number }>;
  mix: Array<{ fuel: string; amount: number; litres: number }>;
  lastShift: string;
}

export function salesFigures(history: unknown, today: string): BranchFigures {
  const sold = soldShifts(history as Record<string, any> | undefined);
  const between = (from: string, to: string) =>
    sold.filter((s) => s.date >= from && s.date <= to);
  const sum = (rows: typeof sold, key: "amount" | "litres") =>
    Math.round(rows.reduce((n, s) => n + s[key], 0) * 100) / 100;
  const month = between(`${today.slice(0, 7)}-01`, today);
  return {
    today: sum(between(today, today), "amount"),
    week: sum(between(addDays(today, -6), today), "amount"),
    weekBefore: sum(between(addDays(today, -13), addDays(today, -7)), "amount"),
    month: sum(month, "amount"),
    litresMonth: sum(month, "litres"),
    days: Array.from({ length: 14 }, (_, i) => {
      const day = addDays(today, i - 13);
      const rows = between(day, day);
      return { day, amount: sum(rows, "amount"), litres: sum(rows, "litres") };
    }),
    mix: fuelMix(month).rows.map(({ fuel, amount, litres }) => ({
      fuel,
      amount,
      litres,
    })),
    lastShift: sold[sold.length - 1]?.date || "",
  };
}

/** The saved shifts, the newest first. */
export const shiftRows = (history: unknown, most = 60) =>
  soldShifts(history as Record<string, any> | undefined)
    .slice(-most)
    .reverse()
    .map((s) => ({
      date: s.date,
      shift: s.shift,
      amount: s.amount,
      litres: s.litres,
      till: s.till,
      cash: s.cash,
      expenses: s.expenses,
    }));

/** What is in each tank: the newest measure, or the last shift's closing. */
export function tankRows(
  history: unknown,
  readings: unknown,
): Array<{ fuel: string; litres: number; date: string; water?: number }> {
  const out = new Map<
    string,
    { fuel: string; litres: number; date: string; water?: number }
  >();
  const put = (
    fuel: string,
    litres: unknown,
    date: string,
    water?: unknown,
  ) => {
    if (!fuel || litres === undefined || litres === null || litres === "")
      return;
    const key = normalizeFuelType(fuel) || fuel.toLowerCase();
    const old = out.get(key);
    if (old && old.date > date) return;
    out.set(key, {
      fuel: old?.fuel || fuel,
      litres: num(litres),
      date,
      ...(num(water) > 0 && { water: num(water) }),
    });
  };
  for (const [key, e] of Object.entries(
    (history || {}) as Record<string, any>,
  )) {
    const day = /^(\d{4}-\d{2}-\d{2})_(day|night)$/i.exec(key);
    if (!day) continue;
    const at = `${day[1]}T${/night/i.test(day[2]) ? "23" : "18"}:00`;
    for (const [fuel, t] of Object.entries(
      (e?.fuelTankValuesByType || {}) as Record<string, any>,
    ))
      if (num(t?.closing) > 0) put(fuel, t.closing, at);
  }
  for (const r of list(readings))
    put(
      String(r.fuelType || r.label || ""),
      r.measuredLevel,
      String(r.date || ""),
      r.waterMm,
    );
  return [...out.values()];
}

export const pumpRows = (compact: Row) => {
  const last = Object.keys(compact.salesHistory || {})
    .sort()
    .pop();
  const now = shiftPumpsByFuel(compact);
  const pumps = Object.values(now).some((p) => p?.length)
    ? now
    : shiftPumpsByFuel(last ? compact.salesHistory[last] : {});
  return Object.entries(pumps).map(([fuel, p]) => ({ fuel, count: p.length }));
};

/** What customers owe: credit accounts and fuel statements together. */
export const owedBy = (accounts: unknown, compact: Row) =>
  Math.round(
    list(accounts).reduce((n, a) => n + Math.max(0, creditBalance(a)), 0) +
      statementDebt(compact),
  );
export const debtRows = (accounts: unknown, compact: Row) => [
  ...list(accounts).map((a) => ({
    name: String(a.customerName || a.name || ""),
    balance: creditBalance(a),
    limit: num(a.creditLimit),
    status: String(a.status || "active"),
  })),
  ...statementSheets(compact)
    .filter((s) => s.sheet.totals.balanceDue > 0)
    .map((s) => ({
      name: s.name,
      balance: s.sheet.totals.balanceDue,
      limit: 0,
      status: "fuel statement",
    })),
];

/** The plan from today on, and somebody's own shifts. */
export const planRows = (shifts: unknown, today: string, days = 14) =>
  list(shifts)
    .filter(
      (s) =>
        s.status === "active" ||
        (String(s.date) >= today && String(s.date) <= addDays(today, days)),
    )
    .sort((a, b) =>
      `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`),
    )
    .slice(0, 200)
    .map((s) => ({
      name: String(s.employeeName || ""),
      date: String(s.date || ""),
      start: String(s.startTime || ""),
      end: String(s.endTime || ""),
      pump: String(s.pumpAssigned || ""),
      status: String(s.status || ""),
    }));
export const ownShifts = (shifts: unknown, name: string) =>
  list(shifts)
    .filter((s) => sameName("staff", s.employeeName, name))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 31)
    .map((s) => ({
      date: String(s.date || ""),
      start: String(s.startTime || ""),
      end: String(s.endTime || ""),
      pump: String(s.pumpAssigned || ""),
      status: String(s.status || ""),
    }));

export const permitRows = (docs: unknown) =>
  list(docs)
    .filter((d) => d.expiryDate && !d.renewedBy)
    .map((d) => ({ name: String(d.name || ""), ends: String(d.expiryDate) }))
    .sort((a, b) => a.ends.localeCompare(b.ends));
