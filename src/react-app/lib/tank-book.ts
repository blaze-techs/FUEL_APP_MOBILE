/**
 * What should be in each tank: the last dipstick, plus fuel offloaded, minus
 * fuel sold. Every closed shift with a dipstick is a tank reading already, so
 * Tank Monitor and its alerts work without typing the same figures again.
 */
import { getFuelLabel, normalizeFuelType } from "@/react-app/config/pricing";
import { shiftForTime } from "@/react-app/lib/dates";
import {
  classifyReading,
  type TankReading,
} from "@/react-app/lib/forecourt-features";
import { isLogged } from "@/react-app/lib/shift-batch";
import { closingDips, shiftOrder } from "@/react-app/lib/shift-close";
import { shiftFuelTotals } from "@/react-app/lib/shift-totals";

type History = Record<string, any> | undefined;
interface Offload {
  date?: string;
  time?: string;
  fuelType?: string;
  quantity?: number;
}

export const fuelId = (f: unknown) =>
  normalizeFuelType(String(f || "")) || String(f || "").toLowerCase();
const r2 = (n: number) => Math.round(n * 100) / 100;
const SHIFT = /^\d{4}-\d{2}-\d{2}_(day|night)$/i;

export const shiftKeys = (history: History): string[] =>
  Object.keys(history || {})
    .filter((k) => SHIFT.test(k))
    .sort((a, b) => (shiftOrder(a) < shiftOrder(b) ? -1 : 1));

/**
 * Dipsticks somebody really took. A till sale opens a shift record with the
 * tank figures of another shift, and the manual form copies the opening level
 * into the closing one until it is changed.
 */
function dipsOf(entry: any): Record<string, number> {
  if (!isLogged(entry)) return {};
  const dips = closingDips(entry);
  if (entry.shiftClose || entry.fromSalesFormat) return dips;
  const sold = shiftFuelTotals(entry);
  const tanks = entry.fuelTankValuesByType || {};
  const opening: Record<string, unknown> = {
    petrol: entry.pmsTankOpening,
    diesel: entry.agoTankOpening,
  };
  for (const f of Object.keys(dips))
    if (
      Number(opening[f] ?? tanks[f]?.opening) === dips[f] &&
      (sold[fuelId(f)]?.litres || 0) > 0
    )
      delete dips[f];
  return dips;
}

/** Litres offloaded, by shift and fuel. */
function offloadsByShift(
  history: History,
  offloads: Offload[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of offloads || []) {
    const at = new Date(`${o.date}T${o.time || "12:00"}`);
    if (Number.isNaN(at.getTime()) || !(Number(o.quantity) > 0)) continue;
    const { date, shift } = shiftForTime(at);
    const id = `${date}_${shift}|${fuelId(o.fuelType)}`;
    out.set(id, (out.get(id) || 0) + Number(o.quantity));
  }
  // The same tanker is often written on the shift page too: counted once.
  for (const key of shiftKeys(history))
    for (const [fuel, d] of Object.entries(
      (history![key]?.shiftClose?.dips || {}) as Record<string, any>,
    )) {
      const id = `${key}|${fuelId(fuel)}`;
      if (Number(d?.delivered) > 0 && !out.has(id))
        out.set(id, Number(d.delivered));
    }
  return out;
}

export interface Book {
  litres: number;
  /** The shift whose dipstick it starts from. */
  since: string;
  sold: number;
  delivered: number;
}

/** Book stock of every fuel after the last saved shift and delivery. */
export function bookStock(
  history: History,
  offloads: Offload[],
  /** Typed or gauge readings, for a fuel that no shift has a dipstick of. */
  typed: TankReading[] = [],
): Record<string, Book> {
  const keys = shiftKeys(history);
  const into = offloadsByShift(history, offloads);
  const out: Record<string, Book> = {};
  const from = (f: string, litres: number, since: string) => {
    const sold = keys
      .filter((k) => shiftOrder(k) > shiftOrder(since))
      .reduce((s, k) => s + (shiftFuelTotals(history![k])[f]?.litres || 0), 0);
    const delivered = [...into]
      .filter(
        ([id]) =>
          id.endsWith(`|${f}`) &&
          shiftOrder(id.split("|")[0]) > shiftOrder(since),
      )
      .reduce((s, [, v]) => s + v, 0);
    out[f] = {
      litres: r2(litres + delivered - sold),
      since,
      sold: r2(sold),
      delivered: r2(delivered),
    };
  };
  for (let i = keys.length - 1; i >= 0; i--)
    for (const [fuel, litres] of Object.entries(dipsOf(history![keys[i]])))
      if (!out[fuelId(fuel)]) from(fuelId(fuel), litres, keys[i]);
  for (const r of [...typed].sort((a, b) => (a.date < b.date ? 1 : -1))) {
    const at = new Date(r.date);
    if (out[r.fuelType] || Number.isNaN(at.getTime())) continue;
    const { date, shift } = shiftForTime(at);
    from(r.fuelType, Number(r.measuredLevel) || 0, `${date}_${shift}`);
  }
  return out;
}

/** When a shift ends, in this device's time. */
const shiftEnd = (key: string): string => {
  const [date, shift] = key.split("_");
  const at = new Date(`${date}T14:00:00`);
  if (/night/i.test(shift)) {
    at.setDate(at.getDate() + 1);
    at.setHours(6);
  }
  return at.toISOString();
};

/** The dipsticks of the saved shifts as tank readings, newest first. */
export function readingsFromShifts(
  history: History,
  offloads: Offload[],
): TankReading[] {
  const into = offloadsByShift(history, offloads);
  const last: Record<string, number> = {};
  const out: TankReading[] = [];
  for (const key of shiftKeys(history)) {
    const sold = shiftFuelTotals(history![key]);
    for (const f of Object.keys(last))
      last[f] += (into.get(`${key}|${f}`) || 0) - (sold[f]?.litres || 0);
    for (const [fuel, litres] of Object.entries(dipsOf(history![key]))) {
      const f = fuelId(fuel);
      // The first dipstick has nothing to be compared with.
      const expected = f in last ? r2(last[f]) : 0;
      out.push({
        id: `shift_${key}_${f}`,
        fuelType: f,
        label: getFuelLabel(f),
        date: shiftEnd(key),
        measuredLevel: litres,
        expectedLevel: expected,
        ...classifyReading(litres, expected),
        source: `shift:${key}`,
      });
      last[f] = litres;
    }
  }
  return out.reverse();
}

/** Litres sold a day of each fuel, over the last `days` days with shifts. */
export function dailyUse(history: History, days = 14): Record<string, number> {
  const keys = shiftKeys(history);
  const dates = [...new Set(keys.map((k) => k.slice(0, 10)))].slice(-days);
  const out: Record<string, number> = {};
  for (const k of keys) {
    if (!dates.includes(k.slice(0, 10))) continue;
    for (const [f, t] of Object.entries(shiftFuelTotals(history![k])))
      out[f] = (out[f] || 0) + t.litres;
  }
  for (const f of Object.keys(out)) out[f] = r2(out[f] / dates.length);
  return out;
}
