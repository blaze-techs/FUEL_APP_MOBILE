/**
 * Pricing Mode — the station's explicit source-of-truth for how operational
 * fuel prices are populated.
 *
 * Mode is persisted ONLY in the station-scoped cloud row. A station with no
 * saved mode follows EPRA in Kenya and is "manual" elsewhere. A cloud read failure
 * is an error, not permission to substitute stale/global mode state.
 */

import { resolveMarketCountry } from "@/react-app/lib/station-market";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";

export type PricingMode = "manual" | "auto";

export const PRICING_MODE_KEY = "pricing_mode";
export const PRICING_MODE_LOCAL_KEY = "fuelpro_pricing_mode";

export interface PricingModeMeta {
  id: PricingMode;
  label: string;
  description: string;
}

export const PRICING_MODES: PricingModeMeta[] = [
  {
    id: "manual",
    label: "Manual",
    description:
      "Prices only change when you change them, or at a time you scheduled.",
  },
  {
    id: "auto",
    label: "Auto (regulator)",
    description:
      "Petrol, diesel and kerosene follow EPRA's price for your town and change when EPRA changes them. A price you type yourself stays yours.",
  },
];

/**
 * For a station where nobody chose. In Kenya the price is EPRA's, so it
 * follows EPRA; elsewhere there is nothing to follow.
 */
export function defaultPricingMode(country?: string): PricingMode {
  return country === "KE" ? "auto" : "manual";
}

/**
 * Synchronous first-render read.
 * This is only a product default. Current state is loaded from the
 * station-scoped cloud row asynchronously.
 */
export function getPricingModeSync(stationId?: string): PricingMode {
  // Deliberately do not return cached/local mode as authoritative state.
  // Callers must refresh from the station-scoped cloud row before treating
  // the mode as current.
  return defaultPricingMode(stationId && resolveMarketCountry(stationId));
}

/**
 * Authoritative station-scoped read.
 * - Missing or invalid row => the default of the station's country.
 * - Network/database failure => throws. Never substitutes stale/global state.
 */
export async function getPricingMode(stationId?: string): Promise<PricingMode> {
  if (!stationId) return defaultPricingMode();

  const data = await cloudStorageService.getStationAuthoritative<PricingMode>(
    PRICING_MODE_KEY,
    stationId,
  );

  if (data === "manual" || data === "auto") return data;
  return defaultPricingMode(resolveMarketCountry(stationId));
}

/**
 * Persist the station's mode. Cloud is authoritative; the local station-scoped
 * cache is updated only after the cloud write succeeds.
 */
export async function setPricingMode(
  mode: PricingMode,
  stationId?: string,
): Promise<void> {
  if (!stationId) {
    throw new Error("Cannot persist pricing mode without a station");
  }

  await cloudStorageService.setStationAuthoritative(
    PRICING_MODE_KEY,
    mode,
    stationId,
  );
}

export function pricingModeLabel(mode: PricingMode): string {
  return PRICING_MODES.find((m) => m.id === mode)?.label ?? mode;
}

export function pricingModeDescription(mode: PricingMode): string {
  return (
    PRICING_MODES.find((m) => m.id === mode)?.description ??
    "Prices are managed by the station."
  );
}

/**
 * Whether regulator/EPRA auto-sync may write a price entry.
 *
 * Only entries explicitly marked as auto-sourced are eligible, and only when
 * the station's pricing mode is "auto". An UNMARKED entry predates the source
 * field, so there is no evidence the owner did not set it by hand — it is
 * protected rather than clobbered, exactly like "user"/"scheduled".
 */
export function canAutoSyncPrice(
  source: string | undefined,
  mode: PricingMode,
): boolean {
  if (mode !== "auto") return false;
  return source === "auto";
}
