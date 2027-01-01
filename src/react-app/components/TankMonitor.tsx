import { useMemo, useState } from "react";
import {
  Fuel,
  Plus,
  AlertTriangle,
  Droplets,
  Thermometer,
  Download,
  Trash2,
  RefreshCw,
  TrendingDown,
} from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getFuelLabel, normalizeFuelType } from "@/react-app/config/pricing";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import { toastSuccess, toastError } from "@/react-app/lib/toast";
import {
  CLOUD_KEYS,
  classifyReading,
  downloadCsv,
  TEMP_MIN,
  TEMP_MAX,
  VARIANCE_ALERT_PCT,
  capacities,
  WATER_ALERT_MM,
  type TankCalibration,
  type TankReading,
} from "@/react-app/lib/forecourt-features";
import { useTankReadings } from "@/react-app/hooks/useTankReadings";
import { useWindowedList } from "@/react-app/hooks/useWindowedList";
import { dailyUse } from "@/react-app/lib/tank-book";
import { todayLocalISO } from "@/react-app/lib/dates";

/**
 * TankMonitor (wet-stock / eVMI-style tank visibility).
 * Reverse-engineered from Shell eVMI, Crone SmartFuel and Advatech ATG:
 * per-fuel-type ATG-style readings (dip level, temperature, free water),
 * variance vs book stock, alert classification and reading history.
 * Book stock is the last dipstick of a shift, plus deliveries, minus sales
 * (lib/tank-book). It used to be the closing dip of whatever shift was open.
 */
export default function TankMonitor() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const stationId = currentStation?.id;
  const fuelTypeApi = useStationFuelTypes();

  const {
    readings,
    setTyped: setReadings,
    book,
    loading,
  } = useTankReadings(stationId);
  const { data: tanks } = useCloudKV<TankCalibration[]>(
    CLOUD_KEYS.tankCalibration,
    stationId,
    [],
  );
  const capacity = useMemo(() => capacities(tanks), [tanks]);
  const use = useMemo(() => dailyUse(state.salesHistory), [state.salesHistory]);
  const list = useWindowedList(readings, stationId ?? "", 20);

  const [form, setForm] = useState({
    fuelType: "",
    measuredLevel: "",
    temperature: "",
    waterMm: "",
  });
  const [saving, setSaving] = useState(false);

  // Last dipstick, plus deliveries, minus sales since.
  const bookOf = (id: string): number | null => book[id]?.litres ?? null;

  const activeTypes = useMemo(
    () => fuelTypeApi.activeFuelTypes,
    [fuelTypeApi.activeFuelTypes],
  );
  const chosenFuel = form.fuelType || activeTypes[0]?.name || "petrol";
  const canonical = normalizeFuelType(chosenFuel) || chosenFuel.toLowerCase();
  const expected = bookOf(canonical) ?? 0;

  const latestByFuel = useMemo(() => {
    const m = new Map<string, TankReading>();
    for (const r of readings) {
      if (!m.has(r.fuelType) || r.date > m.get(r.fuelType)!.date)
        m.set(r.fuelType, r);
    }
    return m;
  }, [readings]);

  const alerts = useMemo(
    () => [...latestByFuel.values()].filter((r) => r.status !== "ok"),
    [latestByFuel],
  );

  const handleSave = async () => {
    const measured = parseFloat(form.measuredLevel);
    if (!Number.isFinite(measured) || measured < 0) {
      toastError("Enter a valid measured level (litres).");
      return;
    }
    const temperature = form.temperature
      ? parseFloat(form.temperature)
      : undefined;
    const waterMm = form.waterMm ? parseFloat(form.waterMm) : undefined;
    if (
      temperature != null &&
      (temperature < TEMP_MIN || temperature > TEMP_MAX)
    ) {
      toastError(`Temperature must be between ${TEMP_MIN} and ${TEMP_MAX} °C.`);
      return;
    }
    const cls = classifyReading(measured, expected, waterMm);
    const reading: TankReading = {
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fuelType: canonical,
      label: getFuelLabel(chosenFuel),
      date: new Date().toISOString(),
      measuredLevel: measured,
      temperature,
      waterMm,
      expectedLevel: expected,
      variance: cls.variance,
      variancePct: cls.variancePct,
      status: cls.status,
    };
    setSaving(true);
    try {
      setReadings((prev) => [reading, ...prev].slice(0, 500));
      setForm({
        fuelType: "",
        measuredLevel: "",
        temperature: "",
        waterMm: "",
      });
      toastSuccess(`Tank reading saved for ${getFuelLabel(chosenFuel)}.`);
    } catch {
      toastError("Failed to save tank reading.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (id: string) => {
    setReadings((prev) => prev.filter((r) => r.id !== id));
    toastSuccess("Reading deleted.");
  };

  const exportCsv = () => {
    downloadCsv(`tank-monitor-${todayLocalISO()}.csv`, [
      [
        "Date",
        "Fuel",
        "Measured (L)",
        "Expected (L)",
        "Variance (L)",
        "Variance %",
        "Temp °C",
        "Water mm",
        "Status",
      ],
      ...readings.map((r) => [
        r.date,
        r.label,
        r.measuredLevel,
        r.expectedLevel,
        r.variance,
        r.variancePct.toFixed(2),
        r.temperature ?? "",
        r.waterMm ?? "",
        r.status,
      ]),
    ]);
  };

  const statusBadge = (s: TankReading["status"]) =>
    s === "ok"
      ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
      : s === "water"
        ? "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
        : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";

  return (
    <div className="space-y-5">
      {/* Alert strip (eVMI-style exception alerts) */}
      {alerts.length > 0 && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3 flex flex-wrap gap-2 items-center">
          <AlertTriangle className="w-4 h-4 text-amber-600" />
          <span className="text-sm font-medium text-amber-800 dark:text-amber-300">
            {alerts.length} tank exception{alerts.length === 1 ? "" : "s"} —{" "}
            {alerts
              .slice(0, 2)
              .map((a) => `${a.label} (${a.status})`)
              .join(", ")}
            {alerts.length > 2 ? "…" : ""}
          </span>
          <button
            onClick={() => switchToTab("suppliers")}
            className="ml-auto text-xs font-semibold text-amber-700 dark:text-amber-300 underline"
          >
            Create re-order (Suppliers)
          </button>
        </div>
      )}

      {/* Per-fuel tank cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {activeTypes.map((ft) => {
          const c = normalizeFuelType(ft.name) || ft.name.toLowerCase();
          const latest = latestByFuel.get(c);
          const exp = bookOf(c);
          const size = capacity[c];
          const days = exp !== null && use[c] > 0 ? exp / use[c] : null;
          return (
            <div
              key={ft.name}
              className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Fuel className="w-4 h-4 text-amber-500" />
                  <span className="font-semibold text-gray-900 dark:text-white">
                    {getFuelLabel(ft.name)}
                  </span>
                </div>
                {latest && (
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${statusBadge(latest.status)}`}
                  >
                    {latest.status.toUpperCase()}
                  </span>
                )}
              </div>
              <div className="text-sm text-gray-600 dark:text-gray-300">
                Book stock:{" "}
                <span className="font-semibold text-gray-900 dark:text-white">
                  {exp === null
                    ? "no dipstick yet"
                    : `${exp.toLocaleString()} L`}
                </span>
              </div>
              {exp !== null && size > 0 && (
                <div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      className={`h-full ${exp / size < 0.15 ? "bg-red-500" : "bg-green-600"}`}
                      style={{
                        width: `${Math.min(100, Math.max(0, (exp / size) * 100))}%`,
                      }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                    {Math.round((exp / size) * 100)}% of {size.toLocaleString()}{" "}
                    L, room for{" "}
                    {Math.max(0, Math.round(size - exp)).toLocaleString()} L
                  </p>
                </div>
              )}
              {days !== null && (
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  About {days < 1 ? "less than 1" : Math.floor(days)} day
                  {days >= 2 || days < 1 ? "s" : ""} at{" "}
                  {Math.round(use[c]).toLocaleString()} L a day
                </p>
              )}
              {latest ? (
                <div className="text-xs text-gray-500 dark:text-gray-400 space-y-0.5">
                  <div>
                    Last reading:{" "}
                    <strong>{latest.measuredLevel.toLocaleString()} L</strong>
                    {latest.expectedLevel > 0 &&
                      ` (${latest.variance >= 0 ? "+" : ""}${latest.variance.toLocaleString(undefined, { maximumFractionDigits: 1 })} L, ${latest.variancePct.toFixed(1)}%)`}
                  </div>
                  <div>
                    {latest.waterMm != null && (
                      <span className="inline-flex items-center gap-1 mr-2">
                        <Droplets className="w-3 h-3" /> {latest.waterMm} mm
                      </span>
                    )}
                    {latest.temperature != null && (
                      <span className="inline-flex items-center gap-1">
                        <Thermometer className="w-3 h-3" /> {latest.temperature}{" "}
                        °C
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-gray-400">No readings yet.</div>
              )}
              {exp !== null && exp <= 0 && (
                <button
                  onClick={() => switchToTab("suppliers")}
                  className="text-xs font-semibold text-red-600 dark:text-red-400 inline-flex items-center gap-1"
                >
                  <TrendingDown className="w-3 h-3" /> Stock empty — re-order
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* New ATG reading form */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
        <h4 className="font-semibold text-gray-900 dark:text-white mb-3 text-sm">
          Record a dipstick or gauge reading
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <select
            value={form.fuelType || activeTypes[0]?.name || "petrol"}
            onChange={(e) =>
              setForm((f) => ({ ...f, fuelType: e.target.value }))
            }
            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white"
            aria-label="Fuel type"
          >
            {activeTypes.map((ft) => (
              <option key={ft.name} value={ft.name}>
                {getFuelLabel(ft.name)}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            value={form.measuredLevel}
            onChange={(e) =>
              setForm((f) => ({ ...f, measuredLevel: e.target.value }))
            }
            aria-label="Measured litres"
            placeholder={`Litres measured (book ${expected.toLocaleString()})`}
            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white placeholder-gray-400"
          />
          <input
            type="number"
            step="0.1"
            value={form.temperature}
            onChange={(e) =>
              setForm((f) => ({ ...f, temperature: e.target.value }))
            }
            placeholder="Temp °C (optional)"
            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white placeholder-gray-400"
          />
          <input
            type="number"
            step="0.1"
            min={0}
            value={form.waterMm}
            onChange={(e) =>
              setForm((f) => ({ ...f, waterMm: e.target.value }))
            }
            placeholder={`Water mm (alert > ${WATER_ALERT_MM})`}
            className="px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-white placeholder-gray-400"
          />
          <button
            onClick={handleSave}
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-amber-500 text-gray-900 text-sm font-semibold hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            Save Reading
          </button>
        </div>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2">
          A variance above {VARIANCE_ALERT_PCT}% vs book stock or water above{" "}
          {WATER_ALERT_MM} mm is marked. Dipsticks of closed shifts are here by
          themselves. Book stock is the last dipstick, plus deliveries, minus
          sales.
        </p>
      </div>

      {/* History */}
      <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <h4 className="font-semibold text-gray-900 dark:text-white text-sm">
            Reading History ({readings.length})
          </h4>
          <button
            onClick={exportCsv}
            disabled={readings.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-200 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>
        {loading ? (
          <div className="p-6 text-center text-sm text-gray-500">
            <RefreshCw className="w-4 h-4 animate-spin inline mr-2" /> Loading
            readings…
          </div>
        ) : readings.length === 0 ? (
          <div className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">
            No tank readings yet. Record your first ATG/dip reading above.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                  <th className="px-4 py-2">Date</th>
                  <th className="px-4 py-2">Fuel</th>
                  <th className="px-4 py-2 text-right">Measured</th>
                  <th className="px-4 py-2 text-right">Book</th>
                  <th className="px-4 py-2 text-right">Var %</th>
                  <th className="px-4 py-2">Water/Temp</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {list.visible.map((r) => (
                  <tr
                    key={r.id}
                    className="border-b border-gray-100 dark:border-gray-700/50"
                  >
                    <td className="px-4 py-2 text-gray-600 dark:text-gray-300 whitespace-nowrap">
                      {new Date(r.date).toLocaleString()}
                    </td>
                    <td className="px-4 py-2 font-medium text-gray-900 dark:text-white">
                      {r.label}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {r.measuredLevel.toLocaleString()} L
                    </td>
                    <td className="px-4 py-2 text-right">
                      {r.expectedLevel > 0
                        ? `${r.expectedLevel.toLocaleString()} L`
                        : "—"}
                    </td>
                    <td
                      className={`px-4 py-2 text-right font-medium ${Math.abs(r.variancePct) > VARIANCE_ALERT_PCT ? "text-amber-600" : "text-green-600"}`}
                    >
                      {r.expectedLevel > 0
                        ? `${r.variancePct >= 0 ? "+" : ""}${r.variancePct.toFixed(1)}%`
                        : "—"}
                    </td>
                    <td className="px-4 py-2 text-gray-600 dark:text-gray-300">
                      {r.waterMm != null ? `${r.waterMm} mm` : "—"}
                      {r.temperature != null ? ` / ${r.temperature} °C` : ""}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusBadge(r.status)}`}
                      >
                        {r.status.toUpperCase()}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right">
                      {r.source?.startsWith("shift:") ? (
                        <span className="whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">
                          from shift
                        </span>
                      ) : (
                        <button
                          onClick={() => handleDelete(r.id)}
                          className="p-2 text-gray-500 hover:text-red-500"
                          aria-label="Delete reading"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.hasMore && (
              <button
                type="button"
                className="btn btn-outline m-3"
                onClick={list.loadMore}
              >
                Show older ({list.total - list.shown})
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
