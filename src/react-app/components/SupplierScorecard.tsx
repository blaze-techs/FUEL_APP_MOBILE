/* SupplierScorecard — supplier performance scoring computed from purchase
 * orders (Supplier Management "scorecard"): on-time delivery + short-supply
 * % computed against expected quantities; ranks each supplier so the
 * purchase team can pick winners.
 */
import { Medal } from "lucide-react";
import { useMemo } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useFuel } from "@/react-app/context/FuelContext";
import {
  scoreSupplier,
  type PurchaseOrderLike,
  type SupplierScore,
} from "@/react-app/lib/supplier-metrics";

interface SupplierLike {
  id?: string;
  name?: string;
}

interface ScoreRow extends SupplierScore {
  supplier: string;
}

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

export default function SupplierScorecard({
  suppliers,
}: {
  suppliers?: SupplierLike[];
}) {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const stationId = currentStation?.id;
  const { data: orders } = useCloudKV<PurchaseOrderLike[]>(
    "purchase_orders",
    stationId,
    [],
  );
  const { data: suppliersData } = useCloudKV<SupplierLike[]>(
    "suppliers_data",
    stationId,
    [],
  );

  const rows = useMemo<ScoreRow[]>(() => {
    const list = suppliers?.length ? suppliers : suppliersData || [];
    return list
      .map((s) => ({
        supplier: s.name || "Supplier",
        ...scoreSupplier(s, orders || [], state.offloadingRecords || []),
      }))
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  }, [suppliers, suppliersData, orders, state.offloadingRecords]);

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <h3 className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white flex items-center gap-2">
        <Medal size={16} /> Supplier Scorecard
      </h3>
      <p className="text-xs text-gray-500 mb-3">
        On-time delivery and fill rate, averaged. Computed from delivered orders
        and the litres logged in Fuel Offloading.
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">
          No suppliers yet — link purchase orders to suppliers to score them.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-500 border-b dark:border-gray-700">
              <th className="py-2">Rank</th>
              <th>Supplier</th>
              <th className="text-right">Orders</th>
              <th className="text-right">On-time</th>
              <th className="text-right">Fill rate</th>
              <th className="text-right">Score</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => (
              <tr
                key={r.supplier + idx}
                className="border-b border-gray-100 dark:border-gray-700/60"
              >
                <td className="py-1.5">
                  {idx === 0 && r.score !== null ? (
                    <Medal size={14} className="text-amber-500" />
                  ) : (
                    <span className="text-gray-400 text-xs">{idx + 1}</span>
                  )}
                </td>
                <td className="font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                  {r.supplier}
                </td>
                <td className="text-right">{r.orders}</td>
                <td className="text-right">{pct(r.onTime)}</td>
                <td className="text-right">{pct(r.fillRate)}</td>
                <td className="text-right">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-bold ${r.score === null ? "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300" : r.score >= 80 ? "bg-emerald-100 text-emerald-700" : r.score >= 50 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"}`}
                  >
                    {r.score ?? "No data"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
