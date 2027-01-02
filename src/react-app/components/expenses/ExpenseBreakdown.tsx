/** Spending by kind on the dashboard: the same entries, and the same period, as
 * the Expenses page. A bar opens its entries there. */
import { useMemo } from "react";
import { Activity } from "lucide-react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { allSpending, byKind } from "@/react-app/lib/spending";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function ExpenseBreakdown({ currency }: { currency: string }) {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const { data } = useCloudKV<any[]>("expenses_data", currentStation?.id, []);
  const { period, from, to, setPeriod } = useReportPeriod();
  const all = useMemo(
    () => allSpending({ expenses: data, history: state.salesHistory }),
    [data, state.salesHistory],
  );
  const kinds = byKind(all, from, to);
  const total = kinds.reduce((s, k) => s + k.total, 0);
  const most = kinds[0]?.total || 1;
  return (
    <section
      aria-label="Expense Breakdown"
      className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
          <Activity size={18} className="text-rose-500" />
          Expense Breakdown
        </h3>
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      {!kinds.length ? (
        <p className="py-6 text-sm text-gray-700 dark:text-gray-200">
          No expenses in this period.
        </p>
      ) : (
        <>
          <ul className="space-y-1">
            {kinds.map((k) => (
              <li key={k.id}>
                <button
                  type="button"
                  className="w-full rounded-lg p-1.5 text-left text-sm hover:bg-gray-100 dark:hover:bg-gray-700"
                  aria-label={`${k.label}, ${currency} ${formatNumber(k.total, 0)}. See the entries`}
                  onClick={() => navigateToTab("expenses", { show: k.id })}
                >
                  <span className="flex justify-between gap-2 text-gray-900 dark:text-white">
                    <span className="min-w-0 truncate">{k.label}</span>
                    <span className="font-medium tabular-nums">
                      {currency} {formatNumber(k.total, 0)}
                    </span>
                  </span>
                  <span className="mt-1 block h-2 rounded-full bg-gray-200 dark:bg-gray-700">
                    <span
                      className="block h-2 rounded-full bg-blue-600 dark:bg-blue-400"
                      style={{
                        width: `${Math.max(1, (k.total / most) * 100)}%`,
                      }}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex justify-between px-1.5 text-sm font-semibold text-gray-900 dark:text-white">
            <span>Total</span>
            <span className="tabular-nums">
              {currency} {formatNumber(total, 0)}
            </span>
          </p>
        </>
      )}
    </section>
  );
}
