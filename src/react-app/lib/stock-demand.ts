/** How fast each product sells, from the recorded stock movements. */
import { foldRepeats } from "@/react-app/lib/stock-repeats";

const DAY = 86_400_000;

export interface Demand {
  id: string;
  name: string;
  sku: string;
  stock: number;
  cost: number;
  /** Sold in the period. Losses and transfers are not demand. */
  sold: number;
  perDay: number;
  /** Days until it runs out; null when it does not sell. */
  cover: number | null;
  /** To have `target` days of stock, and never under the reorder level. */
  order: number;
  state: "out" | "low" | "ok" | "slow" | "still";
}

/** Days the movements really cover: a new product is not a slow one. */
export function demandOf(
  products: any[],
  moves: any[],
  opts: { days?: number; target?: number; now?: number } = {},
): Demand[] {
  const { days = 30, target = 30, now = Date.now() } = opts;
  const since = now - days * DAY;
  const sold = new Map<string, number>();
  for (const m of foldRepeats(moves)) {
    if (m.transaction_type !== "sale") continue;
    if (new Date(m.created_at).getTime() < since) continue;
    sold.set(
      m.product_id,
      (sold.get(m.product_id) || 0) + Math.abs(Number(m.quantity_change) || 0),
    );
  }
  return products
    .filter((p) => p.is_active !== false)
    .map((p) => {
      const stock = Number(p.stock_quantity) || 0;
      const level = Number(p.reorder_level ?? 10);
      const began = new Date(p.created_at || 0).getTime();
      const span = Math.min(days, Math.max(1, Math.ceil((now - began) / DAY)));
      const total = sold.get(p.id) || 0;
      const perDay = total / span;
      const cover = perDay > 0 ? stock / perDay : null;
      const order = Math.max(
        0,
        Math.ceil(Math.max(perDay * target, level > 0 ? level : 0) - stock),
      );
      const state: Demand["state"] =
        stock <= 0
          ? "out"
          : (level > 0 && stock <= level) || (cover !== null && cover < 7)
            ? "low"
            : cover === null
              ? "still"
              : cover > 90
                ? "slow"
                : "ok";
      return {
        id: p.id,
        name: p.name,
        sku: p.sku || "",
        stock,
        cost: Number(p.cost_price) || 0,
        sold: total,
        perDay,
        cover,
        // Neither a level nor a sale: nobody asks for it.
        order: level > 0 || perDay > 0 ? order : 0,
        state,
      };
    })
    .sort(
      (a, b) =>
        (a.stock <= 0 ? -1 : (a.cover ?? 1e9)) -
        (b.stock <= 0 ? -1 : (b.cover ?? 1e9)),
    );
}
