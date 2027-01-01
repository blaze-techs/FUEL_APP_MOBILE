/**
 * Price Scheduler: fuel prices that change by themselves.
 *   - Plan new prices for one or all fuels, for good or only until a time.
 *     components/PriceAutomation applies them on any device where FuelPro is
 *     open, or as soon as it is next opened.
 *   - Auto mode uses EPRA's price for the station's own town.
 *   - Margins show price minus cost.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlarmClock,
  CalendarClock,
  CheckCircle2,
  CircleOff,
  Download,
  Pencil,
  Settings2,
  ShieldCheck,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { useFuel } from "@/react-app/context/FuelContext";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { isWindowVisible } from "@/react-app/lib/visibility";
import {
  CLOUD_KEYS,
  type PriceSchedule,
  marginInfo,
  LOW_MARGIN_PCT,
  downloadCsv,
} from "@/react-app/lib/forecourt-features";
import {
  isValidFutureSchedule,
  nextRegulatorDay,
  scheduledFuel,
  withCancelled,
  withPlanned,
  type PlannedPrice,
} from "@/react-app/lib/price-schedule";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { toastError, toastSuccess, toastWarning } from "@/react-app/lib/toast";
import { useStationRegulator } from "@/react-app/hooks/useStationRegulator";
import { EPRA_TOWNS } from "@/react-app/config/epra-prices";
import { recordPriceChange } from "@/react-app/lib/price-history";
import {
  regulatorRows,
  withRegulatorPrices,
  type RegulatorRow,
} from "@/react-app/lib/regulator-price";
import { changeFuelList } from "@/react-app/lib/station-fuel-list";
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

/** A time in the form a date-and-time field needs. */
function fieldTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const inDays = (days: number, hour: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour);
};
const num = (v: string) => Number(v.replace(/[\s,]/g, ""));

/** A saved time in this device's own time, not in UTC. */
const localTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "no valid time"
    : d.toLocaleString(undefined, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};
const timeLeft = (iso: string, now: number) => {
  const min = Math.round((Date.parse(iso) - now) / 60_000);
  if (!(min > 0)) return "now";
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `in ${h} ${h === 1 ? "hour" : "hours"}`;
  return `in ${Math.round(h / 24)} days`;
};

/** Old records say "applied" without a time: nobody can tell if it was. */
const statusOf = (s: PriceSchedule): PriceSchedule["status"] =>
  (s.status === "applied" && !s.appliedAt) ||
  (s.status === "cancelled" && !s.cancelledAt)
    ? "unverified"
    : s.status;

const STATUS_TEXT: Record<PriceSchedule["status"], string> = {
  pending: "waiting",
  applied: "applied",
  cancelled: "cancelled",
  unverified: "old record",
  missed: "not applied",
};

interface Question {
  title: string;
  text: ReactNode;
  yes: string;
  run: () => unknown;
}

export default function PriceScheduler() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const fuelTypeApi = useStationFuelTypes(stationId, false);
  const currencySymbol = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const {
    data: saved,
    setLocalData,
    loading: schedulesLoading,
  } = useCloudKV<PriceSchedule[]>(CLOUD_KEYS.priceSchedules, stationId, []);
  const schedules = useMemo(() => (Array.isArray(saved) ? saved : []), [saved]);
  const latest = useRef(schedules);
  latest.current = schedules;

  const [ask, setAsk] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const answer = async () => {
    const q = ask;
    setAsk(null);
    if (!q || busy) return;
    setBusy(true);
    try {
      await q.run();
    } catch (e) {
      toastError(e instanceof Error ? e.message : "This was not saved.");
    } finally {
      setBusy(false);
    }
  };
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
      if (isWindowVisible())
        getPricingMode(stationId).then(applyAuthoritativeMode);
    }, 60_000);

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

  const changePricingMode = (mode: PricingMode) => {
    if (mode === pricingMode || !stationId) return;
    if (mode === "manual")
      return setAsk({
        title: "Switch to Manual?",
        text: "Your prices stay as they are now and will no longer follow EPRA.",
        yes: "Switch to Manual",
        run: () => saveMode("manual"),
      });
    if (!regulator.isKenya)
      return toastWarning(
        "Automatic prices use Kenya's official EPRA prices. Your station is in another country, so please keep setting your own prices.",
      );
    if (!official)
      return toastWarning(
        regulator.match
          ? `EPRA's current prices for ${regulator.match.town} could not be loaded. Nothing was changed. Please try again later.`
          : "Choose your town in the EPRA list below first. Prices are different in every town.",
      );
    setAsk({
      title: `Use EPRA's prices for ${official.town}?`,
      text: (
        <>
          <ul className="mb-2 space-y-1">
            {rows.map((row) => (
              <li key={row.id}>
                {row.name}:{" "}
                {row.price === row.official
                  ? `stays ${money(row.price)}`
                  : `${money(row.price)} becomes ${money(row.official)}`}
              </li>
            ))}
            {!rows.length && <li>None of your fuels has an EPRA price.</li>}
          </ul>
          They will also change by themselves when EPRA announces new prices.
        </>
      ),
      yes: "Use EPRA's prices",
      run: () => saveMode("auto"),
    });
  };

  const saveMode = async (mode: PricingMode) => {
    const previous = pricingMode;
    const request = ++pricingModeRequestRef.current;
    _setPricingMode(mode);
    try {
      await setPricingMode(mode, stationId);
      if (mode === "auto") await followRegulator(rows.map((row) => row.id));
    } catch {
      if (request === pricingModeRequestRef.current) _setPricingMode(previous);
      if (mode === "auto")
        await setPricingMode(previous, stationId).catch(() => {});
      throw new Error("This was not saved. The previous mode is still on.");
    }
  };

  const takeOfficialPrice = (row: RegulatorRow) =>
    official &&
    setAsk({
      title: `Use EPRA's price for ${row.name}?`,
      text: `It changes from ${money(row.price)} to ${money(row.official)}, EPRA's price for ${official.town}.`,
      yes: "Change the price",
      run: async () => {
        if (pricingMode === "auto") return followRegulator([row.id]);
        await setNow(row.id, row.official, `EPRA, ${official.town}`);
      },
    });

  /** Change one fuel's price at once. */
  const setNow = async (id: string, price: number, by: string) => {
    if (!stationId) return;
    let old: number | undefined;
    let name = "";
    await changeFuelList(stationId, (list) =>
      list.map((f) => {
        if (f.id !== id) return f;
        old = f.price;
        name = f.name;
        return { ...f, price, source: "user" as const };
      }),
    );
    if (!name) throw new Error("This fuel is no longer in your list.");
    void recordPriceChange({
      fuelType: name,
      oldPrice: old,
      newPrice: price,
      changedBy: by,
      stationId,
    });
  };

  /**
   * Save a change of the plan. It is made on the newest saved list, and the
   * storage joins it with what another device saved meanwhile.
   */
  const save = async (change: (list: PriceSchedule[]) => PriceSchedule[]) => {
    if (!stationId) throw new Error("Choose a station first.");
    const fresh = await cloudStorageService
      .getStationAuthoritative<PriceSchedule[]>(
        CLOUD_KEYS.priceSchedules,
        stationId,
      )
      .catch(() => null);
    const before = latest.current;
    const next = change(Array.isArray(fresh) ? fresh : before);
    setLocalData(next);
    try {
      await cloudStorageService.set(
        CLOUD_KEYS.priceSchedules,
        next,
        stationId,
        { throwOnFailure: true },
      );
    } catch {
      setLocalData(before);
      throw new Error(
        "The plan was not saved. Check your internet and try again.",
      );
    }
  };

  // Times such as "in 3 hours" move on.
  const [now, setNowTime] = useState(Date.now);
  useEffect(() => {
    const id = window.setInterval(() => setNowTime(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const fuels = fuelTypeApi.activeFuelTypes;
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [when, setWhen] = useState(() => fieldTime(inDays(1, 6)));
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState<PriceSchedule | null>(null);
  const [step, setStep] = useState("");
  useEffect(() => {
    setPrices({});
    setEditing(null);
  }, [stationId]);
  const clear = () => {
    setPrices({});
    setUntil("");
    setNote("");
    setEditing(null);
    setWhen(fieldTime(inDays(1, 6)));
  };

  const planned: PlannedPrice[] = fuels.flatMap((fuel) => {
    const price = num(prices[fuel.id] || "");
    return prices[fuel.id]?.trim() && price > 0 && Number.isFinite(price)
      ? [{ fuel, price: Math.round(price * 100) / 100 }]
      : [];
  });
  const wrong = fuels.filter(
    (f) => prices[f.id]?.trim() && !(num(prices[f.id]) > 0),
  );
  const changeAll = (sign: 1 | -1) => {
    const by = num(step);
    if (!(by > 0)) return toastWarning("Type how much first.");
    setPrices((p) => {
      const next = { ...p };
      for (const f of fuels)
        if (f.price > 0)
          next[f.id] = Math.max(0.01, f.price + sign * by).toFixed(2);
      return next;
    });
  };
  const maximum = (id: string) => rows.find((r) => r.id === id)?.official;
  const cycleEnd = official
    ? Date.parse(`${official.validTo}T23:59:59`)
    : undefined;

  const plan = () => {
    if (wrong.length)
      return toastWarning(`The price of ${wrong[0].name} is not a number.`);
    if (!planned.length)
      return toastWarning("Type the new price of at least one fuel.");
    const at = new Date(when);
    if (!when || !isValidFutureSchedule(at.toString()))
      return toastWarning("Choose a time that is still to come.");
    const end = until ? new Date(until) : null;
    if (end && !(end > at))
      return toastWarning("The end must be after the start.");
    if (end && planned.some((p) => !(p.fuel.price > 0)))
      return toastWarning(
        "A temporary price needs a price now, to go back to.",
      );
    const clash = planned.filter((p) =>
      schedules.some(
        (s) =>
          s.status === "pending" &&
          s.id !== editing?.id &&
          fuelOf(s)?.id === p.fuel.id &&
          Math.floor(Date.parse(s.effectiveOn) / 60_000) ===
            Math.floor(at.getTime() / 60_000),
      ),
    );
    const over = planned.filter((p) => {
      const most = maximum(p.fuel.id);
      return most && cycleEnd && at.getTime() <= cycleEnd && p.price > most;
    });
    const low = planned.filter(
      (p) => costOf(p.fuel.id) > 0 && p.price < costOf(p.fuel.id),
    );
    const replaces = editing?.id;
    setAsk({
      title: editing ? "Change this plan?" : "Plan these prices?",
      text: (
        <>
          <ul className="mb-2 space-y-1">
            {planned.map((p) => (
              <li key={p.fuel.id}>
                <b>{p.fuel.name}</b>: {money(p.fuel.price || 0)} becomes{" "}
                {money(p.price)}
              </li>
            ))}
          </ul>
          <p>From {localTime(at.toISOString())}.</p>
          {end && (
            <p>
              Until {localTime(end.toISOString())}, then the earlier price comes
              back.
            </p>
          )}
          {over.length > 0 && (
            <p className="mt-2 font-semibold text-red-700 dark:text-red-400">
              Above EPRA&apos;s highest allowed price:{" "}
              {over.map((p) => p.fuel.name).join(", ")}.
            </p>
          )}
          {low.length > 0 && (
            <p className="mt-2 font-semibold text-red-700 dark:text-red-400">
              Below what you pay for it:{" "}
              {low.map((p) => p.fuel.name).join(", ")}.
            </p>
          )}
          {clash.length > 0 && (
            <p className="mt-2">
              This replaces the plan you already have for{" "}
              {clash.map((p) => p.fuel.name).join(", ")} at that time.
            </p>
          )}
        </>
      ),
      yes: editing ? "Save the change" : "Plan",
      run: async () => {
        await save((list) =>
          withPlanned(list, planned, at.toISOString(), {
            until: end?.toISOString(),
            note: note.trim(),
            replaces,
          }),
        );
        toastSuccess(
          `${planned.length === 1 ? "The price is" : `${planned.length} prices are`} planned for ${localTime(at.toISOString())}.`,
        );
        clear();
      },
    });
  };

  const fuelOf = (s: PriceSchedule) => scheduledFuel(fuelTypeApi.fuelTypes, s);
  const costOf = (id: string) =>
    Number(fuels.find((f) => f.id === id)?.costPrice) || 0;

  const edit = (s: PriceSchedule) => {
    const fuel = fuelOf(s);
    if (!fuel) return toastWarning("This fuel is no longer in your list.");
    const back = schedules.find(
      (x) => x.undoes === s.id && x.status === "pending",
    );
    setEditing(s);
    setPrices({ [fuel.id]: String(s.price) });
    setWhen(fieldTime(new Date(s.effectiveOn)));
    setUntil(back ? fieldTime(new Date(back.effectiveOn)) : "");
    setNote(s.note || "");
    document
      .getElementById("plan-price")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const again = (s: PriceSchedule) => {
    const fuel = fuelOf(s);
    if (!fuel) return toastWarning("This fuel is no longer in your list.");
    clear();
    setPrices({ [fuel.id]: String(s.price) });
    document
      .getElementById("plan-price")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const cancel = (s: PriceSchedule) =>
    setAsk({
      title: "Cancel this change?",
      text: `${s.label} will not change to ${money(Number(s.price))} on ${localTime(s.effectiveOn)}.`,
      yes: "Cancel the change",
      run: () => save((list) => withCancelled(list, s.id)),
    });
  const chargeNow = (s: PriceSchedule) => {
    const fuel = fuelOf(s);
    if (!fuel) return toastWarning("This fuel is no longer in your list.");
    setAsk({
      title: `Change ${s.label} now?`,
      text: `From ${money(fuel.price)} to ${money(Number(s.price))}, on every screen.`,
      yes: "Change it now",
      run: async () => {
        await setNow(fuel.id, Number(s.price), "Price Scheduler");
        await save((list) =>
          list.map((row) =>
            row.id === s.id
              ? {
                  ...row,
                  status: "applied" as const,
                  appliedAt: new Date().toISOString(),
                  appliedFromPrice: fuel.price,
                  appliedFromSource: fuel.source,
                  appliedToPrice: Number(s.price),
                }
              : row,
          ),
        );
        toastSuccess(`${s.label} is now ${money(Number(s.price))}.`);
      },
    });
  };
  const clearHistory = () =>
    setAsk({
      title: "Empty this history?",
      text: "Waiting changes stay. What prices really were is still in Rate History.",
      yes: "Empty the history",
      run: () => save((list) => list.filter((s) => s.status === "pending")),
    });

  const pending = schedules
    .filter((s) => s.status === "pending")
    .sort((a, b) => Date.parse(a.effectiveOn) - Date.parse(b.effectiveOn));
  const doneAt = (s: PriceSchedule) =>
    s.appliedAt || s.cancelledAt || s.effectiveOn;
  const history = schedules
    .filter((s) => s.status !== "pending")
    .sort((a, b) => Date.parse(doneAt(b)) - Date.parse(doneAt(a)));
  const [showAll, setShowAll] = useState(false);
  const missedCount = history.filter((s) => s.status === "missed").length;

  const exportRows = () =>
    downloadCsv("price-schedules.csv", [
      ["fuel", "old price", "new price", "from", "status", "note"],
      ...[...pending, ...history].map((s) => [
        s.label || s.fuelType,
        s.appliedFromPrice ?? "",
        Number(s.price) || "",
        localTime(s.effectiveOn),
        STATUS_TEXT[statusOf(s)],
        s.note || s.missedReason || "",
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
          id: f.id,
          raw: f.name,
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

  const presets: Array<[string, Date]> = [
    ["Tonight at midnight", inDays(1, 0)],
    ["Tomorrow 6:00", inDays(1, 6)],
    ...(regulator.isKenya
      ? ([["EPRA's next change", nextRegulatorDay()]] as Array<[string, Date]>)
      : []),
  ];
  const shownFuels = editing
    ? fuels.filter((f) => f.id === fuelOf(editing)?.id)
    : fuels;
  const small =
    "inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-medium hover:bg-gray-100 dark:hover:bg-white/10";

  return (
    <div className="space-y-4">
      {/* --- plan new prices --- */}
      <div
        id="plan-price"
        className="scroll-mt-24 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
      >
        <h3 className="mb-1 flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
          <CalendarClock className="h-4 w-4 text-amber-500" />
          {editing ? `Change the plan for ${editing.label}` : "Plan new prices"}
        </h3>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          The new price starts at this time on every device where FuelPro is
          open. A device that is closed gets it when it is next opened, up to a
          day later.
        </p>
        {fuelTypeApi.loading && !fuels.length ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">Loading…</p>
        ) : !fuels.length ? (
          <Empty>Add your fuels in the Fuel Types tab first.</Empty>
        ) : (
          <>
            <ul className="divide-y divide-gray-100 dark:divide-gray-700/60">
              {shownFuels.map((f) => {
                const next = num(prices[f.id] || "");
                const typed = !!prices[f.id]?.trim() && next > 0;
                const diff = next - f.price;
                const cost = Number(f.costPrice) || 0;
                const most = maximum(f.id);
                const late = new Date(when).getTime();
                return (
                  <li
                    key={f.id}
                    className="flex flex-wrap items-center gap-3 py-2"
                  >
                    <div className="min-w-0 flex-1 basis-36">
                      <p className="break-words text-sm font-medium text-gray-900 dark:text-white">
                        {f.name}
                      </p>
                      <p className="text-xs text-gray-600 dark:text-gray-300">
                        {f.price > 0 ? `Now ${money(f.price)}` : "No price yet"}
                      </p>
                    </div>
                    <input
                      className={`${inputClass} !w-36 tabular-nums`}
                      aria-label={`New price of ${f.name}`}
                      placeholder="New price"
                      inputMode="decimal"
                      value={prices[f.id] || ""}
                      onChange={(e) =>
                        setPrices((p) => ({ ...p, [f.id]: e.target.value }))
                      }
                    />
                    <p
                      className="w-full text-xs text-gray-600 dark:text-gray-300 sm:w-56"
                      aria-live="polite"
                    >
                      {typed && (
                        <>
                          {f.price > 0 &&
                            (diff === 0
                              ? "Same as now. "
                              : `${diff > 0 ? "Up" : "Down"} ${money(Math.abs(diff))}. `)}
                          {cost > 0 &&
                            (next < cost ? (
                              <b className="text-red-700 dark:text-red-400">
                                {money(cost - next)} below your cost.{" "}
                              </b>
                            ) : (
                              `Margin ${money(next - cost)}. `
                            ))}
                          {most &&
                          cycleEnd &&
                          late <= cycleEnd &&
                          next > most ? (
                            <b className="text-red-700 dark:text-red-400">
                              EPRA allows {money(most)} at most.
                            </b>
                          ) : null}
                        </>
                      )}
                    </p>
                  </li>
                );
              })}
            </ul>

            {!editing && fuels.length > 1 && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                <label htmlFor="price-step">Change all by</label>
                <input
                  id="price-step"
                  className={`${inputClass} !w-24`}
                  inputMode="decimal"
                  placeholder="1.50"
                  value={step}
                  onChange={(e) => setStep(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => changeAll(1)}
                >
                  Up
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => changeAll(-1)}
                >
                  Down
                </button>
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              {presets.map(([label, d]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={when === fieldTime(d)}
                  className={`min-h-10 rounded-full border px-3 text-sm ${
                    when === fieldTime(d)
                      ? "border-amber-500 bg-amber-50 font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"
                      : "border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-200"
                  }`}
                  onClick={() => setWhen(fieldTime(d))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="From">
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={when}
                  min={fieldTime(new Date())}
                  onChange={(e) => setWhen(e.target.value)}
                />
              </Field>
              <Field
                label="Only until (optional)"
                hint="For an offer: the earlier price comes back by itself."
              >
                <input
                  type="datetime-local"
                  className={inputClass}
                  value={until}
                  min={when}
                  onChange={(e) => setUntil(e.target.value)}
                />
              </Field>
              <Field label="Note (optional)">
                <input
                  className={inputClass}
                  value={note}
                  maxLength={120}
                  placeholder="Weekend offer"
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
            </div>
            {pricingMode === "auto" &&
              planned.some((p) => maximum(p.fuel.id)) && (
                <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">
                  A fuel with a planned price stops following EPRA from then on.
                  Choose &quot;Use EPRA&apos;s price&quot; below to let it
                  follow again.
                </p>
              )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || schedulesLoading}
                onClick={plan}
              >
                <AlarmClock size={16} />
                {busy
                  ? "Saving…"
                  : editing
                    ? "Save the change"
                    : planned.length > 1
                      ? `Plan ${planned.length} prices`
                      : "Plan the price"}
              </button>
              {(editing || planned.length > 0) && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={clear}
                >
                  {editing ? "Keep it as it was" : "Clear"}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* --- waiting and done --- */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">
            Waiting ({pending.length})
          </h3>
          <button
            type="button"
            className={small}
            onClick={exportRows}
            disabled={!schedules.length}
          >
            <Download size={15} /> CSV
          </button>
        </div>
        {!pending.length ? (
          <Empty>No price change is waiting.</Empty>
        ) : (
          <ul className="space-y-2">
            {pending.map((s) => {
              const fuel = fuelOf(s);
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-3 dark:bg-gray-700/50"
                >
                  <div className="min-w-0 flex-1 basis-56 text-sm">
                    <p className="break-words font-medium text-gray-900 dark:text-white">
                      {s.label}:{" "}
                      {fuel && fuel.price > 0 && !s.undoes
                        ? `${money(fuel.price)} to `
                        : s.undoes
                          ? "back to "
                          : ""}
                      {money(Number(s.price) || 0)}
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      {localTime(s.effectiveOn)}, {timeLeft(s.effectiveOn, now)}
                      {s.note ? `. ${s.note}` : ""}
                    </p>
                    {!fuel && !fuelTypeApi.loading && (
                      <p className="text-xs text-red-700 dark:text-red-400">
                        This fuel is no longer in your list.
                      </p>
                    )}
                  </div>
                  {!s.undoes && (
                    <>
                      <button
                        type="button"
                        className={small}
                        onClick={() => chargeNow(s)}
                      >
                        Use now
                      </button>
                      <button
                        type="button"
                        className={small}
                        onClick={() => edit(s)}
                      >
                        <Pencil size={14} /> Edit
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className={`${small} text-red-700 dark:text-red-400`}
                    onClick={() => cancel(s)}
                  >
                    <CircleOff size={14} /> Cancel
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {history.length > 0 && (
          <details className="mt-4" open={missedCount > 0}>
            <summary className="min-h-10 cursor-pointer py-2 text-sm font-medium text-gray-700 dark:text-gray-200">
              Earlier changes ({history.length}
              {missedCount ? `, ${missedCount} not applied` : ""})
            </summary>
            <ul className="mt-1 space-y-1">
              {(showAll ? history : history.slice(0, 10)).map((s) => {
                const st = statusOf(s);
                return (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm dark:bg-gray-700/40"
                  >
                    {st === "applied" ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />
                    ) : st === "cancelled" ? (
                      <CircleOff className="h-4 w-4 shrink-0 text-gray-500" />
                    ) : (
                      <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" />
                    )}
                    <span className="min-w-0 flex-1 basis-52 break-words text-gray-700 dark:text-gray-200">
                      {s.label || s.fuelType}:{" "}
                      {st === "applied" && Number(s.appliedFromPrice) > 0
                        ? `${money(Number(s.appliedFromPrice))} to `
                        : ""}
                      {money(Number(s.appliedToPrice ?? s.price) || 0)},{" "}
                      {STATUS_TEXT[st]} {localTime(doneAt(s))}
                      {s.missedReason ? `. ${s.missedReason}.` : ""}
                    </span>
                    {st === "missed" && (
                      <button
                        type="button"
                        className={small}
                        onClick={() => chargeNow(s)}
                      >
                        Use now
                      </button>
                    )}
                    {!s.undoes && (
                      <button
                        type="button"
                        className={small}
                        onClick={() => again(s)}
                      >
                        <Undo2 size={14} /> Plan again
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="mt-1 flex flex-wrap gap-2">
              {history.length > 10 && (
                <button
                  type="button"
                  className={small}
                  onClick={() => setShowAll((v) => !v)}
                >
                  {showAll ? "Show fewer" : `Show all ${history.length}`}
                </button>
              )}
              <button type="button" className={small} onClick={clearHistory}>
                Empty the history
              </button>
            </div>
          </details>
        )}
      </div>

      {/* --- pricing mode (the station's price-stability standard) --- */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-amber-500" /> Pricing Mode
          </h3>
          <span className="text-xs text-gray-600 dark:text-gray-300">
            How prices are populated across the site
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {PRICING_MODES.map((m) => {
            const active = pricingMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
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
                <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
                  {m.description}
                </p>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-gray-600 dark:text-gray-300 flex items-center gap-1.5">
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
                  const town = e.target.value;
                  if (pricingMode === "manual") regulator.chooseTown(town);
                  else
                    setAsk({
                      title: `Use EPRA's prices for ${town}?`,
                      text: "Your automatic prices change to them now.",
                      yes: "Use this town",
                      run: () => regulator.chooseTown(town),
                    });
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
              <span className="text-xs text-gray-600 dark:text-gray-300">
                {townNote}
              </span>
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
                      <span className="text-gray-600 dark:text-gray-300">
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
                            onClick={() => takeOfficialPrice(row)}
                            className="px-2 py-1.5 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                          >
                            Use EPRA&apos;s price
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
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

      {/* --- margin guard --- */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
        <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-2 mb-3">
          <TriangleAlert className="w-4 h-4 text-amber-500" /> Margin guard
          (price − cost)
        </h3>
        {marginRows.length === 0 ? (
          <p className="text-sm text-gray-500">No fuel types configured yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-600 dark:text-gray-300 border-b border-gray-200 dark:border-gray-700">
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
                    key={r.id}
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
                        r.margin < 0
                          ? "text-red-500"
                          : "text-gray-700 dark:text-gray-200"
                      }`}
                    >
                      {r.hasPrice && r.hasCost
                        ? `${currencySymbol}${Math.abs(r.margin).toFixed(2)}${r.margin < 0 ? " loss" : ""}`
                        : "—"}
                    </td>
                    <td className="py-1.5 pr-4 text-right">
                      {r.hasPrice && r.hasCost ? (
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
          </div>
        )}
        {thin.length > 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-red-600 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
            <TriangleAlert className="w-3.5 h-3.5" /> {thin.length} fuel type
            {thin.length > 1 ? "s" : ""} below the {LOW_MARGIN_PCT.toFixed(0)}%
            margin floor — review your selling price.
          </p>
        )}
      </div>
      {ask && (
        <Ask
          title={ask.title}
          yes={ask.yes}
          onYes={() => void answer()}
          onNo={() => setAsk(null)}
        >
          {ask.text}
        </Ask>
      )}
    </div>
  );
}
