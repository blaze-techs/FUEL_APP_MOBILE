import { isFuelNamed } from "@/react-app/lib/station-fuel-list";
import { normalizeFuelType } from "@/react-app/config/pricing";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";
import type { PriceEntry } from "@/react-app/components/PriceBoard";

const sourceOf = (ft: CustomFuelType): PriceEntry["source"] =>
  ft.source === "scheduled" || ft.source === "auto" ? ft.source : "user";

/**
 * The Price Board follows the station's fuel list: same fuels, same prices.
 * Only what is hidden from customers belongs to the board itself. Returns the
 * same array when nothing differs.
 */
export function boardFromFuelList(
  entries: PriceEntry[],
  fuels: CustomFuelType[],
  currency: string,
  now: Date = new Date(),
): PriceEntry[] {
  if (!fuels.length) return entries;
  const stamp = now.toISOString();
  const today = stamp.slice(0, 10);
  let changed = false;
  const next: PriceEntry[] = [];
  for (const entry of entries) {
    const ft =
      fuels.find((f) => f.active && isFuelNamed(f, entry.fuelType)) ??
      fuels.find((f) => isFuelNamed(f, entry.fuelType));
    if (!ft) {
      // Deleted in Fuel Types.
      changed = true;
      continue;
    }
    let row = entry;
    // Gas cylinders (3kg, 6kg, 13kg) have a price each.
    const ownPrice =
      normalizeFuelType(entry.fuelType) === "lpg" &&
      entries.some((e) => e !== entry && isFuelNamed(ft, e.fuelType));
    if (ft.price > 0 && entry.price !== ft.price && !ownPrice)
      row = {
        ...row,
        price: ft.price,
        previousPrice: entry.price > 0 ? entry.price : ft.price,
        source: sourceOf(ft),
        effectiveDate: today,
        updatedAt: stamp,
        updatedBy: "Fuel Type Manager",
      };
    const shown = ft.active && !entry.hidden;
    if (row.isActive !== shown) row = { ...row, isActive: shown };
    if (row !== entry) changed = true;
    next.push(row);
  }
  for (const ft of fuels) {
    if (!ft.name || next.some((e) => isFuelNamed(ft, e.fuelType))) continue;
    changed = true;
    next.push({
      id: `pb_${ft.id}`,
      fuelType: ft.name,
      grade: ft.code || "Regular",
      price: ft.price || 0,
      previousPrice: ft.price || 0,
      currency,
      displayOrder: next.length + 1,
      isActive: ft.active,
      effectiveDate: today,
      updatedBy: "Fuel Type Manager",
      updatedAt: stamp,
      source: sourceOf(ft),
    });
  }
  return changed ? next : entries;
}
