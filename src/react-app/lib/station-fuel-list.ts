/**
 * One way to change a station's fuel list (`fuel_types_config`).
 *
 * Every change starts from the newest saved list, is saved, and is then handed
 * to all open screens. Writing back a copy held by one screen used to bring
 * back deleted fuels and old prices.
 */
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { withEpra } from "@/react-app/lib/epra-guard";
import { emitFuelListChange } from "@/react-app/lib/fuel-interlink-bus";
import { isSameFuelType } from "@/react-app/config/pricing";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

export const FUEL_LIST_KEY = "fuel_types_config";
export type PriceSource = "user" | "scheduled" | "auto";

/** Is this list entry the fuel called `raw` (by name, local name or code)? */
export function isFuelNamed(
  ft: Pick<CustomFuelType, "name"> & Partial<CustomFuelType>,
  raw: string,
): boolean {
  if (!raw?.trim()) return false;
  if (isSameFuelType(ft.name || "", raw)) return true;
  const key = raw.trim().toLowerCase();
  return [ft.code, ft.localName].some((v) => v?.trim().toLowerCase() === key);
}

/** The entry for a fuel; an active one before an inactive one. */
export function findInFuelList<T extends CustomFuelType>(
  list: T[],
  raw: string,
): T | undefined {
  const hits = list.filter((ft) => isFuelNamed(ft, raw));
  return hits.find((ft) => ft.active) ?? hits[0];
}

/** The list with a new price, or the same list when nothing changes. */
export function withPrice(
  list: CustomFuelType[],
  raw: string,
  price: number,
  source: PriceSource,
): CustomFuelType[] {
  if (!Number.isFinite(price) || price <= 0) return list;
  let changed = false;
  const next = list.map((ft) => {
    if (!isFuelNamed(ft, raw) || (ft.price === price && ft.source === source))
      return ft;
    changed = true;
    return { ...ft, price, source };
  });
  return changed ? next : list;
}

const queue = new Map<string, Promise<unknown>>();

/** Apply `change` to the newest saved list. Resolves to the saved list. */
export function changeFuelList(
  stationId: string,
  change: (list: CustomFuelType[]) => CustomFuelType[],
  from = "station-fuel-list",
  /** Changes that run by themselves have looked at EPRA's price already. */
  asks = true,
): Promise<CustomFuelType[]> {
  const run = async () => {
    const saved =
      (await cloudStorageService.getStationAuthoritative<CustomFuelType[]>(
        FUEL_LIST_KEY,
        stationId,
      )) ?? [];
    const list = Array.isArray(saved) ? saved : [];
    const wanted = change(list);
    const next = asks ? await withEpra(list, wanted, stationId) : wanted;
    if (!next) throw new Error("The price was not changed.");
    if (next !== list)
      await cloudStorageService.set(FUEL_LIST_KEY, next, stationId, {
        throwOnFailure: true,
      });
    // Nothing saved yet: leave the screens as they are.
    if (Array.isArray(saved) && saved.length)
      emitFuelListChange({ stationId, list: next, source: from });
    return next;
  };
  const turn = (queue.get(stationId) ?? Promise.resolve())
    .catch(() => {})
    .then(run);
  queue.set(stationId, turn);
  return turn;
}
