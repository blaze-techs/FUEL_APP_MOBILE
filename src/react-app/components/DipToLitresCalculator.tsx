/* DipToLitresCalculator — forecourt dip-chart helper (Gilbarco/ATG-style):
 * keeps a per-station calibration chart (mm → litres) in a station-scoped
 * cloud KV so attendants can convert a dipstick reading to litres instantly.
 * Distinct from TankCalibration (which manages the uploadable chart tables);
 * this is the quick attendant-facing lookup tool.
 */
import { Droplet, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { useTankReadings } from "@/react-app/hooks/useTankReadings";
import { getFuelLabel } from "@/react-app/config/pricing";
import {
  CLOUD_KEYS,
  classifyReading,
  dipToVolume,
  type TankCalibration,
} from "@/react-app/lib/forecourt-features";
import { fuelId } from "@/react-app/lib/tank-book";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

interface ChartPoint {
  /** Absent in charts from before there was one for each tank. */
  tank?: string;
  mm: number;
  litres: number;
}

export default function DipToLitresCalculator() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: tanks } = useCloudKV<TankCalibration[]>(
    CLOUD_KEYS.tankCalibration,
    stationId,
    [],
  );
  const { activeFuelTypes } = useStationFuelTypes(stationId);
  const { book, setTyped } = useTankReadings(stationId);
  const { data: points, setData: setPoints } = useCloudKV<ChartPoint[]>(
    "dip_chart_points",
    stationId,
    [],
  );
  const [mm, setMm] = useState("");
  const [litres, setLitres] = useState("");
  const [query, setQuery] = useState("");

  // Two tanks of different sizes cannot share one chart.
  const names = useMemo(
    () => [
      ...new Set([
        ...(tanks || []).map((t) => t.label),
        ...activeFuelTypes.map((f) => `${f.name} tank`),
        ...(points || []).map((p) => p.tank || "Main tank"),
      ]),
    ],
    [tanks, activeFuelTypes, points],
  );
  const [chosen, setChosen] = useState("");
  const withPoints = (points || [])[0];
  const tank =
    chosen ||
    (withPoints ? withPoints.tank || "Main tank" : "") ||
    names[0] ||
    "Main tank";
  const shape = (tanks || []).find((t) => t.label === tank);
  const fuel =
    shape?.fuelType ??
    activeFuelTypes.find((f) => `${f.name} tank` === tank)?.name ??
    "";
  const sorted = useMemo(
    () =>
      (points || [])
        .filter((p) => (p.tank || "Main tank") === tank)
        .sort((a, b) => a.mm - b.mm),
    [points, tank],
  );

  const addPoint = () => {
    const pMm = Number(mm);
    const pL = Number(litres);
    // 0 mm = 0 L is a valid (and the usual first) chart point.
    if (mm.trim() === "" || litres.trim() === "" || !(pMm >= 0) || !(pL >= 0)) {
      toastError("Enter the depth in mm and the litres at that depth.");
      return;
    }
    // A deeper dip is always more fuel.
    if (
      sorted.some(
        (p) => (p.mm < pMm && p.litres > pL) || (p.mm > pMm && p.litres < pL),
      )
    ) {
      toastError(
        "This does not fit the chart: a deeper dip must be more litres.",
      );
      return;
    }
    // One litre figure per depth: re-entering a depth corrects it.
    setPoints((prev) => [
      ...(prev || []).filter(
        (p) => p.mm !== pMm || (p.tank || "Main tank") !== tank,
      ),
      { tank, mm: pMm, litres: pL },
    ]);
    setMm("");
    setLitres("");
  };

  // By value: the list is shown sorted, so a row index is not a stored index.
  const removePoint = (point: ChartPoint) =>
    setPoints((prev) =>
      (prev || []).filter(
        (p) =>
          p.mm !== point.mm ||
          p.litres !== point.litres ||
          (p.tank || "Main tank") !== tank,
      ),
    );

  const lookup = useMemo(() => {
    const q = Number(query);
    if (query.trim() === "" || !(q >= 0)) return null;
    // No chart: the tank's size gives a good estimate.
    if (sorted.length < 2)
      return shape && q <= shape.diameterMm
        ? dipToVolume(q, shape.diameterMm, shape.capacity)
        : null;
    // Beyond the chart nothing is known; the nearest figure would be wrong.
    if (q < sorted[0].mm || q > sorted[sorted.length - 1].mm) return null;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (q >= a.mm && q <= b.mm) {
        const t = (q - a.mm) / (b.mm - a.mm);
        return a.litres + t * (b.litres - a.litres);
      }
    }
    return null;
  }, [query, sorted, shape]);

  const saveReading = () => {
    if (lookup === null || !fuel) return;
    const id = fuelId(fuel);
    const expected = book[id]?.litres ?? 0;
    const measured = Math.round(lookup);
    setTyped((prev) => [
      {
        id: `tr_${Date.now()}`,
        fuelType: id,
        label: getFuelLabel(fuel),
        date: new Date().toISOString(),
        measuredLevel: measured,
        expectedLevel: expected,
        ...classifyReading(measured, expected),
        source: `dip ${query} mm, ${tank}`,
      },
      ...(prev || []),
    ]);
    toastSuccess(`${measured.toLocaleString()} L saved in Tank Monitor.`);
    setQuery("");
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <h3 className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white flex items-center gap-2">
        <Droplet size={16} /> Dip-to-Litres Calculator
      </h3>
      <p className="text-xs text-gray-500 mb-3">
        Maintain the tank dip chart; enter a dipstick reading to get litres
        instantly (linear interpolation between chart points).
      </p>

      <label className="mb-4 block text-sm">
        Tank
        <select
          value={tank}
          onChange={(e) => setChosen(e.target.value)}
          className="mt-1 block w-full max-w-sm rounded border px-2 py-2 text-sm dark:border-gray-600 dark:bg-gray-700"
        >
          {(names.includes(tank) ? names : [tank, ...names]).map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Chart points (mm → litres)
          </h4>
          <div className="flex gap-2 mb-2">
            <input
              value={mm}
              onChange={(e) => setMm(e.target.value)}
              type="number"
              placeholder="mm"
              className="w-24 rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
            />
            <input
              value={litres}
              onChange={(e) => setLitres(e.target.value)}
              type="number"
              placeholder="litres"
              className="w-28 rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
            />
            <button
              onClick={addPoint}
              className="bg-amber-500 text-gray-900 rounded px-2 py-1.5 text-sm font-medium fp-icon-only"
              title="Add"
              aria-label="Add"
            >
              <Plus size={14} />
            </button>
          </div>
          <div className="space-y-1 max-h-40 overflow-y-auto">
            {sorted.length === 0 ? (
              <p className="text-xs text-gray-500">
                No chart points yet — add at least two (e.g. 0 mm = 0 L, 1000 mm
                = 10,000 L).
              </p>
            ) : (
              sorted.map((p, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between text-sm bg-gray-50 dark:bg-gray-700/60 rounded px-2 py-1"
                >
                  <span>
                    {p.mm} mm → {p.litres.toLocaleString()} L
                  </span>
                  <button
                    aria-label={`Remove ${p.mm} mm`}
                    onClick={() => removePoint(p)}
                    className="text-red-500 hover:text-red-600"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div>
          <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Quick dip lookup
          </h4>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            type="number"
            placeholder="Dip reading (mm)"
            className="w-full rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
          />
          <div className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 p-4 text-center">
            {lookup === null ? (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {query.trim() === ""
                  ? "Enter a dip reading"
                  : sorted.length < 2
                    ? "Add at least two chart points, or the size of this tank under Calibration"
                    : `The chart runs from ${sorted[0].mm} to ${sorted[sorted.length - 1].mm} mm`}
              </p>
            ) : (
              <>
                <p className="text-2xl font-bold text-amber-600 dark:text-amber-300">
                  {lookup.toLocaleString(undefined, {
                    maximumFractionDigits: 1,
                  })}{" "}
                  L
                </p>
                <p className="text-xs text-gray-500">
                  at {Number(query).toLocaleString()} mm
                  {sorted.length < 2 && ", worked out from the tank's size"}
                </p>
                {fuel && (
                  <button
                    type="button"
                    className="btn btn-outline mt-3"
                    onClick={saveReading}
                  >
                    Save as tank reading
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
