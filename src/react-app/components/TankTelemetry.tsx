/* TankTelemetry — ingest ATG/telematics (GPS/ATG) payload into TankMonitor readings.
 * Reverse-engineered from telematicsafrica/karooooo/fama/Sicuro etc. — the
 * telematics vector for tank probes. Currently client-side ingest (paste
 * JSON in the shape an ATG/GPS gateway emits). The readings persist in the
 * shared `tank_readings` cloud list (same as TankMonitor) — components
 * cross-link (this is not a new duplicate widget but an ingest front).
 */
import { useMemo, useRef, useState } from "react";
import { useTankReadings } from "@/react-app/hooks/useTankReadings";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Download,
  Fuel,
  Plus,
  Trash2,
  Upload,
  Wifi,
} from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getFuelLabel, normalizeFuelType } from "@/react-app/config/pricing";
import {
  CLOUD_KEYS,
  classifyReading,
  downloadCsv,
  type TankReading,
} from "@/react-app/lib/forecourt-features";
import { toastSuccess, toastError } from "@/react-app/lib/toast";

interface TelemetryReading extends TankReading {
  source: string;
}

// Shown as an example only: loading it used to put made-up levels in the book.
const SAMPLE = `[
  {"product": "Super Petrol", "level_liters": 4320.5, "temperature": 22.4, "water_mm": 0.8},
  {"product": "Diesel", "level_liters": 2500, "temperature": 23.1, "water_mm": 5.2}
]`;

/** A table with a heading row, as gauges export it. */
function fromCsv(raw: string): Array<Record<string, string>> | null {
  const rows = raw
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(/[;\t,]/).map((c) => c.trim().replace(/^"|"$/g, "")));
  const head = (rows[0] || []).map((h) => h.toLowerCase());
  const at = (re: RegExp) => head.findIndex((h) => re.test(h));
  const cols = {
    product: at(/product|fuel|grade|tank/),
    level_liters: at(/level|litre|liter|volume/),
    temperature: at(/temp/),
    water_mm: at(/water/),
    timestamp: at(/time|date/),
  };
  if (rows.length < 2 || cols.product < 0 || cols.level_liters < 0) return null;
  return rows.slice(1).map((r) =>
    Object.fromEntries(
      Object.entries(cols)
        .filter(([, i]) => i >= 0 && r[i])
        .map(([k, i]) => [k, r[i]]),
    ),
  );
}

const SOURCE_LABEL = "telemetry-ingest";

export default function TankTelemetry() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: readings, setData: setReadings } = useCloudKV<
    TelemetryReading[]
  >(CLOUD_KEYS.tankReadings, stationId, []);
  const { book } = useTankReadings(stationId);
  const file = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(true);
  const [payload, setPayload] = useState("");
  const [busy, setBusy] = useState(false);

  const ingested = useMemo(
    () =>
      (readings as TelemetryReading[]).filter((r) => r.source === SOURCE_LABEL),
    [readings],
  );

  const parsePayload = (raw: string): TelemetryReading[] => {
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      obj = fromCsv(raw);
      if (!obj)
        throw new Error(
          "This is neither JSON nor a table with a fuel and a level column.",
        );
    }
    const list = Array.isArray(obj) ? obj : [obj];
    const out: TelemetryReading[] = [];
    for (const item of list as unknown[]) {
      const r = item as Record<string, unknown> | null;
      if (!r) continue;
      const productRaw =
        (r.product as string) || (r.fuelType as string) || null;
      const measuredRaw =
        r.level_liters ?? r.level ?? r.measuredLevel ?? r.value ?? null;
      const tempRaw = r.temperature ?? r.temp_c ?? r.temp ?? undefined;
      const waterRaw = r.water_mm ?? r.water ?? undefined;
      const expectedRaw = r.expected ?? r.expectedLevel ?? undefined;
      if (!productRaw) continue;
      const measured = Number(measuredRaw);
      if (!Number.isFinite(measured) || measured < 0) continue;
      const canonical =
        normalizeFuelType(String(productRaw)) || String(productRaw);
      const at = new Date(
        String(r.timestamp ?? r.date ?? r.time ?? new Date().toISOString()),
      );
      const when = Number.isNaN(at.getTime()) ? new Date() : at;
      // Without a level from the gauge, a fresh reading is compared with the
      // book. An old one has no book level to compare with.
      const fresh = Date.now() - when.getTime() < 12 * 3600_000;
      const expected =
        expectedRaw != null && Number.isFinite(Number(expectedRaw))
          ? Number(expectedRaw)
          : fresh
            ? (book[canonical]?.litres ?? 0)
            : 0;
      const water =
        waterRaw !== undefined && waterRaw !== null
          ? Number(waterRaw)
          : undefined;
      const temp =
        tempRaw !== undefined && tempRaw !== null ? Number(tempRaw) : undefined;
      const cls = classifyReading(measured, expected, water);
      const reading: TelemetryReading = {
        id: `tel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${out.length}`,
        fuelType: canonical,
        label: getFuelLabel(String(productRaw)),
        date: when.toISOString(),
        measuredLevel: measured,
        temperature: temp,
        waterMm: water,
        expectedLevel: expected,
        variance: cls.variance,
        variancePct: cls.variancePct,
        status: cls.status,
        source: SOURCE_LABEL,
      };
      out.push(reading);
    }
    return out;
  };

  const handleIngest = () => {
    if (!payload.trim()) {
      toastError("Paste a telemetry JSON payload first.");
      return;
    }
    setBusy(true);
    try {
      const parsed = parsePayload(payload);
      if (parsed.length === 0) {
        toastError("No usable readings found in the payload.");
        return;
      }
      // The same export pasted twice is not two readings.
      const known = new Set(
        readings.map((r) => `${r.fuelType}|${r.date}|${r.measuredLevel}`),
      );
      const fresh = parsed.filter(
        (r) => !known.has(`${r.fuelType}|${r.date}|${r.measuredLevel}`),
      );
      if (!fresh.length) {
        toastError("These readings are saved already.");
        return;
      }
      setReadings((prev) =>
        [...fresh, ...(prev as TelemetryReading[])].slice(0, 1000),
      );
      toastSuccess(
        `${fresh.length} reading${fresh.length === 1 ? "" : "s"} added to Tank Monitor.`,
      );
      setPayload("");
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Ingest failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = (id: string) => {
    setReadings((prev) =>
      (prev as TelemetryReading[]).filter((r) => r.id !== id),
    );
    toastSuccess("Telemetry reading deleted.");
  };

  const exportCsv = () => {
    downloadCsv("tank-telemetry.csv", [
      [
        "Date",
        "Fuel",
        "Measured (L)",
        "Expected (L)",
        "Variance %",
        "Temp °C",
        "Water mm",
        "Status",
        "Source",
      ],
      ...ingested.map((r) => [
        r.date,
        r.label,
        r.measuredLevel,
        r.expectedLevel,
        r.variancePct.toFixed(2),
        r.temperature ?? "",
        r.waterMm ?? "",
        r.status,
        SOURCE_LABEL,
      ]),
    ]);
  };

  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Fuel className="w-5 h-5 text-amber-500" />
          <div>
            <h3 className="font-bold text-gray-900 dark:text-gray-900 dark:text-white">
              Telemetry Ingest (ATG / GPS telematics)
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Paste or choose an export of your automatic tank gauge, JSON or
              CSV, to update the tank levels.
            </p>
          </div>
        </div>
        <button
          onClick={() => setOpen((v) => !v)}
          className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          {open ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>
      </div>

      {open && (
        <>
          <div className="flex items-start gap-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-3 text-xs text-blue-800 dark:text-blue-300">
            <Wifi className="w-4 h-4 mt-0.5 shrink-0" />
            <p>
              Columns or fields that are read: product, level_liters,
              temperature, water_mm, timestamp and, if your gauge gives it,
              expected.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => file.current?.click()}
            >
              <Upload className="w-4 h-4" /> Choose file
            </button>
            <input
              ref={file}
              type="file"
              data-intake="off"
              accept=".json,.csv,.txt"
              className="hidden"
              aria-label="Gauge export"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void f.text().then(setPayload);
              }}
            />
            <button
              disabled={busy}
              className="btn btn-primary"
              onClick={handleIngest}
            >
              <Plus className="w-4 h-4" /> Add readings
            </button>
            <button
              className="btn btn-secondary"
              disabled={!ingested.length}
              onClick={exportCsv}
            >
              <Download className="w-4 h-4" /> Export
            </button>
          </div>

          <textarea
            className="w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 p-3 text-xs font-mono focus:ring-2 focus:ring-amber-500 focus:border-transparent"
            rows={7}
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
            placeholder={`Paste ATG/GPS JSON here…\n\n${SAMPLE}`}
          />

          {ingested.length > 0 ? (
            <div>
              <p className="text-xs text-gray-500">
                {ingested.length} ingested telemetry reading(
                {ingested.length === 1 ? "" : "s"})
              </p>
              <ul className="mt-2 space-y-2">
                {ingested.map((r) => (
                  <li
                    key={r.id}
                    className="rounded border border-gray-200 dark:border-gray-700 p-2 text-sm flex flex-wrap gap-2 items-center"
                  >
                    <span className="font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                      {r.label}
                    </span>
                    <span className="text-gray-600 dark:text-gray-300">
                      at {r.measuredLevel.toLocaleString()} L{" "}
                      {r.expectedLevel
                        ? `(expected ${r.expectedLevel.toLocaleString()})`
                        : ""}
                    </span>
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        r.status === "ok"
                          ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                          : r.status === "water"
                            ? "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
                            : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"
                      }`}
                    >
                      {r.status === "ok" ? "OK" : "ALERT"}
                    </span>
                    {(r.status === "water" || r.status === "variance") && (
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                    )}
                    <button
                      onClick={() => handleDelete(r.id)}
                      className="text-rose-500 hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded border border-dashed p-4 text-center text-xs text-gray-500">
              <CloudOff className="w-6 h-6 mx-auto mb-2 text-gray-400" />
              No gauge readings yet.
            </div>
          )}
        </>
      )}
    </div>
  );
}
