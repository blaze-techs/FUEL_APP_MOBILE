/**
 * EPRA's price for a station's town, for the Price Scheduler's Auto mode.
 *
 * The town comes from what the owner chose, else the station's address, else
 * the device's location. A price is only returned while its cycle is running.
 */
import {
  EPRA_CYCLE,
  EPRA_TOWNS,
  cycleIsCurrent,
  epraTownFromText,
  findEpraTown,
  resolveEpraTown,
  type EpraMatch,
} from "@/react-app/config/epra-prices";
import { normalizeFuelType } from "@/react-app/config/pricing";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

/** Station-scoped cloud key holding the town the owner chose. */
export const PRICING_TOWN_KEY = "pricing_town";

export type RegulatedFuel = "petrol" | "diesel" | "kerosene";

export interface RegulatorPrices {
  town: string;
  prices: Record<RegulatedFuel, number>;
  validFrom: string;
  validTo: string;
}

export function stationTown(input: {
  chosen?: string | null;
  address?: Array<string | undefined>;
  lat?: number;
  lng?: number;
}): (EpraMatch & { from: "chosen" | "address" | "device" }) | null {
  const chosen = findEpraTown(input.chosen || "", EPRA_TOWNS);
  if (chosen) return { town: chosen.town, via: "town", from: "chosen" };
  for (const text of input.address ?? []) {
    const hit = epraTownFromText(text);
    if (hit) return { ...hit, from: "address" };
  }
  const near = resolveEpraTown({ lat: input.lat, lng: input.lng });
  return near ? { ...near, from: "device" } : null;
}

function apiBase(): string {
  const host = typeof window === "undefined" ? "" : window.location.hostname;
  return /(vercel\.app|pages\.dev|localhost)$/.test(host)
    ? ""
    : "https://fuel-app-mobile.vercel.app";
}

/** Today's EPRA prices for a town, or null when they are not known. */
export async function regulatorPrices(
  town: string,
  now: Date = new Date(),
): Promise<RegulatorPrices | null> {
  const stored = findEpraTown(town, EPRA_TOWNS);
  if (stored && cycleIsCurrent(EPRA_CYCLE, now))
    return {
      town: stored.town,
      prices: {
        petrol: stored.petrol,
        diesel: stored.diesel,
        kerosene: stored.kerosene,
      },
      validFrom: EPRA_CYCLE.from,
      validTo: EPRA_CYCLE.to,
    };
  try {
    const res = await fetch(
      `${apiBase()}/api/fuel-local?town=${encodeURIComponent(town)}`,
    );
    const d = await res.json();
    const p = d?.prices ?? {};
    const prices = {
      petrol: p.super_petrol,
      diesel: p.diesel,
      kerosene: p.kerosene,
    };
    if (
      !d?.success ||
      !Object.values(prices).every((v) => typeof v === "number" && v > 0) ||
      !cycleIsCurrent({ from: d.valid_from, to: d.valid_to }, now)
    )
      return null;
    return {
      town: d.pricing_town || town,
      prices,
      validFrom: d.valid_from,
      validTo: d.valid_to,
    };
  } catch {
    return null;
  }
}

export interface RegulatorRow {
  id: string;
  name: string;
  price: number;
  official: number;
  automatic: boolean;
}

/** Every active fuel that EPRA prices, with the station's own price. */
export function regulatorRows(
  list: CustomFuelType[],
  prices: RegulatorPrices["prices"],
): RegulatorRow[] {
  return list.flatMap((ft) => {
    const fuel = normalizeFuelType(ft.name);
    if (!ft.active || !fuel || !(fuel in prices)) return [];
    return [
      {
        id: ft.id,
        name: ft.name,
        price: ft.price,
        official: prices[fuel as RegulatedFuel],
        automatic: ft.source === "auto",
      },
    ];
  });
}

/**
 * The list at EPRA's prices. Without `ids`, only fuels already on automatic
 * are changed: a price somebody typed or scheduled stays as it is.
 */
export function withRegulatorPrices(
  list: CustomFuelType[],
  prices: RegulatorPrices["prices"],
  ids?: string[],
): CustomFuelType[] {
  const rows = new Map(
    regulatorRows(list, prices)
      .filter((r) => (ids ? ids.includes(r.id) : r.automatic))
      .filter((r) => r.price !== r.official || !r.automatic)
      .map((r) => [r.id, r.official]),
  );
  return rows.size
    ? list.map((ft) =>
        rows.has(ft.id)
          ? { ...ft, price: rows.get(ft.id)!, source: "auto" as const }
          : ft,
      )
    : list;
}
