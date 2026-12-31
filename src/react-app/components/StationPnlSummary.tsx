/* StationPnlSummary — revenue minus the cost of the fuel sold and expenses,
 * for the last 30 days or year to date. Pure computed view.
 */
import { Calculator } from "lucide-react";
import { useMemo, useState } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { formatDate, formatNumber } from "@/react-app/utils/formatUtils";
import {
  isSpentExpense,
  parseRecordDate,
  posSaleDate,
} from "@/react-app/lib/record-fields";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { shiftTotals } from "@/react-app/lib/shift-totals";
import {
  buildUnitCost,
  costOfFuelSold,
  isOperatingExpense,
} from "@/react-app/lib/fuel-cost";
import { useShopSales } from "@/react-app/hooks/useShopSales";
import { sumShopSales } from "@/react-app/lib/shop-sales";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";

interface PosTxnLike {
  total?: number;
  date?: string;
  createdAt?: string;
  items?: {
    fuelType?: string;
    total?: number;
    amount?: number;
    quantity?: number;
    qty?: number;
  }[];
}

interface ExpenseLike {
  date?: string;
  amount?: number;
  category?: string;
  description?: string;
}

export default function StationPnlSummary() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const fuelTypeApi = useStationFuelTypes();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol();
  const [range, setRange] = useState<"30d" | "ytd">("30d");

  const { data: expenses } = useCloudKV<ExpenseLike[]>(
    "expenses_data",
    stationId,
    [],
  );

  const withinRange = useMemo(() => {
    if (range === "30d") return Date.now() - 30 * 86400000;
    return new Date(new Date().getFullYear(), 0, 1).getTime();
  }, [range]);

  const shop = useShopSales(
    stationId,
    localDateISO(new Date(withinRange)),
    todayLocalISO(),
  );

  const summary = useMemo(() => {
    const inTime = (d?: string) => {
      if (!d) return false;
      return parseRecordDate(d).getTime() >= withinRange;
    };
    // Fuel comes from the saved shifts (meters include POS fuel); POS adds only
    // what does not go through a pump.
    const shifts = Object.values(state.salesHistory || {}).filter((s: any) =>
      inTime(s?.date),
    ) as any[];
    const fuelRevenue = shifts.reduce(
      (sum, shift) => sum + shiftTotals(shift).amount,
      0,
    );
    const goods = sumShopSales(shop.sales);
    const fuelCosts = costOfFuelSold(
      shifts,
      buildUnitCost(state.offloadingRecords, fuelTypeApi.activeFuelTypes),
    );
    const counted = (expenses || []).filter(
      (e) =>
        isSpentExpense(e) && inTime(e.date) && isOperatingExpense(e, fuelCosts),
    );
    const shiftExpenses = shifts.reduce(
      (sum, shift) =>
        sum +
        (shift.expenses || []).reduce(
          (s: number, e: any) => s + (Number(e.amount) || 0),
          0,
        ),
      0,
    );
    const revenue = fuelRevenue + goods.amount;
    const expTotal =
      counted.reduce((s, e) => s + (e.amount || 0), 0) + shiftExpenses;
    const expByCat = new Map<string, number>();
    if (shiftExpenses > 0) expByCat.set("Shift expenses", shiftExpenses);
    for (const e of counted) {
      const cat = e.category || "Other";
      expByCat.set(cat, (expByCat.get(cat) || 0) + (e.amount || 0));
    }
    return {
      revenue,
      expenses: expTotal,
      goodsCost: fuelCosts.cost + goods.cost,
      uncostedShop: goods.uncosted,
      uncostedLitres: fuelCosts.uncostedLitres,
      net: revenue - fuelCosts.cost - goods.cost - expTotal,
      expByCat: [...expByCat.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [
    shop.sales,
    expenses,
    withinRange,
    state.salesHistory,
    state.offloadingRecords,
    fuelTypeApi.activeFuelTypes,
  ]);

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white flex items-center gap-2">
          <Calculator size={16} /> Station P&L
        </h3>
        <div className="flex gap-1">
          {(["30d", "ytd"] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`rounded px-2 py-0.5 text-xs font-medium ${range === r ? "bg-amber-500 text-gray-900" : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"}`}
            >
              {r === "30d" ? "Last 30 days" : "YTD"}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="rounded-lg border border-gray-200 dark:border-gray-600 p-3 text-center">
          <p className="text-xs text-gray-500">Revenue</p>
          <p className="text-xl font-bold text-emerald-600">
            {currency}
            {formatNumber(summary.revenue)}
          </p>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-600 p-3 text-center">
          <p className="text-xs text-gray-500">Cost of goods sold</p>
          <p className="text-xl font-bold text-red-500">
            {currency}
            {formatNumber(summary.goodsCost)}
          </p>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-600 p-3 text-center">
          <p className="text-xs text-gray-500">Expenses</p>
          <p className="text-xl font-bold text-red-500">
            {currency}
            {formatNumber(summary.expenses)}
          </p>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-600 p-3 text-center">
          <p className="text-xs text-gray-500">Net</p>
          <p
            className={`text-xl font-bold ${summary.net >= 0 ? "text-emerald-600" : "text-red-600"}`}
          >
            {currency}
            {formatNumber(summary.net)}
          </p>
        </div>
      </div>
      {summary.uncostedLitres > 0 && (
        <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
          {formatNumber(summary.uncostedLitres)} L sold has no purchase price,
          so net is overstated. Record the delivery in Fuel Offloading or set a
          cost price in Fuel Types.
        </p>
      )}
      {summary.uncostedShop > 0 && (
        <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
          {currency}
          {formatNumber(summary.uncostedShop)} of shop sales has no cost price,
          so net is overstated.
        </p>
      )}
      {summary.expByCat.length > 0 && (
        <p className="text-xs font-bold uppercase text-gray-500 mb-2">
          Expenses by category
        </p>
      )}
      <div className="space-y-1">
        {summary.expByCat.slice(0, 8).map(([cat, amt]) => (
          <div key={cat} className="flex justify-between text-sm">
            <span>{cat}</span>
            <span className="font-medium text-red-500">
              {currency}
              {formatNumber(amt)}
            </span>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-gray-400 mt-3">
        Revenue from saved shifts and POS shop sales • expenses from shifts and
        Expense Tracker • {formatDate(new Date(withinRange))} → today
      </p>
    </div>
  );
}
