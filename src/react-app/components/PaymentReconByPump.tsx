/* How each shift was paid, and who took the till payments. The shifts come from
 * Sales Record Tracking; only till sales were listed here before. */
import { Banknote, Download, Link2 } from "lucide-react";
import { useMemo } from "react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { soldShifts } from "@/react-app/lib/fuel-sales";
import {
  posPaymentMethod,
  posSaleDate,
  recordDay,
} from "@/react-app/lib/record-fields";
import { formatNumber } from "@/react-app/utils/formatUtils";

const METHODS = ["Cash", "M-PESA", "Card or bank", "On account"] as const;

function method(t: object): (typeof METHODS)[number] {
  const raw = posPaymentMethod(t).toLowerCase();
  if (/m-?pesa/.test(raw)) return "M-PESA";
  if (/card|bank/.test(raw)) return "Card or bank";
  if (/credit|debt|account/.test(raw)) return "On account";
  return "Cash";
}

export default function PaymentReconByPump() {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const currency = getCurrencySymbol();
  const { period, from, to, setPeriod } = useReportPeriod();
  const { data: sales } = useCloudKV<any[]>(
    "pos_transactions",
    currentStation?.id,
    [],
  );

  const shifts = useMemo(
    () =>
      soldShifts(state.salesHistory, from, to)
        .map((s) => ({
          ...s,
          // Without the cash, a shift cannot be checked.
          gap: s.cash === null ? null : s.till + s.cash + s.expenses - s.amount,
        }))
        .reverse(),
    [state.salesHistory, from, to],
  );

  const tills = useMemo(() => {
    const by = new Map<
      string,
      { who: string; count: number; paid: Record<string, number> }
    >();
    for (const t of Array.isArray(sales) ? sales : []) {
      const day = recordDay(posSaleDate(t));
      if (!day || day < from || day > to) continue;
      const pump = t.pump || t.pumpId || t.nozzle;
      const who = [t.attendant || t.cashier || "Not named", pump]
        .filter(Boolean)
        .join(", ");
      const row = by.get(who) || { who, count: 0, paid: {} };
      const m = method(t);
      row.paid[m] = (row.paid[m] || 0) + (Number(t.total) || 0);
      row.count += 1;
      by.set(who, row);
    }
    return [...by.values()].sort((a, b) => b.count - a.count);
  }, [sales, from, to]);

  const fmt = (n: number) => formatNumber(n, 2);
  const th = "px-3 py-2 text-right text-xs uppercase first:text-left";
  const td = "px-3 py-2 text-right first:text-left";

  return (
    <div className="space-y-6" data-ux-surface="payment-reconciliation">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">Payment Reconciliation</h3>
        <div className="flex gap-2">
          <PeriodPicker value={period} onChange={setPeriod} />
          <button
            type="button"
            className="btn btn-outline"
            disabled={!shifts.length && !tills.length}
            onClick={() =>
              downloadCsv(`payments-${from}-${to}.csv`, [
                [
                  "Shift",
                  "Sold",
                  "M-PESA tills",
                  "Cash",
                  "Expenses",
                  "Difference",
                ],
                ...shifts.map((s) => [
                  `${s.date} ${s.shift}`,
                  s.amount,
                  s.till,
                  s.cash ?? "",
                  s.expenses,
                  s.gap === null ? "" : s.gap.toFixed(2),
                ]),
                [],
                ["Till sales by", ...METHODS, "Sales"],
                ...tills.map((t) => [
                  t.who,
                  ...METHODS.map((m) => (t.paid[m] || 0).toFixed(2)),
                  t.count,
                ]),
              ])
            }
          >
            <Download size={16} /> CSV
          </button>
        </div>
      </div>

      <section className="card">
        <h4 className="mb-1 flex items-center gap-2 font-semibold">
          <Banknote size={16} className="text-emerald-600" /> Shifts
        </h4>
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Tills, cash and expenses together should equal what was sold. Below
          zero is money missing.
        </p>
        {shifts.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            No shifts are saved for this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm tabular-nums">
              <thead className="border-b border-gray-200 dark:border-gray-700">
                <tr>
                  {[
                    "Shift",
                    `Sold (${currency})`,
                    "Tills",
                    "Cash",
                    "Expenses",
                    "Difference",
                  ].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shifts.slice(0, 62).map((s) => (
                  <tr
                    key={s.key}
                    className="border-b border-gray-100 dark:border-gray-700/50"
                  >
                    <td className={`${td} whitespace-nowrap font-medium`}>
                      {s.date} {s.shift}
                    </td>
                    <td className={td}>{fmt(s.amount)}</td>
                    <td className={td}>{fmt(s.till)}</td>
                    <td className={td}>
                      {s.cash === null ? "Not entered" : fmt(s.cash)}
                    </td>
                    <td className={td}>{fmt(s.expenses)}</td>
                    <td
                      className={`${td} font-semibold ${s.gap === null ? "" : s.gap < -1 ? "text-red-600" : "text-emerald-600"}`}
                    >
                      {s.gap === null ? "" : fmt(s.gap)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shifts.length > 62 && (
              <p className="mt-2 text-sm">
                The latest 62 of {shifts.length} shifts. The CSV has all.
              </p>
            )}
          </div>
        )}
      </section>

      <section className="card">
        <h4 className="mb-3 flex items-center gap-2 font-semibold">
          <Link2 size={16} className="text-emerald-600" /> Point of Sale, by
          attendant
        </h4>
        {tills.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">
            No Point of Sale payments in this period.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm tabular-nums">
              <thead className="border-b border-gray-200 dark:border-gray-700">
                <tr>
                  {["Attendant", ...METHODS, "Sales"].map((h) => (
                    <th key={h} className={th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tills.map((t) => (
                  <tr
                    key={t.who}
                    className="border-b border-gray-100 dark:border-gray-700/50"
                  >
                    <td className={`${td} font-medium`}>{t.who}</td>
                    {METHODS.map((m) => (
                      <td key={m} className={td}>
                        {fmt(t.paid[m] || 0)}
                      </td>
                    ))}
                    <td className={td}>{t.count}</td>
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
