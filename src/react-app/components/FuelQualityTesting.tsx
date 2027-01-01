import { useMemo, useRef, useState } from "react";
import {
  Beaker,
  Camera,
  CheckCircle2,
  FileText,
  FlaskConical,
  Loader2,
  Plus,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { getFuelLabel } from "@/react-app/config/pricing";
import { todayLocalISO } from "@/react-app/lib/dates";
import { parseInputNumber } from "@/react-app/utils/inputUtils";
import {
  judgeTest,
  qualityLimits,
  readCertificate,
  type QualityDraft,
  type QualityLimits,
  type QualityTest,
} from "@/react-app/lib/fuel-quality";
import {
  navigateToTab,
  type FuelPricePrefill,
} from "@/react-app/lib/mpesa-integration-service";

type Form = Record<
  | "date"
  | "fuelType"
  | "batchNumber"
  | "supplier"
  | "density"
  | "temperature"
  | "waterContent"
  | "sulfurContent"
  | "flashPoint"
  | "color"
  | "testedBy"
  | "notes",
  string
> & {
  appearance: QualityTest["appearance"];
  verdict: QualityTest["verdict"];
};

const emptyForm = (fuelType: string): Form => ({
  date: todayLocalISO(),
  fuelType,
  batchNumber: "",
  supplier: "",
  density: "",
  temperature: "",
  waterContent: "",
  sulfurContent: "",
  flashPoint: "",
  color: "",
  testedBy: "",
  notes: "",
  appearance: "clear",
  verdict: null,
});

const shown = (v: number | null | undefined) => (v ? String(v) : "—");

function limitLines(l: QualityLimits | null): string[] {
  if (!l) return ["No limits stored. Compare with the certificate."];
  return [
    `Density: ${l.densityMin}-${l.densityMax} kg/m³`,
    `Sulphur: max ${l.sulfurMax} ppm`,
    l.waterMax ? `Water: max ${l.waterMax} ppm` : "",
    l.flashMin ? `Flash point: min ${l.flashMin} °C` : "",
  ].filter(Boolean);
}

const INPUT =
  "mt-1 w-full px-3 py-2 border rounded-lg text-sm dark:bg-gray-700 dark:text-white";

export default function FuelQualityTesting() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  // The same fuel list as the rest of the app.
  const fuelTypeApi = useStationFuelTypes(stationId);
  const fuels = fuelTypeApi.activeFuelTypes.map((ft) => ({
    code: ft.code || ft.name,
    label: ft.name,
  }));
  const fuelName = (raw: string) =>
    fuelTypeApi.findFuelType(raw)?.name || getFuelLabel(raw) || raw;
  const { data, setData } = useCloudKV<QualityTest[]>(
    "fuel_quality_tests",
    stationId,
    [],
  );
  const tests = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const judged = tests.map((t) => ({
    ...t,
    ...judgeTest(t, fuelName(t.fuelType || "")),
  }));
  const passed = judged.filter((t) => t.passed).length;

  const [form, setForm] = useState<Form | null>(null);
  const [check, setCheck] = useState<string[]>([]);
  const [waiting, setWaiting] = useState<QualityDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setCheck((c) => c.filter((k) => k !== key));
  };

  const openDraft = (d: QualityDraft) => {
    const fuel = d.fuelType ? fuelTypeApi.findFuelType(d.fuelType) : undefined;
    const str = (n: number | null) => (n === null ? "" : String(n));
    const doubts = new Set(d.check);
    if (!fuel) doubts.add("fuelType");
    if (!d.date) doubts.add("date");
    if (d.density === null) doubts.add("density");
    setForm({
      date: d.date,
      fuelType: fuel ? fuel.code || fuel.name : "",
      batchNumber: d.batchNumber,
      supplier: d.supplier,
      density: str(d.density),
      temperature: str(d.temperature),
      waterContent: str(d.waterContent),
      sulfurContent: str(d.sulfurContent),
      flashPoint: str(d.flashPoint),
      color: d.color,
      testedBy: d.testedBy,
      notes: d.notes,
      appearance: d.appearance,
      verdict: d.verdict ?? null,
    });
    setCheck([...doubts]);
    return fuel;
  };

  const read = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await readCertificate(file);
      const [first, ...rest] = result.drafts;
      if (!first) {
        setForm((f) => f ?? emptyForm(fuels[0]?.code || ""));
        setError(
          "No test results could be read from this file. Try a sharper photo of the results table, or type them in below.",
        );
        return;
      }
      const fuel = openDraft(first);
      setWaiting(rest);
      setMessage(
        [
          result.onDevice
            ? "Read on this device without the AI reader, so check every number against the paper."
            : "Read from your file. Compare the numbers with the paper, then save.",
          first.fuelType && !fuel
            ? `The paper says "${first.fuelType}", which is not in your fuel list. Choose the fuel.`
            : "",
          rest.length
            ? `The paper has ${rest.length + 1} samples. The next one opens when you save this one.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (e) {
      setError(
        `The file could not be read. ${e instanceof Error ? e.message : ""}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setForm(null);
    setCheck([]);
    setWaiting([]);
    setMessage("");
    setError("");
  };

  const save = () => {
    if (!form) return;
    const number = (v: string) => parseInputNumber(v.replace(/,/g, ""));
    const density = number(form.density);
    const missing = [
      !form.date && "date",
      !form.fuelType && "fuel",
      !form.batchNumber.trim() && "batch number",
      !(density && density > 0) && "density",
    ].filter(Boolean);
    if (missing.length) {
      setError(`Please fill in: ${missing.join(", ")}.`);
      return;
    }
    const base: QualityTest = {
      ...form,
      id: `qt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      batchNumber: form.batchNumber.trim(),
      density,
      temperature: number(form.temperature),
      waterContent: number(form.waterContent),
      sulfurContent: number(form.sulfurContent),
      flashPoint: number(form.flashPoint),
      passed: false,
    };
    const test = {
      ...base,
      passed: judgeTest(base, fuelName(base.fuelType)).passed,
    };
    setData((prev) => [test, ...(Array.isArray(prev) ? prev : [])]);
    const [next, ...rest] = waiting;
    if (next) {
      openDraft(next);
      setWaiting(rest);
      setError("");
      setMessage("Saved. This is the next sample on the same paper.");
    } else close();
  };

  const field = (
    key: Exclude<keyof Form, "appearance" | "verdict">,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <label className="block text-xs text-gray-600 dark:text-gray-300">
      {label}
      {check.includes(key) && (
        <span className="ml-1 text-amber-600">check this</span>
      )}
      <input
        {...props}
        value={form?.[key] ?? ""}
        onChange={(e) => set(key, e.target.value)}
        className={`${INPUT} ${check.includes(key) ? "border-amber-500" : "dark:border-gray-600"}`}
      />
    </label>
  );
  const decimal = { inputMode: "decimal" as const };
  const button =
    "px-4 py-2.5 rounded-xl text-sm font-medium flex items-center gap-2 disabled:opacity-50";

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="p-2.5 bg-teal-100 dark:bg-teal-900/30 rounded-xl">
          <FlaskConical
            size={24}
            className="text-teal-600 dark:text-teal-400"
          />
        </div>
        <div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white">
            Fuel Quality Testing
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Record fuel tests, or read them from a certificate
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          ["Total tests", judged.length, "text-gray-900 dark:text-white"],
          ["Passed", passed, "text-green-600 dark:text-green-400"],
          ["Failed", judged.length - passed, "text-red-600 dark:text-red-400"],
        ].map(([label, n, color]) => (
          <div
            key={label}
            className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700"
          >
            <p className="text-xs text-gray-500">{label}</p>
            <p className={`text-2xl font-bold ${color}`}>{n}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => camera.current?.click()}
          disabled={busy}
          className={`${button} bg-teal-600 hover:bg-teal-700 text-white`}
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <Camera size={16} />
          )}
          {busy ? "Reading…" : "Photograph certificate"}
        </button>
        <button
          onClick={() => picker.current?.click()}
          disabled={busy}
          className={`${button} border border-teal-600 text-teal-700 dark:text-teal-300`}
        >
          <Upload size={16} /> Upload photo or PDF
        </button>
        <button
          onClick={() => {
            close();
            setForm(emptyForm(fuels[0]?.code || ""));
          }}
          disabled={busy}
          className={`${button} border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200`}
        >
          <Plus size={16} /> Type it in
        </button>
        <input
          ref={camera}
          type="file"
          data-intake="quality"
          accept="image/*"
          capture="environment"
          className="hidden"
          aria-label="Photograph certificate"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <input
          ref={picker}
          type="file"
          data-intake="quality"
          accept="image/*,application/pdf"
          className="hidden"
          aria-label="Upload photo or PDF"
          data-testid="quality-file"
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {error && (
        <p
          role="alert"
          className="text-sm text-red-600 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2"
        >
          {error}
        </p>
      )}
      {message && (
        <p
          role="status"
          className="text-sm text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-lg px-3 py-2"
        >
          {message}
        </p>
      )}

      {form && (
        <div className="bg-white dark:bg-gray-800 rounded-xl p-5 border border-gray-200 dark:border-gray-700 shadow-lg">
          <h3 className="text-sm font-semibold dark:text-white mb-3">
            New quality test
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {field("date", "Date *", { type: "date" })}
            <label className="block text-xs text-gray-600 dark:text-gray-300">
              Fuel *
              {check.includes("fuelType") && (
                <span className="ml-1 text-amber-600">check this</span>
              )}
              <button
                type="button"
                onClick={() =>
                  navigateToTab("fueltypes", {
                    view: "fueltypes",
                  } as FuelPricePrefill)
                }
                className="ml-2 text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Edit fuel types
              </button>
              <select
                value={form.fuelType}
                onChange={(e) => set("fuelType", e.target.value)}
                className={`${INPUT} ${check.includes("fuelType") ? "border-amber-500" : "dark:border-gray-600"}`}
              >
                <option value="">Choose the fuel</option>
                {fuels.map((ft) => (
                  <option key={ft.code} value={ft.code}>
                    {ft.label} ({ft.code})
                  </option>
                ))}
              </select>
            </label>
            {field("batchNumber", "Batch or certificate number *")}
            {field("supplier", "Supplier")}
            {field("density", "Density (kg/m³) *", decimal)}
            {field("temperature", "Temperature (°C)", decimal)}
            {field("waterContent", "Water content (ppm)", decimal)}
            {field("sulfurContent", "Sulphur content (ppm)", decimal)}
            {field("flashPoint", "Flash point (°C)", decimal)}
            <label className="block text-xs text-gray-600 dark:text-gray-300">
              Appearance
              <select
                value={form.appearance}
                onChange={(e) =>
                  set("appearance", e.target.value as Form["appearance"])
                }
                className={`${INPUT} dark:border-gray-600`}
              >
                <option value="clear">Clear</option>
                <option value="hazy">Hazy</option>
                <option value="cloudy">Cloudy</option>
              </select>
            </label>
            {field("color", "Colour")}
            {field("testedBy", "Tested by")}
            {field("notes", "Notes")}
          </div>
          {form.verdict && (
            <p className="mt-3 text-xs text-gray-600 dark:text-gray-300">
              The certificate says this sample{" "}
              {form.verdict === "pass" ? "passed" : "failed"}.
            </p>
          )}
          <p className="mt-2 text-xs text-gray-500">
            Leave a field empty when it was not tested.
          </p>
          <div className="flex gap-2 mt-3">
            <button
              onClick={save}
              className="px-4 py-2 bg-teal-600 text-white rounded-lg text-sm font-medium"
            >
              Save Test
            </button>
            <button
              onClick={close}
              className="px-4 py-2 bg-gray-200 dark:bg-gray-700 rounded-lg text-sm dark:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {fuels.length > 0 && (
        <div className="bg-blue-50 dark:bg-blue-900/10 rounded-xl p-4 border border-blue-200 dark:border-blue-800">
          <h3 className="text-sm font-semibold text-blue-900 dark:text-blue-200 mb-2 flex items-center gap-2">
            <FileText size={14} /> Limits used for pass or fail
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs text-blue-700 dark:text-blue-400">
            {fuels.map((ft) => (
              <div key={ft.code}>
                <p className="font-medium text-blue-800 dark:text-blue-300">
                  {ft.label}
                </p>
                {limitLines(
                  qualityLimits(ft.code) ?? qualityLimits(ft.label),
                ).map((l) => (
                  <p key={l}>{l}</p>
                ))}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-blue-700/80 dark:text-blue-400/80">
            From the East African Standards EAS 158 and EAS 177. Sulphur uses
            Kenya&apos;s temporary 50 ppm limit; the normal limit is 10 ppm.
          </p>
        </div>
      )}

      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
        {judged.length === 0 ? (
          <div className="text-center py-8 text-gray-400">
            <Beaker className="w-12 h-12 mx-auto mb-2 opacity-50" />
            <p className="text-sm">No quality tests recorded yet</p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-gray-50 dark:bg-gray-700 z-10">
                <tr className="border-b border-gray-200 dark:border-gray-700 text-left">
                  <th className="px-3 py-2">Result</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Fuel</th>
                  <th className="px-3 py-2">Batch</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="text-right px-3 py-2">Density</th>
                  <th className="text-right px-3 py-2">Water</th>
                  <th className="text-right px-3 py-2">Sulphur</th>
                  <th className="text-right px-3 py-2">Flash</th>
                  <th className="px-3 py-2" aria-label="Delete" />
                </tr>
              </thead>
              <tbody>
                {judged.map((t) => (
                  <tr
                    key={t.id}
                    className="border-b border-gray-100 dark:border-gray-700/50 dark:text-white"
                  >
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex items-center gap-1 ${t.passed ? "text-green-600" : "text-red-500"}`}
                      >
                        {t.passed ? (
                          <CheckCircle2 size={14} />
                        ) : (
                          <XCircle size={14} />
                        )}
                        {t.passed ? "Pass" : "Fail"}
                      </span>
                      {t.problems.map((p) => (
                        <p key={p} className="text-red-500 min-w-[10rem]">
                          {p}
                        </p>
                      ))}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{t.date}</td>
                    <td className="px-3 py-2">{fuelName(t.fuelType || "")}</td>
                    <td className="px-3 py-2 font-medium">{t.batchNumber}</td>
                    <td className="px-3 py-2">{t.supplier || "—"}</td>
                    <td className="px-3 py-2 text-right">{shown(t.density)}</td>
                    <td className="px-3 py-2 text-right">
                      {shown(t.waterContent)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {shown(t.sulfurContent)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {shown(t.flashPoint)}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => {
                          if (window.confirm(`Delete test ${t.batchNumber}?`))
                            setData((prev) =>
                              prev.filter((x) => x.id !== t.id),
                            );
                        }}
                        aria-label={`Delete test ${t.batchNumber}`}
                        className="p-1.5 text-red-400 hover:text-red-500"
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
