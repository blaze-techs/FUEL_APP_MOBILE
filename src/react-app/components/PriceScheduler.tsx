import { ensurePriceChangeAAL2 } from "@/react-app/lib/price-security";
import { isValidFutureSchedule } from "@/react-app/lib/price-schedule";
/**
 * PriceScheduler.tsx — scheduled price changes + margin guard
 * (Shell / Livetrac price-calendar concept). Lives as a sub-tab inside
 * Fuel Type Manager's Fuel context.
 *   - Queue a future price per fuel. components/PriceAutomation applies it on
 *     any device where FuelPro is open, or as soon as it is next opened.
 *   - Auto mode uses EPRA's price for the station's own town.
 *   - Margin guard shows price − cost margins and flags thin margins.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  Plus,
  Trash2,
  AlarmClock,
  TriangleAlert,
  CheckCircle2,
  Download,
  CircleOff,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { useFuel } from "@/react-app/context/FuelContext";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { normalizeFuelType } from "@/react-app/config/pricing";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import {
  CLOUD_KEYS,
  type PriceSchedule,
  marginInfo,
  LOW_MARGIN_PCT,
  downloadCsv,
} from "@/react-app/lib/forecourt-features";
import { useStationRegulator } from "@/react-app/hooks/useStationRegulator";
import { EPRA_TOWNS } from "@/react-app/config/epra-prices";
import { recordPriceChange } from "@/react-app/lib/price-history";
import {
  regulatorRows,
  withRegulatorPrices,
  type RegulatorRow,
} from "@/react-app/lib/regulator-price";
import { changeFuelList, withPrice } from "@/react-app/lib/station-fuel-list";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import {
  getPricingMode,
  getPricingModeSync,
  setPricingMode,
  PRICING_MODES,
  type PricingMode,
} from "@/react-app/lib/pricing-mode";

const EPRA_TOWN_NAMES = EPRA_TOWNS.map((t) => t.town).sort((a, b) =>
  a.localeCompare(b),
);

/** Tomorrow 06:00, in the form a date-and-time field needs. */
function tomorrowMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T06:00`;
}

/** A saved time in this device's own time, not in UTC. */
const localTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

const STATUS_TEXT: Record<PriceSchedule["status"], string> = {
  pending: "waiting",
  applied: "applied",
  cancelled: "cancelled",
  unverified: "old record",
  missed: "not applied",
};

export default function PriceScheduler() {
  const { state, syncPriceToFuelTypes } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const fuelTypeApi = useStationFuelTypes(stationId, false);
  const currencySymbol = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );

  const {
    data: schedules,
    setLocalData: setLocalSchedules,
    reload: reloadSchedules,
    loading: schedulesLoading,
  } = useCloudKV<PriceSchedule[]>(CLOUD_KEYS.priceSchedules, stationId, []);

  const normalizedSchedulesRef = useRef(false);

  useEffect(() => {
    normalizedSchedulesRef.current = false;
  }, [stationId]);
  const [pricingMode, _setPricingMode] = useState<PricingMode>(() =>
    getPricingModeSync(stationId),
  );
  const pricingModeRequestRef = useRef(0);

  // Load the authoritative pricing mode from cloud on station change. A
  // request token prevents a slow cloud read from overwriting a newer user
  // selection made while that read was in flight.
  useEffect(() => {
    const request = ++pricingModeRequestRef.current;
    let cancelled = false;
    _setPricingMode(getPricingModeSync(stationId));

    const applyAuthoritativeMode = (mode: PricingMode) => {
      if (!cancelled && request === pricingModeRequestRef.current)
        _setPricingMode(mode);
    };

    getPricingMode(stationId).then(applyAuthoritativeMode);

    // A remote device may intentionally change the station mode. Realtime is
    // the fast path; the periodic read below is the recovery path when a
    // WebSocket event is missed or Realtime has been disabled.
    const unsubscribe = cloudStorageService.subscribe<PricingMode>(
      "pricing_mode",
      stationId,
      (mode) => {
        if (mode === "manual" || mode === "auto") applyAuthoritativeMode(mode);
      },
    );
    const refreshId = window.setInterval(() => {
      getPricingMode(stationId).then(applyAuthoritativeMode);
    }, 10_000);

    return () => {
      cancelled = true;
      unsubscribe();
      window.clearInterval(refreshId);
    };
  }, [stationId]);

  const regulator = useStationRegulator();
  const { official } = regulator;
  const rows = official
    ? regulatorRows(fuelTypeApi.fuelTypes, official.prices)
    : [];
  const money = (n: number) => `${currencySymbol} ${n.toFixed(2)}`;

  /** Put fuels on EPRA's price, from now on, and keep the town they follow. */
  const followRegulator = async (ids: string[]) => {
    if (!stationId || !official) return;
    const changed = rows.filter(
      (row) => ids.includes(row.id) && row.price !== row.official,
    );
    await changeFuelList(stationId, (list) =>
      withRegulatorPrices(list, official.prices, ids),
    );
    if (regulator.chosen !== official.town) regulator.chooseTown(official.town);
    for (const row of changed)
      void recordPriceChange({
        fuelType: row.name,
        oldPrice: row.price,
        newPrice: row.official,
        changedBy: `EPRA, ${official.town}`,
        stationId,
      });
  };

  const changePricingMode = async (mode: PricingMode) => {
    if (mode === pricingMode || !stationId) return;
    if (mode === "auto") {
      if (!regulator.isKenya) {
        window.alert(
          "Automatic prices use Kenya's official EPRA prices. Your station is in another country, so please keep setting your own prices.",
        );
        return;
      }
      if (!official) {
        window.alert(
          regulator.match
            ? `EPRA's current prices for ${regulator.match.town} could not be loaded. Nothing was changed. Please try again later.`
            : "Choose your town in the EPRA list below first. Prices are different in every town.",
        );
        return;
      }
      const lines = rows.map((row) =>
        row.price === row.official
          ? `${row.name}: stays ${money(row.price)}`
          : `${row.name}: ${money(row.price)} becomes ${money(row.official)}`,
      );
      if (
        !window.confirm(
          `Use EPRA's prices for ${official.town}?\n\n${lines.join("\n") || "None of your fuels has an EPRA price."}\n\nThey will also change by themselves when EPRA announces new prices.`,
        )
      )
        return;
    } else if (
      !window.confirm(
        "Switch to Manual?\n\nYour prices stay as they are now and will no longer follow EPRA.",
      )
    )
      return;

    const previous = pricingMode;
    const request = ++pricingModeRequestRef.current;
    _setPricingMode(mode);
    try {
      await setPricingMode(mode, stationId);
      if (mode === "auto") await followRegulator(rows.map((row) => row.id));
    } catch (error) {
      if (request === pricingModeRequestRef.current) _setPricingMode(previous);
      if (mode === "auto")
        await setPricingMode(previous, stationId).catch(() => {});
      window.alert(
        `This could not be saved, so the previous mode is still on.\n\n${error instanceof Error ? error.message : ""}`,
      );
    }
  };

  const takeOfficialPrice = async (row: RegulatorRow) => {
    if (
      !official ||
      !window.confirm(
        `Change ${row.name} from ${money(row.price)} to EPRA's price for ${official.town}, ${money(row.official)}?`,
      )
    )
      return;
    try {
      if (pricingMode === "auto") await followRegulator([row.id]);
      else
        syncPriceToFuelTypes(
          row.name,
          row.official,
          `EPRA, ${official.town}`,
          "user",
        );
    } catch (error) {
      window.alert(
        `The price was not changed.\n\n${error instanceof Error ? error.message : ""}`,
      );
    }
  };

  // Show what another device queued, applied or cancelled.
  useEffect(() => {
    const id = window.setInterval(() => {
      void reloadSchedules();
    }, 10_000);
    return () => window.clearInterval(id);
  }, [reloadSchedules]);

  // Legacy rows without action timestamps cannot prove that an action really
  // happened. Preserve them, but remove them from the verified counters.
  useEffect(() => {
    if (schedulesLoading || normalizedSchedulesRef.current || !stationId)
      return;
    normalizedSchedulesRef.current = true;
    const normalized = schedules.map((s) => {
      if (s.status === "applied" && !s.appliedAt)
        return { ...s, status: "unverified" as const };
      if (s.status === "cancelled" && !s.cancelledAt)
        return { ...s, status: "unverified" as const };
      return s;
    });
    if (JSON.stringify(normalized) !== JSON.stringify(schedules)) {
      void cloudStorageService
        .set(CLOUD_KEYS.priceSchedules, normalized, stationId, {
          throwOnFailure: true,
        })
        .then(() => setLocalSchedules(normalized))
        .catch((error) =>
          console.error(
            "[PriceScheduler] failed to normalize legacy history",
            error,
          ),
        );
    }
  }, [schedules, schedulesLoading, stationId, setLocalSchedules]);

  const [fuel, setFuel] = useState("");
  const [price, setPrice] = useState("");
  // Default to tomorrow 06:00 so Queue always has a valid datetime-local value.
  const [date, setDate] = useState(tomorrowMorning);

  const fuelOptions = useMemo(() => {
    const fts = fuelTypeApi.fuelTypes ?? [];
    const opts = fts
      .filter((f) => f.active !== false)
      .map((f) => fuelTypeApi.labelOf(f.name ?? ""))
      .filter(Boolean);
    const uniq = [...new Set(opts)];
    return uniq;
  }, [fuelTypeApi]);

  // Default the fuel select only from the station's real configured fuels.
  // Never manufacture Petrol/Diesel options when cloud data is missing.
  useEffect(() => {
    if (fuelOptions.length > 0 && !fuelOptions.includes(fuel))
      setFuel(fuelOptions[0]);
    if (fuelOptions.length === 0) setFuel("");
  }, [fuelOptions, fuel]);

  /** Persist a schedule mutation against the latest cloud revision.
   * This closes the race between the 10-second refresh/realtime updates and a
   * user pressing Queue/Cancel/Remove. The mutation is retried against a
   * freshly-read revision, and the final cloud value is read back before the
   * UI reports success. */
  const persistScheduleMutation = async (
    mutate: (current: PriceSchedule[]) => PriceSchedule[],
  ): Promise<PriceSchedule[]> => {
    let current = Array.isArray(schedules) ? schedules : [];
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const fresh = await cloudStorageService.get<PriceSchedule[]>(
          CLOUD_KEYS.priceSchedules,
          stationId,
        );
        if (Array.isArray(fresh)) current = fresh;

        const next = mutate(current);
        await cloudStorageService.set(
          CLOUD_KEYS.priceSchedules,
          next,
          stationId,
          { throwOnFailure: true },
        );

        const verified = await cloudStorageService.get<PriceSchedule[]>(
          CLOUD_KEYS.priceSchedules,
          stationId,
        );
        if (!Array.isArray(verified)) {
          throw new Error(
            "Cloud save was accepted but could not be verified by a follow-up read.",
          );
        }
        setLocalSchedules(verified);
        return verified;
      } catch (error) {
        lastError = error;
        if (attempt < 2)
          await new Promise((resolve) =>
            window.setTimeout(resolve, 150 * (attempt + 1)),
          );
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("The cloud schedule record could not be saved.");
  };

  const addSchedule = async () => {
    try {
      if (!(await ensurePriceChangeAAL2())) return;
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "Confirmation required",
      );
      return;
    }
    const p = Number(String(price).replace(/[\s,]/g, "").trim());
    if (!stationId) {
      window.alert("Select a station before scheduling a price change.");
      return;
    }
    if (fuelTypeApi.loading) {
      window.alert(
        "Fuel configuration is still loading. Please wait and try again.",
      );
      return;
    }
    const configuredFuel = fuelTypeApi.findFuelType(fuel);
    if (!configuredFuel) {
      window.alert("That fuel is not configured for the selected station.");
      return;
    }
    if (!fuel || !Number.isFinite(p) || !(p > 0) || !date) {
      window.alert(
        "Select a fuel, enter a price greater than zero, and choose an effective date.",
      );
      return;
    }
    const effectiveOn = new Date(date).toISOString();
    if (!isValidFutureSchedule(effectiveOn)) {
      window.alert("The scheduled time must be in the future.");
      return;
    }
    if (
      schedules.some(
        (s) =>
          s.status === "pending" &&
          normalizeFuelType(s.fuelType || s.label) ===
            normalizeFuelType(fuel) &&
          s.effectiveOn === effectiveOn,
      )
    ) {
      window.alert("An identical pending schedule already exists.");
      return;
    }
    const entry: PriceSchedule = {
      id: `ps_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fuelType: fuel,
      label: fuel,
      price: p,
      effectiveOn,
      status: "pending",
      createdAt: new Date().toISOString(),
      verificationConfirmedAt: new Date().toISOString(),
    };
    try {
      const saved = await persistScheduleMutation((current) => {
        if (
          current.some(
            (s) =>
              s.status === "pending" &&
              normalizeFuelType(s.fuelType || s.label) ===
                normalizeFuelType(fuel) &&
              s.effectiveOn === effectiveOn,
          )
        ) {
          throw new Error("An identical pending schedule already exists.");
        }
        return [...current, entry];
      });
      // Confirm the exact record exists in the authoritative cloud response.
      if (!saved.some((s) => s.id === entry.id)) {
        throw new Error(
          "The cloud response did not contain the queued schedule.",
        );
      }
      setPrice("");
      setDate(tomorrowMorning());
    } catch (error) {
      console.error("[PriceScheduler] failed to persist schedule", error);
      const message =
        error instanceof Error ? error.message : "Unknown cloud storage error.";
      window.alert(
        `The price schedule could not be saved. Nothing was queued.\n\n${message}`,
      );
    }
  };

  const cancel = async (id: string) => {
    try {
      await persistScheduleMutation((current) =>
        current.map((s) =>
          s.id === id
            ? {
                ...s,
                status: "cancelled" as const,
                cancelledAt: new Date().toISOString(),
              }
            : s,
        ),
      );
    } catch (error) {
      console.error("[PriceScheduler] failed to cancel schedule", error);
      const message =
        error instanceof Error ? error.message : "Unknown cloud storage error.";
      window.alert(`The schedule could not be cancelled.\n\n${message}`);
    }
  };
  const remove = async (id: string) => {
    try {
      await persistScheduleMutation((current) =>
        current.filter((s) => s.id !== id),
      );
    } catch (error) {
      console.error("[PriceScheduler] failed to remove schedule", error);
      const message =
        error instanceof Error ? error.message : "Unknown cloud storage error.";
      window.alert(`The schedule could not be removed.\n\n${message}`);
    }
  };

  /** A change that came due while nobody had FuelPro open. */
  const applyNow = async (s: PriceSchedule) => {
    if (
      !stationId ||
      !window.confirm(`Change ${s.label} to ${money(s.price)} now?`)
    )
      return;
    try {
      const fuelEntry = fuelTypeApi.findFuelType(s.fuelType || s.label);
      if (!fuelEntry) throw new Error("This fuel is no longer in your list.");
      await changeFuelList(stationId, (list) =>
        withPrice(list, s.fuelType || s.label, s.price, "user"),
      );
      void recordPriceChange({
        fuelType: fuelEntry.name,
        oldPrice: fuelEntry.price,
        newPrice: s.price,
        changedBy: "Price Scheduler",
        stationId,
      });
      await persistScheduleMutation((current) =>
        current.map((row) =>
          row.id === s.id
            ? {
                ...row,
                status: "applied" as const,
                appliedAt: new Date().toISOString(),
              }
            : row,
        ),
      );
    } catch (error) {
      window.alert(
        `The price was not changed.\n\n${error instanceof Error ? error.message : ""}`,
      );
    }
  };

  const pending = schedules.filter((s) => s.status === "pending");
  const history = schedules.filter((s) => s.status !== "pending");
  const appliedCount = schedules.filter(
    (s) => s.status === "applied" && !!s.appliedAt,
  ).length;
  const cancelledCount = schedules.filter(
    (s) => s.status === "cancelled" && !!s.cancelledAt,
  ).length;
  const missedCount = schedules.filter((s) => s.status === "missed").length;
  const unverifiedCount = schedules.filter(
    (s) => s.status === "unverified",
  ).length;

  const exportRows = () =>
    downloadCsv("price-schedules.csv", [
      ["fuel", "price", "effective on", "status"],
      ...schedules.map((s) => [
        s.label,
        s.price.toFixed(3),
        localTime(s.effectiveOn),
        STATUS_TEXT[s.status],
      ]),
    ]);

  const marginRows = useMemo(
    () =>
      fuelTypeApi.activeFuelTypes.map((f) => {
        const hasPrice = typeof f.price === "number" && f.price > 0;
        const hasCost = typeof f.costPrice === "number" && f.costPrice > 0;
        const m = marginInfo(
          hasPrice ? f.price! : 0,
          hasCost ? f.costPrice! : 0,
        );
        return {
          raw: fuelTypeApi.labelOf(f.name ?? ""),
          price: hasPrice ? f.price! : 0,
          cost: hasCost ? f.costPrice! : 0,
          hasPrice,
          hasCost,
          ...m,
        };
      }),
    [fuelTypeApi],
  );

  const townNote = !regulator.match
    ? "EPRA sets a different price for every town."
    : regulator.match.from === "chosen"
      ? "You chose this town."
      : regulator.match.from === "address"
        ? regulator.match.via === "county"
          ? "Main town of the county in your station address. Change it if a closer town is listed."
          : "From your station address."
        : `From this device's location${regulator.match.km ? `, about ${regulator.match.km} km away` : ""}. Please check it.`;

  const thin = marginRows.filter(
    (r) => r.hasPrice && r.hasCost && r.marginPct < LOW_MARGIN_PCT,
  );

  return (
    <div className="space-y-4">
      {/* --- pricing mode (the station's price-stability standard) --- */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-amber-500" /> Pricing Mode
          </h3>
          <span className="text-xs text-gray-500">
            How prices are populated across the site
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PRICING_MODES.map((m) => {
            const active = pricingMode === m.id;
            return (
              <button
                key={m.id}
                onClick={() => changePricingMode(m.id)}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  active
                    ? "border-amber-500 bg-amber-50 dark:bg-amber-500/10"
                    : "border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600"
                }`}
              >
                <p
                  className={`text-sm font-medium ${
                    active
                      ? "text-amber-700 dark:text-amber-300"
                      : "text-gray-800 dark:text-gray-200"
                  }`}
                >
                  {m.label}
                </p>
                <p className="text-xs text-gray-500 mt-1">{m.description}</p>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-gray-500 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-green-600" />
          Scheduled changes are applied in both modes.
        </p>

        {regulator.isKenya && (
          <div className="mt-4 border-t border-gray-200 dark:border-gray-700 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="epra-town"
                className="text-sm font-medium text-gray-800 dark:text-gray-200"
              >
                EPRA price for
              </label>
              <select
                id="epra-town"
                value={regulator.match?.town ?? ""}
                onChange={(e) => {
                  if (
                    pricingMode === "manual" ||
                    window.confirm(
                      `Use ${e.target.value}'s EPRA prices? Your automatic prices will change to them now.`,
                    )
                  )
                    regulator.chooseTown(e.target.value);
                }}
                className="h-10 px-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm"
              >
                <option value="" disabled>
                  Choose your town
                </option>
                {EPRA_TOWN_NAMES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <span className="text-xs text-gray-500">{townNote}</span>
            </div>
            {official ? (
              <>
                <div className="mt-2 divide-y divide-gray-100 dark:divide-gray-700/60">
                  {rows.map((row) => (
                    <div
                      key={row.id}
                      className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
                    >
                      <span className="font-medium text-gray-800 dark:text-gray-200 min-w-[7rem]">
                        {row.name}
                      </span>
                      <span className="text-gray-600 dark:text-gray-300">
                        EPRA {money(row.official)}
                      </span>
                      <span className="text-gray-500">
                        Yours {row.price > 0 ? money(row.price) : "not set"}
                      </span>
                      <span className="ml-auto text-xs">
                        {pricingMode === "auto" && row.automatic ? (
                          <span className="text-green-600">Automatic</span>
                        ) : pricingMode === "manual" &&
                          row.price === row.official ? (
                          <span className="text-green-600">Same as EPRA</span>
                        ) : (
                          <button
                            onClick={() => void takeOfficialPrice(row)}
                            className="px-2 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                          >
                            Use EPRA&apos;s price
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  EPRA&apos;s highest allowed prices, {official.validFrom} to{" "}
                  {official.validTo}. V-Power, premium diesel and gas have no
                  EPRA price, so you set those yourself.
                </p>
              </>
            ) : (
              regulator.match && (
                <p className="mt-2 text-xs text-amber-600">
                  {regulator.loading
                    ? "Loading EPRA's prices…"
                    : `EPRA's current prices for ${regulator.match.town} could not be loaded yet. Your prices stay as they are, and FuelPro keeps trying.`}
                </p>
              )
            )}
          </div>
        )}
      </div>

      {/* --- schedule a price change --- */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-amber-500" /> Schedule a
            price change
          </h3>
          <button
            onClick={exportRows}
            disabled={schedules.length === 0}
            className="text-xs text-amber-600 hover:text-amber-700 flex items-center gap-1 disabled:opacity-40"
          >
            <Download className="w-3 h-3" /> CSV
          </button>
        </div>
        {fuelTypeApi.loading ? (
          <p className="mb-3 text-xs text-gray-500">
            Loading live station fuel configuration…
          </p>
        ) : fuelOptions.length === 0 ? (
          <div className="mb-3 rounded-lg border border-amber-300/40 bg-amber-50/5 px-3 py-2 text-xs text-amber-300">
            Add your fuels in the Fuel Types tab first.
          </div>
        ) : (
          <p className="mb-3 text-xs text-gray-500">
            The new price starts at this time on every device where FuelPro is
            open. A device that is closed gets it when it is next opened.
          </p>
        )}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <select
            className="h-12 px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm"
            value={fuel}
            onChange={(e) => setFuel(e.target.value)}
          >
            <option value="">Fuel…</option>
            {fuelOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <input
            className="h-12 px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm"
            placeholder={`New price (${currencySymbol}/L)`}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
          />
          <input
            className="h-12 px-3 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm"
            type="datetime-local"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <button
            onClick={addSchedule}
            className="h-12 px-4 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-sm font-medium flex items-center justify-center gap-1"
          >
            <Plus className="w-4 h-4" /> Queue
          </button>
        </div>

        {pending.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {pending
              .sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn))
              .map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg bg-gray-50 dark:bg-gray-700/50 p-3 flex items-center justify-between"
                >
                  <div className="text-sm">
                    <p className="font-medium text-gray-800 dark:text-gray-200">
                      {s.label} → {currencySymbol}
                      {formatNumber(s.price)}
                    </p>
                    <p className="text-xs text-gray-500 flex items-center gap-1">
                      <AlarmClock className="w-3 h-3" /> Applies{" "}
                      {localTime(s.effectiveOn)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => cancel(s.id)}
                      className="text-xs text-red-500 hover:text-red-600 flex items-center gap-1"
                    >
                      <CircleOff className="w-3.5 h-3.5" /> Cancel
                    </button>
                    <button
                      onClick={() => remove(s.id)}
                      className="text-red-400 hover:text-red-500"
                      aria-label="delete schedule"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        )}
        {history.length > 0 && (
          <details className="mt-3" open={missedCount > 0}>
            <summary className="text-xs text-gray-500 cursor-pointer">
              {appliedCount} applied · {cancelledCount} cancelled
              {missedCount > 0 ? ` · ${missedCount} not applied` : ""}
              {unverifiedCount > 0 ? ` · ${unverifiedCount} old records` : ""}
            </summary>
            <div className="mt-2 space-y-1">
              {history.map((s) => (
                <div
                  key={s.id}
                  className="rounded-lg bg-gray-50 dark:bg-gray-700/40 px-3 py-2 text-sm flex items-center gap-2"
                >
                  {s.status === "applied" ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-green-500" />
                  ) : s.status === "cancelled" ? (
                    <CircleOff className="w-3.5 h-3.5 text-red-500" />
                  ) : (
                    <TriangleAlert className="w-3.5 h-3.5 text-amber-500" />
                  )}
                  <span className="text-gray-600 dark:text-gray-400">
                    {s.label} → {currencySymbol}
                    {formatNumber(s.price)} ({STATUS_TEXT[s.status]}) —{" "}
                    {localTime(s.appliedAt || s.cancelledAt || s.effectiveOn)}
                    {s.status === "missed" && s.missedReason
                      ? `. ${s.missedReason}.`
                      : ""}
                  </span>
                  {s.status === "missed" && (
                    <span className="ml-auto flex gap-2 shrink-0">
                      <button
                        onClick={() => void applyNow(s)}
                        className="text-xs text-amber-600 hover:text-amber-700"
                      >
                        Apply now
                      </button>
                      <button
                        onClick={() => void remove(s.id)}
                        className="text-xs text-red-500 hover:text-red-600"
                      >
                        Remove
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>

      {/* --- margin guard --- */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2 mb-3">
          <TriangleAlert className="w-4 h-4 text-amber-500" /> Margin guard
          (price − cost)
        </h3>
        {marginRows.length === 0 ? (
          <p className="text-sm text-gray-500">No fuel types configured yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-200 dark:border-gray-700">
                <th className="py-1.5 pr-4">Fuel</th>
                <th className="py-1.5 pr-4 text-right">Price</th>
                <th className="py-1.5 pr-4 text-right">Cost</th>
                <th className="py-1.5 pr-4 text-right">Margin</th>
                <th className="py-1.5 pr-4 text-right">Margin %</th>
              </tr>
            </thead>
            <tbody>
              {marginRows.map((r) => (
                <tr
                  key={r.raw}
                  className="border-b border-gray-100 dark:border-gray-700/60"
                >
                  <td className="py-1.5 pr-4 font-medium text-gray-800 dark:text-gray-200">
                    {r.raw}
                  </td>
                  <td className="py-1.5 pr-4 text-right">
                    {r.hasPrice
                      ? `${currencySymbol}${r.price.toFixed(2)}`
                      : "No station price"}
                  </td>
                  <td className="py-1.5 pr-4 text-right">
                    {r.hasCost
                      ? `${currencySymbol}${r.cost.toFixed(2)}`
                      : "No cost data"}
                  </td>
                  <td
                    className={`py-1.5 pr-4 text-right font-semibold ${
                      r.margin < 0 ? "text-red-500" : "text-gray-700"
                    }`}
                  >
                    {r.margin !== 0
                      ? `${currencySymbol}${Math.abs(r.margin).toFixed(2)}${r.margin < 0 ? " loss" : ""}`
                      : "—"}
                  </td>
                  <td className="py-1.5 pr-4 text-right">
                    {r.price > 0 ? (
                      <span
                        className={
                          r.marginPct < LOW_MARGIN_PCT
                            ? "text-red-500 font-semibold"
                            : "text-green-600"
                        }
                      >
                        {r.marginPct.toFixed(1)}%
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {thin.length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-red-600 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
            <TriangleAlert className="w-3.5 h-3.5" /> {thin.length} fuel type
            {thin.length > 1 ? "s" : ""} below the {LOW_MARGIN_PCT.toFixed(0)}%
            margin floor — review your selling price.
          </p>
        )}
      </div>
    </div>
  );
}
