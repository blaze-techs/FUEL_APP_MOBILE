/**
 * Every movement of each product with the stock after it. The balance is the
 * one saved with the movement, not a sum that starts at zero.
 */
import { BookOpen, Download, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { qty } from "@/react-app/components/StockForms";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useWindowedList } from "@/react-app/hooks/useWindowedList";
import { emit } from "@/react-app/lib/automation-engine";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  adjustStock,
  fetchInventoryTransactions,
  receiveStock,
  recordWastage,
} from "@/react-app/lib/pos-service";
import { foldRepeats } from "@/react-app/lib/stock-repeats";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

/** Notes typed here before, which never changed the stock. */
interface OldEntry {
  id: string;
  item: string;
  type: string;
  date: string;
  qty: number;
  reference: string;
}
interface Movement {
  id: string;
  item: string;
  type: string;
  date: string;
  change: number;
  balance: number | null;
  reference: string;
  old?: boolean;
}
const TYPES: Record<string, string> = {
  sale: "Sale",
  restock: "Received",
  purchase: "Received",
  adjustment: "Adjustment",
  adjustment_in: "Added",
  adjustment_out: "Removed",
  count: "Count",
  wastage: "Wastage",
  transfer_in: "Transfer in",
  transfer_out: "Transfer out",
  transfer: "Transfer",
};
const LESS = ["sale", "wastage", "transfer", "transfer_out"];

export default function ItemMovementLedger({
  products,
  onChanged,
}: {
  products: any[];
  onChanged: () => void;
}) {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data: old, setData: setOld } = useCloudKV<OldEntry[]>(
    "item_movement_entries",
    stationId,
    [],
  );
  const [product, setProduct] = useState("");
  const [moves, setMoves] = useState<any[]>([]);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!stationId) return;
    let live = true;
    void fetchInventoryTransactions(stationId, product || undefined, 1000).then(
      (d) => live && setMoves(foldRepeats(d)),
    );
    return () => {
      live = false;
    };
  }, [stationId, product, again]);

  const name = products.find((p) => p.id === product)?.name;
  const rows = useMemo<Movement[]>(
    () =>
      [
        ...moves.map((t) => ({
          id: t.id,
          item:
            t.products?.name ??
            products.find((p) => p.id === t.product_id)?.name ??
            "Deleted product",
          type: t.transaction_type || "adjustment",
          date: t.created_at || "",
          change: Number(t.quantity_change) || 0,
          balance: t.new_quantity == null ? null : Number(t.new_quantity),
          reference: t.notes || "",
        })),
        ...(old || [])
          .filter((e) => !product || e.item === name)
          .map((e) => ({
            id: e.id,
            item: e.item,
            type: e.type,
            date: e.date,
            change: LESS.includes(e.type) ? -e.qty : e.qty,
            balance: null,
            reference: e.reference,
            old: true,
          })),
      ].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [moves, old, product, name, products],
  );
  const list = useWindowedList(rows, product, 50);
  const sum = (f: (r: Movement) => boolean) =>
    rows.filter((r) => !r.old && f(r)).reduce((s, r) => s + r.change, 0);

  const blank = { id: "", type: "restock", amount: "", reference: "" };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const record = async () => {
    const p = products.find((x) => x.id === form.id);
    const amount = Number(form.amount);
    if (!stationId || !p) return toastError("Choose a product.");
    if (!(amount > 0)) return toastError("Enter a quantity above 0.");
    const note = form.reference.trim() || "Item Ledger";
    setBusy(true);
    const r =
      form.type === "restock"
        ? await receiveStock(stationId, p.id, amount, note)
        : form.type === "wastage"
          ? await recordWastage(stationId, p.id, amount, note)
          : await adjustStock(stationId, [
              {
                productId: p.id,
                previousQuantity: Number(p.stock_quantity) || 0,
                newQuantity: amount,
                reason: note,
              },
            ]);
    setBusy(false);
    if (!r.success) return toastError(r.error || "It could not be saved.");
    emit({
      type: "stock:adjusted",
      productId: p.id,
      stationId,
      newQty: null,
      reason: note,
    });
    toastSuccess(`The stock of ${p.name} is updated.`);
    setForm({ ...blank, type: form.type });
    setAgain((n) => n + 1);
    onChanged();
  };

  const field =
    "mt-1 w-full rounded-lg border border-gray-300 bg-white px-2 py-2 text-sm dark:border-gray-600 dark:bg-gray-900";
  return (
    <div className="card space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <BookOpen className="mt-1 h-5 w-5 text-indigo-500" />
          <div>
            <h4 className="font-bold">Item Movement Ledger</h4>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Each movement with the stock after it, newest first.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!rows.length}
          onClick={() =>
            downloadCsv(`item-ledger-${todayLocalISO()}.csv`, [
              ["Date", "Item", "Type", "Change", "Stock after", "Reference"],
              ...rows.map((r) => [
                r.date ? new Date(r.date).toLocaleString() : "",
                r.item,
                TYPES[r.type] ?? r.type,
                r.change,
                r.balance ?? "",
                r.reference,
              ]),
            ])
          }
        >
          <Download size={16} /> Export
        </button>
      </div>

      <details className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
        <summary className="cursor-pointer font-medium">
          Record a movement
        </summary>
        <div className="mt-3 grid grid-cols-2 items-end gap-3 lg:grid-cols-5">
          <label className="col-span-2 text-xs lg:col-span-1">
            Product
            <select
              value={form.id}
              onChange={(e) => setForm({ ...form, id: e.target.value })}
              className={field}
            >
              <option value="">Choose</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({qty(p.stock_quantity)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs">
            What happened
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value })}
              className={field}
            >
              <option value="restock">Received</option>
              <option value="wastage">Wasted or lost</option>
              <option value="set">Stock is now</option>
            </select>
          </label>
          <label className="text-xs">
            Quantity
            <input
              type="number"
              min="0"
              step="any"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              className={field}
            />
          </label>
          <label className="text-xs">
            Reference
            <input
              value={form.reference}
              placeholder="Invoice no."
              onChange={(e) => setForm({ ...form, reference: e.target.value })}
              className={field}
            />
          </label>
          <button
            type="button"
            className="btn btn-primary justify-center"
            disabled={busy}
            onClick={() => void record()}
          >
            Record
          </button>
        </div>
      </details>

      <label className="block max-w-sm text-sm">
        Product
        <select
          value={product}
          onChange={(e) => setProduct(e.target.value)}
          className={field}
        >
          <option value="">All products</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {product && rows.length > 0 && (
        <p className="text-sm">
          In {qty(sum((r) => r.change > 0))}, out{" "}
          {qty(-sum((r) => r.change < 0))}, of which sold{" "}
          {qty(-sum((r) => r.type === "sale"))}.
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          No movements yet.
        </p>
      ) : (
        <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
          {list.visible.map((r) => (
            <li key={r.id} className="flex items-center gap-3 p-3 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{r.item}</p>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  {TYPES[r.type] ?? r.type}
                  {r.date && `, ${new Date(r.date).toLocaleDateString()}`}
                  {r.reference && `. ${r.reference}`}
                  {r.old && ". A note typed earlier; the stock did not change."}
                </p>
              </div>
              <div className="text-right tabular-nums">
                <p
                  className={`font-semibold ${r.change < 0 ? "text-red-700 dark:text-red-300" : "text-green-700 dark:text-green-300"}`}
                >
                  {r.change > 0 ? "+" : ""}
                  {qty(r.change)}
                </p>
                {r.balance !== null && (
                  <p className="text-xs text-gray-600 dark:text-gray-300">
                    left {qty(r.balance)}
                  </p>
                )}
              </div>
              {r.old && (
                <button
                  type="button"
                  aria-label="Remove note"
                  className="p-2 text-red-600 dark:text-red-400"
                  onClick={() =>
                    setOld((all) => (all || []).filter((e) => e.id !== r.id))
                  }
                >
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.hasMore && (
        <button
          type="button"
          className="btn btn-outline"
          onClick={list.loadMore}
        >
          Show older ({list.total - list.shown})
        </button>
      )}
    </div>
  );
}
