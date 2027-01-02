import { normalizeFuelType } from "@/react-app/config/pricing";
import { mpesaOnFuel, type SalePayment } from "@/react-app/lib/sale-payments";
import { shiftForTime } from "@/react-app/lib/dates";

interface SaleItem {
  fuelType?: string;
  litres?: number;
  quantity: number;
  total: number;
}
export interface DeletableSale {
  id: string;
  items: SaleItem[];
  paymentMethod: string;
  payments?: SalePayment[];
  timestamp: string;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const less = (from: unknown, n: number) =>
  Math.max(0, cents((Number(from) || 0) - n));

/**
 * The shift records without one till sale. Completing a sale adds its fuel to
 * the shift it was made in; deleting the sale takes exactly that off again.
 * Returns the same object when the shift has nothing of it.
 */
export function historyWithoutSale(
  history: Record<string, any>,
  sale: DeletableSale,
): Record<string, any> {
  const at = new Date(sale.timestamp);
  if (Number.isNaN(at.getTime())) return history;
  const { date, shift } = shiftForTime(at);
  const key = `${date}_${shift}`;
  const entry = history[key];
  const pos = entry?.posSales;
  const fuel = sale.items.filter((i) => i.fuelType);
  if (!pos || !fuel.length) return history;
  const next = {
    ...pos,
    byTypeLitres: { ...(pos.byTypeLitres || {}) },
    byTypeAmount: { ...(pos.byTypeAmount || {}) },
  };
  for (const i of fuel) {
    const litres = i.litres || i.quantity;
    const type = i.fuelType!;
    next.byTypeLitres[type] = less(next.byTypeLitres[type], litres);
    next.byTypeAmount[type] = less(next.byTypeAmount[type], i.total);
    const kind = normalizeFuelType(type);
    const side = kind === "petrol" ? "pms" : kind === "diesel" ? "ago" : null;
    if (side) {
      next[`${side}Litres`] = less(next[`${side}Litres`], litres);
      next[`${side}Amount`] = less(next[`${side}Amount`], i.total);
    }
  }
  const paid = mpesaOnFuel({
    ...sale,
    total: sale.items.reduce((s, i) => s + i.total, 0),
  });
  return {
    ...history,
    [key]: {
      ...entry,
      posSales: next,
      // The Till of a closed shift was counted from the page, not from here.
      tillPayment:
        paid > 0 && !entry.shiftClose
          ? less(entry.tillPayment, paid)
          : entry.tillPayment,
    },
  };
}
