/**
 * Supplier delivery metrics, computed from purchase orders and the fuel
 * offloading log. Pure so the arithmetic can be tested.
 */
import { sameName } from "@/react-app/lib/names";
import { normalizeFuelType } from "@/react-app/config/pricing";

export interface PurchaseOrderLike {
  id?: string;
  supplierId?: string;
  supplierName?: string;
  fuelType?: string;
  liters?: number;
  status?: string;
  orderDate?: string;
  expectedDate?: string;
  actualDate?: string;
}

export interface OffloadLike {
  id?: string;
  supplier?: string;
  fuelType?: string;
  quantity?: number;
  date?: string;
}

function sameFuel(a?: string, b?: string): boolean {
  const ca = normalizeFuelType(a ?? "");
  const cb = normalizeFuelType(b ?? "");
  return !ca || !cb || ca === cb;
}

/**
 * Litres received against each order, oldest order first.
 *
 * Every offload is spent once. Summing all of a supplier's offloads for every
 * order credited one 10,000 L delivery to each open order, hiding shortages.
 * Anything left after all orders are full goes to the newest matching order, so
 * an over-delivery still shows.
 */
export function allocateDeliveries(
  orders: PurchaseOrderLike[],
  offloads: OffloadLike[],
): number[] {
  const received = orders.map(() => 0);
  const byAge = orders
    .map((po, index) => ({ po, index }))
    .sort((a, b) => (a.po.orderDate || "").localeCompare(b.po.orderDate || ""));
  const loads = [...offloads].sort((a, b) =>
    (a.date || "").localeCompare(b.date || ""),
  );
  for (const load of loads) {
    let left = Number(load.quantity) || 0;
    if (left <= 0) continue;
    const matches = byAge.filter(({ po }) => {
      const name = (po.supplierName || "").trim();
      if (
        name &&
        !(load.supplier || "").toLowerCase().includes(name.toLowerCase()) &&
        !sameName("supplier", load.supplier, name)
      )
        return false;
      if (po.orderDate && load.date && load.date < po.orderDate) return false;
      return sameFuel(po.fuelType, load.fuelType);
    });
    if (matches.length === 0) continue;
    for (const { po, index } of matches) {
      const room = Math.max(0, (Number(po.liters) || 0) - received[index]);
      const take = Math.min(room, left);
      received[index] += take;
      left -= take;
      if (left <= 0) break;
    }
    if (left > 0) received[matches[matches.length - 1].index] += left;
  }
  return received;
}

export interface SupplierScore {
  orders: number;
  delivered: number;
  /** Percent, or null when nothing delivered can be judged. */
  onTime: number | null;
  fillRate: number | null;
  score: number | null;
}

/** Null means "no evidence yet"; it must never be shown as 100%. */
export function scoreSupplier(
  supplier: { id?: string; name?: string },
  orders: PurchaseOrderLike[],
  offloads: OffloadLike[],
): SupplierScore {
  const active = orders.filter((o) => o.status !== "cancelled");
  const received = allocateDeliveries(active, offloads);
  const mine = active
    .map((o, i) => ({ o, received: received[i] }))
    .filter(
      ({ o }) =>
        (o.supplierId && o.supplierId === supplier.id) ||
        sameName("supplier", o.supplierName, supplier.name),
    );
  const done = mine.filter(({ o }) => o.status === "delivered");
  const dated = done.filter(({ o }) => o.expectedDate && o.actualDate);
  const measured = done.filter(
    ({ o, received: r }) => (Number(o.liters) || 0) > 0 && r > 0,
  );
  const onTime =
    dated.length > 0
      ? (dated.filter(
          ({ o }) => o.actualDate!.slice(0, 10) <= o.expectedDate!.slice(0, 10),
        ).length /
          dated.length) *
        100
      : null;
  const fillRate =
    measured.length > 0
      ? (measured.reduce(
          (s, { o, received: r }) => s + Math.min(1, r / Number(o.liters)),
          0,
        ) /
          measured.length) *
        100
      : null;
  const parts = [onTime, fillRate].filter((v): v is number => v !== null);
  return {
    orders: mine.length,
    delivered: done.length,
    onTime: onTime === null ? null : Math.round(onTime),
    fillRate: fillRate === null ? null : Math.round(fillRate),
    score:
      parts.length > 0
        ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length)
        : null,
  };
}
