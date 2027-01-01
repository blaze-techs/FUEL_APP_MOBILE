/* MeterProvingLog — dispenser proving/calibration verification register
 * (Livetrac/metrology-style): attendants prove a nozzle against a proving
 * container (e.g. 20 L), record actual vs expected dispensed, and the log
 * computes drift % — pass if within ±0.5%.
 */
import { Download, FlaskConical, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { stationNozzles, title } from "@/react-app/lib/shift-close";
import { toastError } from "@/react-app/lib/toast";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { emitFeatureEvent } from "@/react-app/lib/feature-events";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";

interface ProvingEntry {
  id: string;
  date: string;
  nozzle: string;
  targetLitres: number;
  actualLitres: number;
  driftPct: number;
  passed: boolean;
}

export default function MeterProvingLog() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: entries, setData: setEntries } = useCloudKV<ProvingEntry[]>(
    "meter_proving_log",
    stationId,
    [],
  );
  const [nozzle, setNozzle] = useState("");
  const [target, setTarget] = useState("20");
  const [actual, setActual] = useState("");

  const addEntry = () => {
    const t = Number(target);
    const a = Number(actual);
    if (!nozzle.trim() || !(t > 0) || !(a > 0)) {
      toastError(
        "Enter the nozzle, the target litres and the litres measured.",
      );
      return;
    }
    if (Math.abs(a - t) > t * 0.2) {
      toastError("That is more than 20% off the target. Check the figures.");
      return;
    }
    const driftPct = ((a - t) / t) * 100;
    const passed = Math.abs(driftPct) <= 0.5;
    const entry: ProvingEntry = {
      id: `mp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: todayLocalISO(),
      nozzle: nozzle.trim(),
      targetLitres: t,
      actualLitres: a,
      driftPct,
      passed,
    };
    setEntries((prev) => [...(prev || []), entry]);
    emitFeatureEvent({
      type: passed ? "meter-proving.pass" : "meter-proving.fail",
      payload: { nozzle: entry.nozzle, driftPct },
    });
    setNozzle("");
    setActual("");
  };

  const { state } = useFuel();
  const nozzles = useMemo(
    () =>
      stationNozzles(state.salesHistory, "9999-12-31_Night").map(
        (n) => `No.${n.no} ${title(n.fuel)}`,
      ),
    [state.salesHistory],
  );
  // The latest check of each nozzle decides.
  const due = useMemo(() => {
    const last = new Map<string, ProvingEntry>();
    for (const e of entries || []) last.set(e.nozzle, e);
    const old = new Date();
    old.setMonth(old.getMonth() - 6);
    return [...last.values()]
      .filter((e) => !e.passed || e.date < localDateISO(old))
      .map((e) => e.nozzle);
  }, [entries]);
  const passCount = (entries || []).filter((e) => e.passed).length;

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <h3 className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white flex items-center gap-2">
        <FlaskConical size={16} /> Meter Proving Log
      </h3>
      <p className="text-xs text-gray-500 mb-3">
        Dispenser proving checks vs a proving container. Pass = within ±0.5%
        drift. {entries?.length || 0} checks, {passCount} passed.
      </p>
      {due.length > 0 && (
        <p className="mb-3 text-xs text-amber-800 dark:text-amber-200">
          Failed at the last check, or not checked for 6 months:{" "}
          {due.join(", ")}.
        </p>
      )}
      <datalist id="proving-nozzles">
        {nozzles.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <div className="flex flex-wrap gap-2 mb-3">
        <input
          value={nozzle}
          onChange={(e) => setNozzle(e.target.value)}
          list="proving-nozzles"
          aria-label="Nozzle"
          placeholder="Nozzle, such as No.2 Petrol"
          className="w-40 rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
        />
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          type="number"
          placeholder="Target L"
          className="w-24 rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
        />
        <input
          value={actual}
          onChange={(e) => setActual(e.target.value)}
          type="number"
          placeholder="Actual L"
          className="w-24 rounded border px-2 py-1.5 text-sm dark:bg-gray-700 dark:border-gray-600"
        />
        <button
          onClick={addEntry}
          className="flex items-center gap-1 bg-amber-500 text-gray-900 rounded px-3 py-1.5 text-sm font-medium"
        >
          <Plus size={14} /> Log check
        </button>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!entries?.length}
          onClick={() =>
            downloadCsv(`meter-proving-${todayLocalISO()}.csv`, [
              ["Date", "Nozzle", "Target L", "Measured L", "Drift %", "Result"],
              ...(entries || []).map((e) => [
                e.date,
                e.nozzle,
                e.targetLitres,
                e.actualLitres,
                e.driftPct.toFixed(2),
                e.passed ? "Pass" : "Fail",
              ]),
            ])
          }
        >
          <Download size={14} /> Export
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500 border-b dark:border-gray-700">
              <th className="py-2">Date</th>
              <th>Nozzle</th>
              <th className="text-right">Target</th>
              <th className="text-right">Actual</th>
              <th className="text-right">Drift</th>
              <th className="text-right">Result</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(entries || []).length === 0 ? (
              <tr>
                <td colSpan={7} className="py-3 text-center text-gray-500">
                  No proving checks logged yet.
                </td>
              </tr>
            ) : (
              [...(entries || [])]
                .reverse()
                .slice(0, 40)
                .map((e) => (
                  <tr
                    key={e.id}
                    className="border-b border-gray-100 dark:border-gray-700/60"
                  >
                    <td className="py-1.5">{e.date}</td>
                    <td className="font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                      {e.nozzle}
                    </td>
                    <td className="text-right">{e.targetLitres} L</td>
                    <td className="text-right">{e.actualLitres} L</td>
                    <td
                      className={`text-right font-medium ${e.passed ? "text-emerald-600" : "text-red-600"}`}
                    >
                      {e.driftPct > 0 ? "+" : ""}
                      {e.driftPct.toFixed(2)}% (
                      {Math.round((e.actualLitres - e.targetLitres) * 1000)} ml)
                    </td>
                    <td className="text-right">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-medium ${e.passed ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}
                      >
                        {e.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        aria-label={`Delete check of ${e.nozzle}`}
                        className="p-2 text-red-600 dark:text-red-400"
                        onClick={() =>
                          window.confirm(`Delete the check of ${e.nozzle}?`) &&
                          setEntries((prev) =>
                            (prev || []).filter((x) => x.id !== e.id),
                          )
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
