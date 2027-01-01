/**
 * Pro Inventory: what runs out, when, and what to order.
 *
 * It used to read a separate `inventory` table that nothing in the app fills,
 * so it was always empty. It works on the same products as the other tabs.
 */
import { Download, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { money, qty } from "@/react-app/components/StockForms";
import { useStations } from "@/react-app/context/StationContext";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { demandOf, type Demand } from "@/react-app/lib/stock-demand";
import { supabase } from "@/supabase/client";

const STATE: Record<Demand["state"], [string, string]> = {
  out: ["Out of stock", "text-red-700 dark:text-red-300"],
  low: ["Order soon", "text-amber-800 dark:text-amber-200"],
  ok: ["Enough", "text-green-700 dark:text-green-300"],
  slow: ["Sells slowly", "text-gray-700 dark:text-gray-200"],
  still: ["Not sold in this time", "text-gray-700 dark:text-gray-200"],
};

export default function EnhancedInventory({
  products,
  onOrder,
}: {
  products: any[];
  onOrder: () => void;
}) {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const [days, setDays] = useState(30);
  const [target, setTarget] = useState(30);
  const [moves, setMoves] = useState<any[] | null>(null);
  const [failed, setFailed] = useState("");
  const [only, setOnly] = useState<Demand["state"] | "">("");

  const load = useCallback(async () => {
    if (!stationId) return;
    setFailed("");
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const all: any[] = [];
    // The database gives at most 1000 rows at a time.
    for (let at = 0; at < 20_000; at += 1000) {
      const { data, error } = await supabase
        .from("inventory_transactions")
        .select(
          "id, product_id, quantity_change, previous_quantity, new_quantity, transaction_type, created_at",
        )
        .eq("station_id", stationId)
        .eq("transaction_type", "sale")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .range(at, at + 999);
      if (error) {
        setFailed(error.message);
        return;
      }
      all.push(...(data || []));
      if ((data || []).length < 1000) break;
    }
    setMoves(all);
  }, [stationId, days]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(
    () => demandOf(products, moves ?? [], { days, target }),
    [products, moves, days, target],
  );
  const count = (s: Demand["state"]) =>
    rows.filter((r) => r.state === s).length;
  const shown = rows.filter((r) => !only || r.state === only);
  const tied = rows
    .filter((r) => r.state === "slow" || r.state === "still")
    .reduce((s, r) => s + Math.max(0, r.stock) * r.cost, 0);
  const order = rows.filter(
    (r) => r.order > 0 && (r.state === "out" || r.state === "low"),
  );

  if (failed)
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        The sales could not be loaded: {failed}{" "}
        <button type="button" className="underline" onClick={() => void load()}>
          Try again
        </button>
      </p>
    );
  const box = "rounded-xl border border-gray-200 p-3 dark:border-gray-700";
  return (
    <div className="space-y-4" data-ux-surface="enhanced-inventory">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">What to order, and when</h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            From the sales recorded for each product.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">
            Sales of the last
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="mt-1 block rounded-lg border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900"
            >
              {[7, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            Order enough for
            <select
              value={target}
              onChange={(e) => setTarget(Number(e.target.value))}
              className="mt-1 block rounded-lg border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900"
            >
              {[14, 30, 60].map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => void load()}
          >
            <RefreshCw size={16} /> Refresh
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className={box}>
          <dt className="text-sm">Out of stock</dt>
          <dd className="text-2xl font-bold">{count("out")}</dd>
        </div>
        <div className={box}>
          <dt className="text-sm">Order soon</dt>
          <dd className="text-2xl font-bold">{count("low")}</dd>
        </div>
        <div className={box}>
          <dt className="text-sm">To order, at cost</dt>
          <dd className="text-lg font-bold">
            {money(order.reduce((s, r) => s + r.order * r.cost, 0))}
          </dd>
        </div>
        <div className={box}>
          <dt className="text-sm">Money in stock that hardly sells</dt>
          <dd className="text-lg font-bold">{money(tied)}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Show"
          value={only}
          onChange={(e) => setOnly(e.target.value as Demand["state"] | "")}
          className="rounded-lg border border-gray-300 bg-white p-2 text-sm dark:border-gray-600 dark:bg-gray-900"
        >
          <option value="">All products ({rows.length})</option>
          {(Object.keys(STATE) as Demand["state"][]).map((s) => (
            <option key={s} value={s}>
              {STATE[s][0]} ({count(s)})
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`stock-plan-${todayLocalISO()}.csv`, [
              [
                "Product",
                "SKU",
                "In stock",
                `Sold in ${days} days`,
                "Days left",
                "Order",
                "Cost",
                "State",
              ],
              ...shown.map((r) => [
                r.name,
                r.sku,
                r.stock,
                r.sold,
                r.cover === null ? "" : Math.floor(r.cover),
                r.order,
                r.order * r.cost,
                STATE[r.state][0],
              ]),
            ])
          }
        >
          <Download size={16} /> Export
        </button>
        {order.length > 0 && (
          <button type="button" className="btn btn-primary" onClick={onOrder}>
            Go to Auto-Reorders
          </button>
        )}
      </div>

      {moves === null ? (
        <p role="status" className="text-sm">
          Loading
        </p>
      ) : shown.length === 0 ? (
        <p className="text-sm">No products here.</p>
      ) : (
        <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {shown.slice(0, 300).map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm"
            >
              <div className="min-w-40 flex-1">
                <p className="break-words font-medium">{r.name}</p>
                <p className={STATE[r.state][1]}>{STATE[r.state][0]}</p>
              </div>
              <p className="w-40 tabular-nums">
                {qty(r.stock)} in stock
                <span className="block text-xs text-gray-600 dark:text-gray-300">
                  {r.sold > 0
                    ? `sold ${qty(r.sold)}, ${qty(r.perDay)} a day`
                    : "no sales recorded"}
                </span>
              </p>
              <p className="w-36 tabular-nums">
                {r.cover === null
                  ? "does not run out"
                  : `${Math.floor(r.cover)} days left`}
                {r.order > 0 && (
                  <span className="block text-xs text-gray-600 dark:text-gray-300">
                    order {qty(r.order)}
                  </span>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
