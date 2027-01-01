/* Fuel Mix: how much of each fuel was sold, in litres and in money, from the
 * saved shifts (the same figures as the Monthly Report). */
import { PieChart } from "lucide-react";
import { useMemo } from "react";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import { getFuelLabel } from "@/react-app/config/pricing";
import { useFuel } from "@/react-app/context/FuelContext";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { fuelMix, soldShifts } from "@/react-app/lib/fuel-sales";
import { formatNumber } from "@/react-app/utils/formatUtils";

export default function FuelMixReport() {
  const { state } = useFuel();
  const currency = getCurrencySymbol();
  const { period, from, to, setPeriod } = useReportPeriod();
  const mix = useMemo(
    () => fuelMix(soldShifts(state.salesHistory, from, to)),
    [state.salesHistory, from, to],
  );

  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-bold">
            <PieChart size={18} /> Fuel Mix
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Litres and money per fuel, from the saved shifts.
          </p>
        </div>
        <PeriodPicker value={period} onChange={setPeriod} />
      </div>
      {mix.rows.length === 0 ? (
        <p className="rounded-lg bg-gray-50 p-4 text-sm dark:bg-gray-800">
          No shifts are saved for this period.
        </p>
      ) : (
        <>
          <ul className="space-y-4">
            {mix.rows.map((r) => (
              <li key={r.fuel}>
                <div className="flex flex-wrap justify-between gap-x-4 text-sm">
                  <span className="font-semibold">{getFuelLabel(r.fuel)}</span>
                  <span className="tabular-nums">
                    {formatNumber(r.litres, 2)} L, {currency}{" "}
                    {formatNumber(r.amount, 2)}
                  </span>
                </div>
                <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                  <div
                    className="h-full rounded-full bg-amber-500"
                    style={{ width: `${Math.min(100, r.amountShare)}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                  {r.litreShare.toFixed(1)}% of the litres,{" "}
                  {r.amountShare.toFixed(1)}% of the money
                  {r.litres > 0 &&
                    `, ${currency} ${formatNumber(r.amount / r.litres, 2)} a litre on average`}
                </p>
              </li>
            ))}
          </ul>
          <p className="border-t border-gray-200 pt-3 text-sm font-semibold tabular-nums dark:border-gray-700">
            Total: {formatNumber(mix.litres, 2)} L, {currency}{" "}
            {formatNumber(mix.amount, 2)}
          </p>
        </>
      )}
    </section>
  );
}
