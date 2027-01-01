/* What every nozzle and every attendant sold in a period, from the saved
 * shifts. It used to show the readings of the one shift that was open. */
import { groupKey, rightName } from "@/react-app/lib/names";
import { Download, Fuel, Users } from "lucide-react";
import { useMemo } from "react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { getFuelLabel } from "@/react-app/config/pricing";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { nozzleSales, soldShifts } from "@/react-app/lib/fuel-sales";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface ShiftEntry {
  employeeName?: string;
  name?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  checkIn?: string;
  checkOut?: string;
  status?: string;
  hoursWorked?: number;
  shiftType?: string;
}

const minutes = (t?: string): number | null => {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.getHours() * 60 + d.getMinutes();
};

/** Hours worked; a shift that ends after midnight counts through. */
function hours(s: ShiftEntry): number {
  if (typeof s.hoursWorked === "number") return s.hoursWorked;
  const from = minutes(s.checkIn) ?? minutes(s.startTime);
  const to = minutes(s.checkOut) ?? minutes(s.endTime);
  if (from === null || to === null) return 0;
  return ((to - from + 1440) % 1440) / 60;
}

export default function NozzleAnalysis() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const { period, from, to, setPeriod } = useReportPeriod();
  const { data: rota } = useCloudKV<ShiftEntry[]>(
    "shift_data",
    currentStation?.id,
    [],
  );

  const nozzles = useMemo(
    () => nozzleSales(state.salesHistory, from, to),
    [state.salesHistory, from, to],
  );
  const litres = nozzles.reduce((s, n) => s + n.litres, 0);

  const attendants = useMemo(() => {
    const sold = new Map(
      soldShifts(state.salesHistory, from, to).map((s) => [
        `${s.date}_${s.shift}`,
        s.amount,
      ]),
    );
    const by = new Map<
      string,
      {
        name: string;
        shifts: number;
        hours: number;
        last: string;
        sales: number;
      }
    >();
    for (const s of Array.isArray(rota) ? rota : []) {
      if (!s?.date || s.date < from || s.date > to || s.status === "absent")
        continue;
      const name = rightName("staff", s.employeeName || s.name || "Unassigned");
      const who = groupKey("staff", name);
      const row = by.get(who) || {
        name,
        shifts: 0,
        hours: 0,
        last: "",
        sales: 0,
      };
      const night =
        s.shiftType === "night" || (minutes(s.startTime) ?? 0) >= 17 * 60;
      row.shifts += 1;
      row.hours += hours(s);
      row.sales += sold.get(`${s.date}_${night ? "Night" : "Day"}`) || 0;
      if (s.date > row.last) row.last = s.date;
      by.set(who, row);
    }
    return [...by.values()].sort((a, b) => b.shifts - a.shifts);
  }, [rota, state.salesHistory, from, to]);

  const head = "px-3 py-2 text-left text-xs uppercase";
  const cell = "px-3 py-2";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">Nozzle & Attendant</h3>
        <div className="flex gap-2">
          <PeriodPicker value={period} onChange={setPeriod} />
          <button
            type="button"
            className="btn btn-outline"
            disabled={!nozzles.length && !attendants.length}
            onClick={() =>
              downloadCsv(`nozzles-attendants-${from}-${to}.csv`, [
                ["Nozzle", "Fuel", "Litres", "Amount", "Shifts"],
                ...nozzles.map((n) => [
                  n.name,
                  getFuelLabel(n.fuel),
                  n.litres,
                  n.amount,
                  n.shifts,
                ]),
                [],
                ["Attendant", "Shifts", "Hours", "Station sales", "Last shift"],
                ...attendants.map((a) => [
                  a.name,
                  a.shifts,
                  a.hours.toFixed(2),
                  a.sales.toFixed(2),
                  a.last,
                ]),
              ])
            }
          >
            <Download size={16} /> CSV
          </button>
        </div>
      </div>

      <section className="card">
        <h4 className="mb-3 flex items-center gap-2 font-semibold">
          <Fuel size={16} className="text-amber-500" /> Nozzles
        </h4>
        {nozzles.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            No meter readings are saved for this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className={head}>Nozzle</th>
                  <th className={`${head} text-right`}>Litres</th>
                  <th className={`${head} text-right`}>Amount</th>
                  <th className={`${head} text-right`}>Share</th>
                  <th className={`${head} text-right`}>Shifts</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {nozzles.map((n) => (
                  <tr
                    key={n.id}
                    className="border-b border-gray-100 dark:border-gray-700/50"
                  >
                    <td className={cell}>
                      <span className="font-medium">{n.name}</span>{" "}
                      <span className="text-gray-600 dark:text-gray-300">
                        {getFuelLabel(n.fuel)}
                      </span>
                    </td>
                    <td className={`${cell} text-right`}>
                      {formatNumber(n.litres, 2)}
                    </td>
                    <td className={`${cell} text-right`}>
                      {currency} {formatNumber(n.amount, 2)}
                    </td>
                    <td className={`${cell} text-right`}>
                      {litres ? ((n.litres / litres) * 100).toFixed(1) : "0.0"}%
                    </td>
                    <td className={`${cell} text-right`}>{n.shifts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h4 className="mb-1 flex items-center gap-2 font-semibold">
          <Users size={16} className="text-amber-500" /> Attendants
        </h4>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Station sales is what the whole station sold in the shifts they
          worked.
        </p>
        {attendants.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Nobody is on the rota for this period. Add shifts in Team Manager,
            Shifts.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className={head}>Attendant</th>
                  <th className={`${head} text-right`}>Shifts</th>
                  <th className={`${head} text-right`}>Hours</th>
                  <th className={`${head} text-right`}>Station sales</th>
                  <th className={head}>Last shift</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {attendants.map((a) => (
                  <tr
                    key={a.name}
                    className="border-b border-gray-100 dark:border-gray-700/50"
                  >
                    <td className={`${cell} font-medium`}>{a.name}</td>
                    <td className={`${cell} text-right`}>{a.shifts}</td>
                    <td className={`${cell} text-right`}>
                      {formatNumber(a.hours, 1)}
                    </td>
                    <td className={`${cell} text-right`}>
                      {currency} {formatNumber(a.sales, 2)}
                    </td>
                    <td className={cell}>{a.last}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
