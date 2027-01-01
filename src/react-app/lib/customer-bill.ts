/**
 * Statements and invoices for any period, made from the records on a
 * customer's page. The customer and the station use the same ones, so both get
 * the same figures.
 */
import type {
  CustomerRecord,
  RecordCell,
} from "@/react-app/lib/customer-records";
import { groupKey } from "@/react-app/lib/names";
import { recordDay } from "@/react-app/lib/record-fields";

export interface BillLine {
  day: string;
  text: string;
  /** "" when no vehicle was written down. */
  vehicle: string;
  fuel: string;
  litres: number;
  /** Payments are below zero. */
  amount: number;
  sale: boolean;
  cells: RecordCell[];
}
export interface BillSource {
  id: string;
  label: string;
  lines: BillLine[];
  /** Owed before the first line, when older lines were left out. */
  before: number;
  /** The first day that is complete, when older lines were left out. */
  since: string;
  record: CustomerRecord;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** What stands in the vehicle column of lines that are no fuel sale. */
const NOT_A_VEHICLE = /^(payment|carried over debt|opening balance|pos\b.*)$/i;
const PLATE = /\b([A-Z]{2,3})\s?-?(\d{3,4})\s?([A-Z]{0,2})\b/;
export const plateKey = (v: string) => groupKey("vehicle", v).toUpperCase();

export function billSources(records: CustomerRecord[]): BillSource[] {
  const out: BillSource[] = [];
  const add = (
    record: CustomerRecord | undefined,
    label: string,
    line: (r: RecordCell[]) => BillLine,
    balanceAt: number,
  ) => {
    if (!record?.rows.length) return;
    const lines = record.rows.map(line);
    out.push({
      id: record.id,
      label,
      lines,
      before: r2(Number(record.rows[0][balanceAt]) - lines[0].amount) || 0,
      since: record.omitted ? lines[0].day : "",
      record,
    });
  };
  add(
    records.find((r) => r.id === "fuel-statement"),
    "Fuel statement",
    (r) => {
      const entry = String(r[1] || "").trim();
      const amount = Number(r[4]) || 0;
      const sale = amount > 0 && !NOT_A_VEHICLE.test(entry);
      return {
        day: recordDay(String(r[0])),
        text: entry,
        vehicle: sale ? entry : "",
        fuel: String(r[2] || ""),
        litres: Number(r[3]) || 0,
        amount,
        sale,
        cells: r,
      };
    },
    5,
  );
  add(
    records.find((r) => r.id === "account-statement"),
    "Credit account",
    (r) => {
      const text = String(r[2] || "");
      const amount = Number(r[3]) || 0;
      const plate = PLATE.exec(text.toUpperCase());
      return {
        day: recordDay(String(r[0])),
        text: text || String(r[1]),
        vehicle: plate ? `${plate[1]} ${plate[2]}${plate[3]}` : "",
        fuel: "",
        litres: 0,
        amount,
        sale: amount > 0 && !/^opening balance$/i.test(text.trim()),
        cells: r,
      };
    },
    4,
  );
  return out;
}

const within = (l: BillLine, from: string, to: string) =>
  (!from || l.day >= from) && (!to || (!!l.day && l.day <= to));

export interface PeriodTotals {
  opening: number;
  supplied: number;
  paid: number;
  closing: number;
  lines: BillLine[];
}
export function periodOf(
  s: BillSource,
  from: string,
  to: string,
): PeriodTotals {
  let opening = s.before;
  let supplied = 0;
  let paid = 0;
  const lines: BillLine[] = [];
  for (const l of s.lines) {
    if (within(l, from, to)) {
      lines.push(l);
      if (l.amount < 0) paid -= l.amount;
      else supplied += l.amount;
    } else if (from && l.day < from) opening += l.amount;
  }
  return {
    opening: r2(opening),
    supplied: r2(supplied),
    paid: r2(paid),
    closing: r2(opening + supplied - paid),
    lines,
  };
}

const human = (day: string) => day.split("-").reverse().join("/");
export const periodText = (from: string, to: string) =>
  from && to
    ? `${human(from)} to ${human(to)}`
    : from
      ? `since ${human(from)}`
      : to
        ? `until ${human(to)}`
        : "all days";

/** The statement of a period as a record, for view, PDF, spreadsheet, print. */
export function periodStatement(
  s: BillSource,
  from: string,
  to: string,
): CustomerRecord {
  const p = periodOf(s, from, to);
  const last = s.record.columns.length - 1;
  let running = p.opening;
  const blank = s.record.columns.map((c) => (c.kind === "text" ? "" : 0));
  const first: RecordCell[] = [...blank];
  first[0] = from || p.lines[0]?.day || "";
  first[1] = "Brought forward";
  first[last] = p.opening;
  return {
    id: `${s.id}-period`,
    title: `${s.record.title}, ${periodText(from, to)}`,
    columns: s.record.columns,
    rows: [
      ...(p.opening ? [first] : []),
      ...p.lines.map((l) => {
        running = r2(running + l.amount);
        const cells = [...l.cells];
        cells[last] = running;
        return cells;
      }),
    ],
    summary: [
      { label: "Brought forward", value: p.opening, kind: "money" },
      { label: "Supplied", value: p.supplied, kind: "money" },
      { label: "Paid", value: p.paid, kind: "money" },
      { label: "Balance", value: p.closing, kind: "money" },
    ],
    omitted: 0,
  };
}

export interface VehicleTotal {
  key: string;
  label: string;
  fills: number;
  litres: number;
  amount: number;
}
/** Every vehicle with fuel in the period, the biggest amount first. */
export function vehiclesIn(
  s: BillSource,
  from: string,
  to: string,
): VehicleTotal[] {
  const by = new Map<string, VehicleTotal>();
  for (const l of s.lines) {
    if (!l.sale || !within(l, from, to)) continue;
    const key = plateKey(l.vehicle);
    const v = by.get(key) ?? {
      key,
      label: l.vehicle.toUpperCase() || "No vehicle written",
      fills: 0,
      litres: 0,
      amount: 0,
    };
    v.fills += 1;
    v.litres = r2(v.litres + l.litres);
    v.amount = r2(v.amount + l.amount);
    by.set(key, v);
  }
  return [...by.values()].sort((a, b) => b.amount - a.amount);
}

export interface Bill {
  number: string;
  /** Empty for an invoice over several vehicles. */
  vehicle: string;
  lines: BillLine[];
  litres: number;
  total: number;
}

/** The same choice always gives the same number. */
function billNumber(who: string, from: string, to: string, what: string) {
  let h = 2166136261;
  for (const c of `${who}|${from}|${to}|${what}`)
    h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const code = (h >>> 0).toString(36).toUpperCase().padStart(7, "0").slice(-5);
  return `FS-${(to || from).replace(/-/g, "").slice(2) || "ALL"}-${code}`;
}

/** One invoice for the chosen vehicles together, or one for each of them. */
export function billsFor(
  s: BillSource,
  opts: {
    from: string;
    to: string;
    /** Keys from `vehiclesIn`. None means all. */
    vehicles: string[];
    each: boolean;
    customer: string;
  },
): Bill[] {
  const { from, to, vehicles, each, customer } = opts;
  const all = vehiclesIn(s, from, to);
  const chosen = vehicles.length
    ? all.filter((v) => vehicles.includes(v.key))
    : all;
  const make = (group: VehicleTotal[]): Bill => {
    const keys = group.map((v) => v.key);
    const lines = s.lines.filter(
      (l) =>
        l.sale && within(l, from, to) && keys.includes(plateKey(l.vehicle)),
    );
    return {
      number: billNumber(customer, from, to, [...keys].sort().join()),
      vehicle: group.length === 1 ? group[0].label : "",
      lines,
      litres: r2(lines.reduce((n, l) => n + l.litres, 0)),
      total: r2(lines.reduce((n, l) => n + l.amount, 0)),
    };
  };
  if (!chosen.length) return [];
  return each ? chosen.map((v) => make([v])) : [make(chosen)];
}
