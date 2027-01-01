/* Cash Flow per month. Money in is everything sold (saved shifts and shop
 * sales) less what was taken on account, plus what account customers paid off.
 * It used to count the till sales only, so a station that closes its shifts on
 * paper saw no money coming in. */
import { Download, TrendingUp } from "lucide-react";
import { useMemo } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { useShopSales } from "@/react-app/hooks/useShopSales";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { cashFlow, soldShifts } from "@/react-app/lib/fuel-sales";
import { isSpentExpense } from "@/react-app/lib/record-fields";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function CashFlowReport() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const currency = getCurrencySymbol();
  const { data: expenses } = useCloudKV<{ date?: string; amount?: number }[]>(
    "expenses_data",
    currentStation?.id,
    [],
  );
  const { moves } = useCustomerDebts();
  const today = todayLocalISO();
  const shifts = useMemo(
    () => soldShifts(state.salesHistory),
    [state.salesHistory],
  );
  const from = shifts[0]?.date || `${today.slice(0, 4)}-01-01`;
  const shop = useShopSales(currentStation?.id, from, today);

  const months = useMemo(
    () =>
      cashFlow({
        shifts,
        shop: shop.sales,
        credit: moves,
        expenses: (expenses || []).filter(isSpentExpense),
      }),
    [shifts, shop.sales, moves, expenses],
  );
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const most = Math.max(1, ...months.map((m) => Math.max(m.in, m.out)));

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="flex items-center gap-2 font-bold">
            <TrendingUp className="h-5 w-5 text-emerald-500" /> Cash Flow by
            month
          </h4>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            In: fuel and shop sales, less sales on account, plus debts paid.
            Out: shift expenses and the Expenses tab.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!months.length}
          onClick={() =>
            downloadCsv(`cash-flow-${today}.csv`, [
              [
                "Month",
                "Fuel",
                "Shop",
                "On account",
                "Debts paid",
                "Money in",
                "Money out",
                "Net",
              ],
              ...months.map((m) => [
                m.month,
                m.fuel.toFixed(2),
                m.shop.toFixed(2),
                (-m.onCredit).toFixed(2),
                m.collected.toFixed(2),
                m.in.toFixed(2),
                m.out.toFixed(2),
                m.net.toFixed(2),
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
      </div>
      {shop.incomplete && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          Some shop sales could not be read, so money in may be too low.
        </p>
      )}
      {months.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Nothing yet. This fills in once you save a shift or an expense.
        </p>
      ) : (
        <ul className="space-y-4">
          {months.map((m) => (
            <li
              key={m.month}
              className="rounded-lg border border-gray-200 p-3 dark:border-gray-700"
            >
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-semibold">{m.month}</span>
                <span
                  className={`font-bold tabular-nums ${m.net >= 0 ? "text-emerald-600" : "text-red-600"}`}
                >
                  {m.net < 0 && "−"}
                  {money(Math.abs(m.net))}
                </span>
              </div>
              {(
                [
                  ["In", m.in, "bg-emerald-500"],
                  ["Out", m.out, "bg-red-400"],
                ] as const
              ).map(([label, value, color]) => (
                <div
                  key={label}
                  className="mt-2 flex items-center gap-2 text-sm"
                >
                  <span className="w-8">{label}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      className={`h-full ${color}`}
                      style={{
                        width: `${(Math.max(0, value) / most) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="w-36 text-right tabular-nums">
                    {money(value)}
                  </span>
                </div>
              ))}
              <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">
                Fuel {money(m.fuel)}
                {m.shop > 0 && `, shop ${money(m.shop)}`}
                {m.onCredit > 0 && `, on account ${money(m.onCredit)}`}
                {m.collected > 0 && `, debts paid ${money(m.collected)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
