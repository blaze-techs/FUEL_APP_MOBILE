/**
 * useStationFuelTypes — authoritative station-scoped read API for the
 * station's configured fuel types and current operational prices.
 *
 * IMPORTANT: this module never substitutes regulator, regional, world-average,
 * device-locale, legacy-owner, or hard-coded prices for station data.
 * Missing station data is represented as missing data. This prevents a
 * plausible-looking number from being mistaken for an actual pump price.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import {
  normalizeFuelType,
  getFuelLabel,
  isPlausibleStationPrice,
  type CanonicalFuelType,
} from "@/react-app/config/pricing";
import {
  onFuelListChange,
  onFuelPriceChange,
  onFuelTypeChange,
} from "@/react-app/lib/fuel-interlink-bus";
import { useCurrentStationId } from "@/react-app/context/StationContext";
import { resolveMarketCountry } from "@/react-app/lib/station-market";
import { findInFuelList, isFuelNamed } from "@/react-app/lib/station-fuel-list";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

const CLOUD_KEY = "fuel_types_config";

/**
 * Reject a configured price that cannot be right for the station's country.
 *
 * A station switched away from Kenya can still hold an EPRA figure (diesel
 * 217.86) in its config. Rendering that as "$217.86/L" is worse than showing
 * nothing, so an implausible value is reported as unknown rather than
 * substituted. The country lookup is memoised per station id (not globally) so
 * switching stations re-resolves it, and because `getPriceFor` runs during
 * render for every fuel row.
 */
const countryCodeCache = new Map<string, string>();
function stationCountryForValidation(stationId?: string): string {
  const cacheKey = stationId || "__detected__";
  const cached = countryCodeCache.get(cacheKey);
  if (cached !== undefined) return cached;
  // MUST resolve from the station's own record. Calling
  // `getDetectedCountryCode()` here ignored the station entirely and could
  // resolve to the BROWSER's country, so a Kenya-based user managing a US
  // station validated US prices against Kenya — the guard passed and a Kenya
  // diesel figure (217.86) rendered and persisted as "$217.86/L".
  const resolved = resolveMarketCountry(stationId);
  // Never cache an unresolved country: an early render (before the station
  // record is readable) would otherwise pin the guard permanently off, which
  // is the "it comes back after a while" half of this bug.
  if (resolved) countryCodeCache.set(cacheKey, resolved);
  return resolved;
}

function isUsableStationPrice(
  raw: string,
  price: number,
  stationId?: string,
): boolean {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    return false;
  }
  const country = stationCountryForValidation(stationId);
  if (!country) return true;
  return isPlausibleStationPrice(price, country, raw);
}

export interface StationFuelTypesApi {
  /** The station's configured fuel types from the authoritative cloud row. */
  fuelTypes: CustomFuelType[];
  /** Only active station-configured fuel types. */
  activeFuelTypes: CustomFuelType[];
  /** True until the current station's authoritative row has been resolved. */
  loading: boolean;
  /** Force a fresh authoritative station-scoped fetch. */
  refresh: () => Promise<void>;
  /**
   * Resolve the operational per-litre price for a raw fuel name.
   * Returns null when the station has no valid configured price.
   */
  getPriceFor: (raw: string) => number | null;
  /** Find the station's configured fuel-type entry for a raw name. */
  findFuelType: (raw: string) => CustomFuelType | undefined;
  /** Resolve the canonical key for a raw name. */
  canonicalOf: (raw: string) => CanonicalFuelType | null;
  /** Uniform display label for a raw name. */
  labelOf: (raw: string) => string;
}

/**
 * The second parameter is retained only for source compatibility with older
 * callers. It is deliberately ignored: operational station prices MUST NOT
 * fall back to static/regulator/market data.
 */
export function useStationFuelTypes(
  station?: string,
  _legacyFallbackToStatic = false,
): StationFuelTypesApi {
  // Many screens call this without naming a station. They mean the open one,
  // but got an empty fuel list.
  const open = useCurrentStationId();
  const stationId = station ?? open;
  const [fuelTypes, setFuelTypes] = useState<CustomFuelType[]>([]);
  const [loading, setLoading] = useState(true);
  const fuelTypesRef = useRef<CustomFuelType[]>([]);
  fuelTypesRef.current = fuelTypes;

  const load = useCallback(async () => {
    setLoading(true);

    // No station = no station data. Never use an owner/global row as a
    // substitute because that can leak another station's prices.
    if (!stationId) {
      setFuelTypes([]);
      setLoading(false);
      return;
    }

    try {
      const data = await cloudStorageService.getStationAuthoritative<
        CustomFuelType[]
      >(CLOUD_KEY, stationId);

      // A missing row is a real "not configured/unknown" state, not an
      // invitation to substitute a global/default price.
      setFuelTypes(data && Array.isArray(data) ? data : []);
    } catch (error) {
      // On read failure, expose an empty authoritative result rather than
      // leaving stale prices on screen or silently switching to another source.
      console.warn(
        "[useStationFuelTypes] authoritative station read failed:",
        error,
      );
      setFuelTypes([]);
    } finally {
      setLoading(false);
    }
  }, [stationId]);

  useEffect(() => {
    // Clear the previous station immediately so prices cannot cross a logout
    // or station switch while the new authoritative row is loading.
    setFuelTypes([]);
    setLoading(true);
    void load();

    if (!stationId) {
      return;
    }

    const unsub = cloudStorageService.subscribe<CustomFuelType[]>(
      CLOUD_KEY,
      stationId,
      (val) => {
        // Null means the authoritative row was deleted/removed.
        setFuelTypes(val && Array.isArray(val) ? val : []);
      },
    );

    const unsubBus = onFuelPriceChange((p) => {
      const list = fuelTypesRef.current;
      if (!list.length) return;
      if (
        typeof p.price !== "number" ||
        !Number.isFinite(p.price) ||
        !isUsableStationPrice(p.fuelType, p.price, stationId)
      ) {
        return;
      }
      if (findInFuelList(list, p.fuelType)?.price === p.price) return;
      setFuelTypes(
        list.map((ft) =>
          isFuelNamed(ft, p.fuelType) ? { ...ft, price: p.price } : ft,
        ),
      );
    });

    // The whole list after a change on another screen: fuels added, renamed,
    // switched off or deleted as well as prices.
    const unsubList = onFuelListChange((p) => {
      if (p.stationId === stationId) setFuelTypes(p.list);
    });

    const unsubTypeBus = onFuelTypeChange(() => {
      void load();
    });

    return () => {
      unsub?.();
      unsubBus();
      unsubList();
      unsubTypeBus();
    };
  }, [stationId, load]);

  const findFuelType = useCallback(
    (raw: string): CustomFuelType | undefined => findInFuelList(fuelTypes, raw),
    [fuelTypes],
  );

  const getPriceFor = useCallback(
    (raw: string): number | null => {
      if (!raw || !raw.trim()) return null;

      const entry = findFuelType(raw);
      if (
        entry &&
        typeof entry.price === "number" &&
        Number.isFinite(entry.price) &&
        entry.price > 0 &&
        isUsableStationPrice(raw, entry.price, stationId)
      ) {
        return entry.price;
      }

      // No configured station price is an unknown value. Do not manufacture
      // one from EPRA, world averages, location, currency, or a legacy cache.
      // A price that is implausible for the station's country is treated the
      // same way: unknown, never silently replaced.
      return null;
    },
    [findFuelType, stationId],
  );

  const canonicalOf = useCallback((raw: string) => normalizeFuelType(raw), []);
  const labelOf = useCallback((raw: string) => getFuelLabel(raw), []);
  // The catalog is authoritative, but legacy data can contain aliases such
  // as "Diesel" and "AGO" as separate rows. They are the same canonical fuel
  // and must render as ONE operational fuel everywhere. Preserve the first
  // station-configured row and suppress duplicate canonical aliases.
  const activeFuelTypes = useMemo(() => {
    const seen = new Set<CanonicalFuelType>();
    const result: CustomFuelType[] = [];
    for (const ft of fuelTypes) {
      if (!ft.active) continue;
      const canonical = normalizeFuelType(ft.name);
      if (!canonical) {
        result.push(ft);
        continue;
      }
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      result.push(ft);
    }
    return result;
  }, [fuelTypes]);

  // The same object until something changes: many screens work out their
  // figures again whenever this one is new.
  return useMemo(
    () => ({
      fuelTypes,
      activeFuelTypes,
      loading,
      refresh: load,
      getPriceFor,
      findFuelType,
      canonicalOf,
      labelOf,
    }),
    [
      fuelTypes,
      activeFuelTypes,
      loading,
      load,
      getPriceFor,
      findFuelType,
      canonicalOf,
      labelOf,
    ],
  );
}
