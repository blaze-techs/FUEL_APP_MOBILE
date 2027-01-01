/** How sales go: by day, by weekday, against the time before, and ahead. */
import { localDateISO } from "@/react-app/lib/dates";

export interface DayTotal {
  date: string;
  fuel: number;
  litres: number;
  shop: number;
}
export const totalOf = (d: Pick<DayTotal, "fuel" | "shop">) => d.fuel + d.shop;

export function byDay(
  shifts: Array<{ date: string; amount: number; litres: number }>,
  shop: Array<{ date: string; amount: number }>,
): DayTotal[] {
  const m = new Map<string, DayTotal>();
  const day = (date: string) => {
    let d = m.get(date);
    if (!d) m.set(date, (d = { date, fuel: 0, litres: 0, shop: 0 }));
    return d;
  };
  for (const s of shifts) {
    const d = day(s.date);
    d.fuel += s.amount;
    d.litres += s.litres;
  }
  for (const s of shop) day(s.date).shop += s.amount;
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export const addDay = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDateISO(d);
};
/** Just as many days, right before. */
export function rangeBefore(from: string, to: string) {
  const days =
    Math.round(
      (new Date(`${to}T12:00:00`).getTime() -
        new Date(`${from}T12:00:00`).getTime()) /
        86_400_000,
    ) + 1;
  return { from: addDay(from, -days), to: addDay(from, -1), days };
}
/** In percent; nothing when there is nothing to compare with. */
export const changeOf = (now: number, before: number): number | null =>
  before > 0 ? ((now - before) / before) * 100 : null;

export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const weekday = (iso: string) => new Date(`${iso}T12:00:00`).getDay();

/** What a weekday brings on average, over the days that have a record. */
export function byWeekday(days: DayTotal[]) {
  return [1, 2, 3, 4, 5, 6, 0].map((w) => {
    const list = days.filter((d) => weekday(d.date) === w).map(totalOf);
    return {
      name: WEEKDAYS[w],
      days: list.length,
      average: list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0,
    };
  });
}

export type Ahead = Known | { date: string; expected: null };
interface Known {
  date: string;
  expected: number;
  low: number;
  high: number;
  /** How many days it rests on. */
  from: number;
}
/**
 * The next days, from the same weekday in the last eight weeks. Days without a
 * record are left out; a weekday with fewer than two gives no figure.
 */
export function ahead(days: DayTotal[], today: string, count = 7): Ahead[] {
  const since = addDay(today, -56);
  const known = days.filter(
    (d) => d.date >= since && d.date < today && totalOf(d) > 0,
  );
  return Array.from({ length: count }, (_, i) => {
    const date = addDay(today, i + 1);
    const same = known
      .filter((d) => weekday(d.date) === weekday(date))
      .map(totalOf);
    if (same.length < 2) return { date, expected: null };
    return {
      date,
      expected: same.reduce((a, b) => a + b, 0) / same.length,
      low: Math.min(...same),
      high: Math.max(...same),
      from: same.length,
    };
  });
}
