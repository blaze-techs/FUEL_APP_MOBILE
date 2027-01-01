/**
 * Revenue and litres of one saved shift (`salesHistory["2026-12-30_Day"]`).
 *
 * A shift stores petrol and diesel TWICE: in the legacy `pmsPumps`/`agoPumps`
 * and again under `fuelPumpsByType`. POS sales do the same with
 * `pmsAmount`/`agoAmount` and `byTypeAmount`, whose keys are display labels
 * ("Super Petrol"), not canonical ids. Adding both copies doubled revenue,
 * litres and profit on the Dashboard and in Reports. Every total goes through
 * here so each litre is counted once.
 */
import { normalizeFuelType } from "../config/pricing.js";

/** Sorts shifts in the order they happened. "Night" follows "Day". */
export const shiftOrder = (key: string): string =>
  key.replace(/_day$/i, "_0").replace(/_night$/i, "_1");

export interface FuelTotal {
  amount: number;
  litres: number;
}

type FuelTotals = Record<string, FuelTotal>;

interface PumpLike {
  salesKsh?: number | string;
  salesL?: number | string;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const canonical = (type: string): string => normalizeFuelType(type) || type;

function add(into: FuelTotals, type: string, amount: number, litres: number) {
  const row = (into[type] ??= { amount: 0, litres: 0 });
  row.amount += amount;
  row.litres += litres;
}

/** Pumps per fuel. The per-type map wins; legacy lists fill what it lacks. */
export function shiftPumpsByFuel(entry: any): Record<string, PumpLike[]> {
  const out: Record<string, PumpLike[]> = {};
  for (const [type, pumps] of Object.entries(entry?.fuelPumpsByType || {})) {
    if (!Array.isArray(pumps) || pumps.length === 0) continue;
    const key = canonical(type);
    out[key] = [...(out[key] || []), ...pumps];
  }
  if (!out.petrol && Array.isArray(entry?.pmsPumps) && entry.pmsPumps.length)
    out.petrol = entry.pmsPumps;
  if (!out.diesel && Array.isArray(entry?.agoPumps) && entry.agoPumps.length)
    out.diesel = entry.agoPumps;
  return out;
}

/** Metered pump sales per fuel. */
export function shiftPumpSales(entry: any): FuelTotals {
  const out: FuelTotals = {};
  for (const [type, pumps] of Object.entries(shiftPumpsByFuel(entry)))
    for (const p of pumps) add(out, type, num(p?.salesKsh), num(p?.salesL));
  return out;
}

/** Point of Sale fuel sales per fuel. */
export function shiftPosSales(entry: any): FuelTotals {
  const pos = entry?.posSales;
  const out: FuelTotals = {};
  if (!pos) return out;
  const amounts = pos.byTypeAmount || {};
  const litres = pos.byTypeLitres || {};
  const types = new Set([...Object.keys(amounts), ...Object.keys(litres)]);
  for (const type of types)
    add(out, canonical(type), num(amounts[type]), num(litres[type]));
  // Records from before the per-type maps only have the petrol/diesel pair.
  if (!out.petrol && (num(pos.pmsAmount) || num(pos.pmsLitres)))
    add(out, "petrol", num(pos.pmsAmount), num(pos.pmsLitres));
  if (!out.diesel && (num(pos.agoAmount) || num(pos.agoLitres)))
    add(out, "diesel", num(pos.agoAmount), num(pos.agoLitres));
  return out;
}

export function sumTotals(totals: FuelTotals): FuelTotal {
  return Object.values(totals).reduce(
    (s, t) => ({ amount: s.amount + t.amount, litres: s.litres + t.litres }),
    { amount: 0, litres: 0 },
  );
}

/**
 * Fuel sold per fuel type. POS fuel is dispensed through the same metered
 * pumps, so the two are readings of the SAME litres and must not be added. The
 * larger wins: normally the meters, or POS until the shift's meters are saved.
 */
export function shiftFuelTotals(
  entry: any,
): Record<string, FuelTotal & { source: "pump" | "pos" }> {
  const pump = shiftPumpSales(entry);
  const pos = shiftPosSales(entry);
  const out: Record<string, FuelTotal & { source: "pump" | "pos" }> = {};
  for (const type of new Set([...Object.keys(pump), ...Object.keys(pos)])) {
    const metered = pump[type];
    const till = pos[type];
    const usePos =
      !metered ||
      (!!till &&
        (till.litres > metered.litres ||
          (till.litres === metered.litres && till.amount > metered.amount)));
    out[type] = usePos
      ? { ...till, source: "pos" }
      : { ...metered, source: "pump" };
  }
  return out;
}

/** Fuel sold in one shift; `pos` is the part of it rung up at the POS. */
export function shiftTotals(entry: any): FuelTotal & {
  pump: FuelTotal;
  pos: FuelTotal;
} {
  return {
    ...sumTotals(shiftFuelTotals(entry)),
    pump: sumTotals(shiftPumpSales(entry)),
    pos: sumTotals(shiftPosSales(entry)),
  };
}
