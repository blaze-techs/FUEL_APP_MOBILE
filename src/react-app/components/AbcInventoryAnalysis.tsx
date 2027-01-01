/* AbcInventoryAnalysis — classic Pareto ABC classification of product
 * revenue (Crone/ERP-style): reads the station's POS transactions cloud KV,
 * ranks products, and assigns A (top ~80% of revenue), B (next ~15%),
 * C (remainder). Helps buyers focus stock/cash on the movers.
 */
import { groupKey, rightName, sameName } from "@/react-app/lib/names";
import { Package } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { qty } from "@/react-app/components/StockForms";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { localDateISO } from "@/react-app/lib/dates";
import { fetchSales } from "@/react-app/lib/pos-service";

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

interface PosTxnLike {
  id?: string;
  timestamp?: string;
  items?: { name?: string; desc?: string; total?: number; amount?: number }[];
  total?: number;
  payment?: string;
}

interface AbcRow {
  name: string;
  revenue: number;
  share: number;
  cumShare: number;
  klass: "A" | "B" | "C";
}

export default function AbcInventoryAnalysis({
  products,
}: {
  products: any[];
}) {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = `${getCurrencySymbol(currentStation?.currency)} `;
  const [days, setDays] = useState(30);
  const { data: txns } = useCloudKV<PosTxnLike[]>(
    "pos_transactions",
    stationId,
    [],
  );

  // The Enhanced POS keeps its sales in the database.
  const [enhanced, setEnhanced] = useState<PosTxnLike[]>([]);
  useEffect(() => {
    if (!stationId) return;
    let live = true;
    void fetchSales(stationId, localDateISO(daysAgo(days)))
      .then(
        (d) =>
          live &&
          setEnhanced(
            d.map((s) => ({
              timestamp: s.created_at,
              items: (s.sale_items || []).map((i: any) => ({
                name: i.product_name,
                total:
                  Number(i.total_amount) ||
                  Number(i.quantity) * Number(i.unit_price) ||
                  0,
              })),
            })),
          ),
      )
      .catch(() => live && setEnhanced([]));
    return () => {
      live = false;
    };
  }, [stationId, days]);

  const rows = useMemo<AbcRow[]>(() => {
    const sold = new Map<string, { name: string; amount: number }>();
    const since = daysAgo(days).getTime();
    for (const t of [...(txns || []), ...enhanced]) {
      if (new Date(t.timestamp || 0).getTime() < since) continue;
      for (const item of t.items || []) {
        const name = item.name || item.desc || "Item";
        const amt = item.total ?? item.amount ?? 0;
        const key = groupKey("product", name) || name;
        const one = sold.get(key) || {
          name: rightName("product", name),
          amount: 0,
        };
        one.amount += amt;
        sold.set(key, one);
      }
    }
    const sorted = [...sold.values()]
      .map((x) => [x.name, x.amount] as const)
      .sort((a, b) => b[1] - a[1]);
    const total = sorted.reduce((s, [, v]) => s + v, 0);
    let cum = 0;
    return sorted.map(([name, revenue]) => {
      // Class by the share reached BEFORE this item, so the product that
      // crosses 80% is still an A. Testing after it put a best seller holding
      // 85% of revenue in class B, and a sole product in class C.
      const before = total ? (cum / total) * 100 : 0;
      cum += revenue;
      const cumShare = total ? (cum / total) * 100 : 0;
      const klass: "A" | "B" | "C" =
        before < 80 ? "A" : before < 95 ? "B" : "C";
      return {
        name,
        revenue,
        share: total ? (revenue / total) * 100 : 0,
        cumShare,
        klass,
      };
    });
  }, [txns, enhanced, days]);
  const stockOf = (name: string) =>
    products.find((p) => sameName("product", p.name, name))?.stock_quantity;

  const counts = {
    A: rows.filter((r) => r.klass === "A").length,
    B: rows.filter((r) => r.klass === "B").length,
    C: rows.filter((r) => r.klass === "C").length,
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <h3 className="font-semibold text-gray-900 dark:text-gray-900 dark:text-white flex items-center gap-2">
        <Package size={16} /> ABC Inventory Analysis
      </h3>
      <p className="text-xs text-gray-500 mb-3">
        A products bring in the first 80% of your sales: never let them run out.
        B the next 15%. C the rest: keep little of them.
      </p>
      <label className="mb-3 block text-xs">
        Sales of the last
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          className="ml-2 rounded border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900"
        >
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              {d} days
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-3 mb-3">
        {(["A", "B", "C"] as const).map((k) => (
          <div
            key={k}
            className="flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium bg-gray-100 dark:bg-gray-700"
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${k === "A" ? "bg-emerald-500" : k === "B" ? "bg-amber-500" : "bg-gray-400"}`}
            />
            Class {k}: {counts[k]} items
          </div>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-gray-500">No sales in these days yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500 border-b dark:border-gray-700">
                <th className="py-2">Class</th>
                <th>Product</th>
                <th className="text-right">In stock</th>
                <th className="text-right">Revenue</th>
                <th className="text-right">Share</th>
                <th className="text-right">Cumulative</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.name}
                  className="border-b border-gray-100 dark:border-gray-700/60"
                >
                  <td className="py-1.5">
                    <span
                      className={`inline-flex w-6 justify-center rounded text-xs font-bold ${r.klass === "A" ? "bg-emerald-100 text-emerald-700" : r.klass === "B" ? "bg-amber-100 text-amber-700" : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"}`}
                    >
                      {r.klass}
                    </span>
                  </td>
                  <td className="font-medium text-gray-900 dark:text-gray-900 dark:text-white">
                    {r.name}
                  </td>
                  <td className="text-right">
                    {stockOf(r.name) === undefined ? "—" : qty(stockOf(r.name))}
                  </td>
                  <td className="text-right">
                    {currency}
                    {qty(r.revenue)}
                  </td>
                  <td className="text-right">{r.share.toFixed(1)}%</td>
                  <td className="text-right">{r.cumShare.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
