/* What each worker did in a period, worked out from the shift plan and the
 * saved sales, against a target. Targets are kept in `attendant_kpi`. */
import { Award, Download } from "lucide-react";
import { useMemo, useState } from "react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { workerResults } from "@/react-app/lib/team";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface Kpi {
  id: string;
  employeeId: string;
  label: string;
  actual: number;
  target: number;
  unit: string;
  period: string;
}
/** The one target that holds for everybody, per shift on a pump. */
const TARGET_ID = "target_litres_per_shift";

export default function ResultsView({
  book,
  currency,
}: {
  book: ReturnType<typeof useStaff>;
  currency: string;
}) {
  const { state } = useFuel();
  const { period, from, to, setPeriod } = useReportPeriod();
  const { data: kpis, setData: setKpis } = useCloudKV<Kpi[]>(
    "attendant_kpi",
    book.stationId,
    [],
  );
  const list = Array.isArray(kpis) ? kpis.filter(Boolean) : [];
  const target = Number(list.find((k) => k.id === TARGET_ID)?.target) || 0;
  const [typed, setTyped] = useState<string | null>(null);
  const rows = useMemo(
    () => workerResults(book.shifts, state.salesHistory, from, to),
    [book.shifts, state.salesHistory, from, to],
  );
  const older = list.filter((k) => k.id !== TARGET_ID);
  const nameOf = (id: string) =>
    book.workers.find((w) => w.id === id)?.name || id;
  const best = rows.find((r) => r.amount > 0);
  const sum = (f: (r: (typeof rows)[number]) => number) =>
    rows.reduce((s, r) => s + f(r), 0);
  const perShift = (r: (typeof rows)[number]) =>
    r.worked ? r.litres / r.worked : 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <PeriodPicker value={period} onChange={setPeriod} />
        <Field label="Target, litres in a shift" className="w-48">
          <input
            inputMode="numeric"
            className={inputClass}
            value={typed ?? (target || "")}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={() => {
              if (typed === null) return;
              const n = Math.max(0, Number(typed) || 0);
              setKpis((l) => [
                ...(l || []).filter((k) => k.id !== TARGET_ID),
                {
                  id: TARGET_ID,
                  employeeId: "",
                  label: "Litres in a shift",
                  actual: 0,
                  target: n,
                  unit: "L",
                  period: "",
                },
              ]);
              setTyped(null);
            }}
          />
        </Field>
        <span className="flex-1" />
        <button
          type="button"
          className="btn btn-outline"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(`staff-results-${from}-to-${to}.csv`, [
              [
                "Who",
                "Shifts planned",
                "Worked",
                "Absent",
                "Late",
                "Hours",
                "Litres",
                `Sold (${currency})`,
                "Litres in a shift",
              ],
              ...rows.map((r) => [
                r.name,
                r.planned,
                r.worked,
                r.absent,
                r.late,
                r.hours.toFixed(1),
                r.litres.toFixed(2),
                r.amount.toFixed(2),
                perShift(r).toFixed(1),
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Sold most"
          value={best?.name || "Nobody yet"}
          note={best && `${currency} ${formatNumber(best.amount, 0)}`}
        />
        <Stat label="Hours worked" value={sum((r) => r.hours).toFixed(0)} />
        <Stat
          label="Absent"
          value={sum((r) => r.absent)}
          tone={sum((r) => r.absent) ? "warn" : "good"}
        />
        <Stat
          label="Came late"
          value={sum((r) => r.late)}
          tone={sum((r) => r.late) ? "warn" : "good"}
        />
      </div>
      {rows.length === 0 ? (
        <Empty>
          No shifts in this period. Plan shifts with a pump under Shifts, and
          the sales of that pump show here for the person.
        </Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[42rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                {[
                  "Who",
                  "Shifts",
                  "Absent",
                  "Late",
                  "Hours",
                  "Litres",
                  "Sold",
                  "In a shift",
                ].map((h, i) => (
                  <th
                    key={h}
                    className={`p-2 ${i ? "text-right" : "text-left"}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.name}
                  className="border-b border-gray-100 dark:border-gray-700"
                >
                  <td className="p-2 font-medium">
                    {r.name}
                    {r === best && (
                      <Award
                        size={14}
                        className="ml-1 inline text-amber-600 dark:text-amber-400"
                        aria-label="Sold most"
                      />
                    )}
                  </td>
                  <td className="p-2 text-right">
                    {r.worked} of {r.planned}
                  </td>
                  <td className="p-2 text-right">{r.absent || ""}</td>
                  <td className="p-2 text-right">{r.late || ""}</td>
                  <td className="p-2 text-right">{r.hours.toFixed(1)}</td>
                  <td className="p-2 text-right">
                    {formatNumber(r.litres, 0)}
                  </td>
                  <td className="p-2 text-right">
                    {formatNumber(r.amount, 0)}
                  </td>
                  <td
                    className={`p-2 text-right ${
                      target && r.litres
                        ? perShift(r) >= target
                          ? "font-bold text-emerald-700 dark:text-emerald-400"
                          : "text-amber-800 dark:text-amber-300"
                        : ""
                    }`}
                  >
                    {formatNumber(perShift(r), 0)} L
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Two people on the same pump in one shift share its sales.
      </p>
      {older.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-semibold">
            Written down by hand before ({older.length})
          </summary>
          <ul className="mt-2 divide-y divide-gray-200 dark:divide-gray-700">
            {older.map((k) => (
              <li key={k.id} className="flex items-center gap-2 py-2">
                <span className="flex-1">
                  {k.period}, {nameOf(k.employeeId)}, {k.label}: {k.actual} of{" "}
                  {k.target} {k.unit === "$" ? currency : k.unit}
                </span>
                <button
                  type="button"
                  className="text-red-700 underline dark:text-red-400"
                  onClick={() =>
                    setKpis((l) => (l || []).filter((x) => x.id !== k.id))
                  }
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
