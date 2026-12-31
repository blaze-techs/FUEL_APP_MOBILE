import { useEffect, useState } from "react";
import {
  loadShopSales,
  type ShopSalesResult,
} from "@/react-app/lib/shop-sales";

const EMPTY: ShopSalesResult = { sales: [], incomplete: false };

/** Shop sales between two business days (YYYY-MM-DD), inclusive. */
export function useShopSales(
  stationId: string | undefined,
  from: string,
  to: string,
): ShopSalesResult {
  const [result, setResult] = useState<ShopSalesResult>(EMPTY);
  useEffect(() => {
    let cancelled = false;
    // Never show one station's or period's figures under another.
    setResult(EMPTY);
    if (!stationId || !from || !to || from > to) return;
    loadShopSales(stationId, from, to)
      .then((r) => !cancelled && setResult(r))
      .catch(() => !cancelled && setResult({ sales: [], incomplete: true }));
    return () => {
      cancelled = true;
    };
  }, [stationId, from, to]);
  return result;
}
