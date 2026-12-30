/**
 * What the fuel a station SOLD cost it, so profit is revenue minus that cost.
 *
 * Deducting the deliveries that happened to land in a period made profit swing
 * wildly: a day with no tanker showed a 97% margin, the delivery day a huge
 * loss. Each litre sold is instead costed at the station's most recent
 * delivery price on the day it was sold.
 */
import { normalizeFuelType } from "@/react-app/config/pricing";
import { shiftFuelTotals } from "@/react-app/lib/shift-totals";

interface OffloadLike {
  fuelType?: string;
  quantity?: number;
  rate?: number;
  totalAmount?: number;
  date?: string;
}

interface FuelTypeLike {
  name?: string;
  code?: string;
  costPrice?: number;
}

export type UnitCost = (fuel: string, day: string) => number | null;

export interface FuelCost {
  cost: number;
  /** Litres sold with no known purchase price; profit is overstated by them. */
  uncostedLitres: number;
}

const key = (fuel?: string) => normalizeFuelType(fuel || "") || fuel || "";

/** Cost per litre of a fuel on a day, or null when the station has no price. */
export function buildUnitCost(
  offloads: OffloadLike[],
  fuelTypes: FuelTypeLike[],
): UnitCost {
  const deliveries = new Map<string, { day: string; cost: number }[]>();
  for (const o of offloads || []) {
    const quantity = Number(o.quantity) || 0;
    const total = Number(o.totalAmount) || 0;
    const cost = quantity > 0 && total > 0 ? total / quantity : Number(o.rate);
    if (!(cost > 0)) continue;
    const list = deliveries.get(key(o.fuelType)) || [];
    list.push({ day: (o.date || "").slice(0, 10), cost });
    deliveries.set(key(o.fuelType), list);
  }
  for (const list of deliveries.values())
    list.sort((a, b) => a.day.localeCompare(b.day));

  const configured = new Map<string, number>();
  for (const ft of fuelTypes || []) {
    const cost = Number(ft.costPrice);
    if (cost > 0) configured.set(key(ft.name || ft.code), cost);
  }

  return (fuel, day) => {
    const list = deliveries.get(key(fuel)) || [];
    let latest: number | null = null;
    for (const d of list) if (d.day <= day) latest = d.cost;
    // Before the first logged delivery: the cost price set in Fuel Types, else
    // the first delivery as the nearest known price.
    return latest ?? configured.get(key(fuel)) ?? list[0]?.cost ?? null;
  };
}

/** Cost of the fuel sold across a set of saved shifts. */
export function costOfFuelSold(shifts: any[], unitCost: UnitCost): FuelCost {
  let cost = 0;
  let uncostedLitres = 0;
  for (const shift of shifts) {
    const day = String(shift?.date || "").slice(0, 10);
    for (const [fuel, { litres }] of Object.entries(shiftFuelTotals(shift))) {
      const unit = unitCost(fuel, day);
      if (unit === null) uncostedLitres += litres;
      else cost += litres * unit;
    }
  }
  return { cost, uncostedLitres };
}

/**
 * Expenses that are not already in the cost of fuel sold. A tanker payment
 * logged as a "fuel_purchase" expense would otherwise be deducted twice.
 */
export function isOperatingExpense(
  expense: { category?: string },
  fuelCost: FuelCost,
): boolean {
  return !(fuelCost.cost > 0 && expense?.category === "fuel_purchase");
}
