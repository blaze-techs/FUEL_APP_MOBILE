import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/supabase/client";
import { isWindowVisible } from "@/react-app/lib/visibility";

export interface UnclaimedPayment {
  id: string;
  amount: number;
  phone: string;
  receipt: string;
  request: string;
  at: string;
}

/**
 * M-PESA requests of the till that were paid, but are on no sale: the page was
 * closed, or somebody stopped waiting. Without this list the money is there and
 * nobody knows what for.
 */
export function useUnclaimedPayments(
  stationId: string | undefined,
  /** Requests and codes already on a sale. */
  claimed: Set<string>,
) {
  const [rows, setRows] = useState<UnclaimedPayment[]>([]);
  const load = useCallback(async () => {
    if (!stationId) return setRows([]);
    const since = new Date(Date.now() - 3 * 864e5).toISOString();
    const { data, error } = await supabase
      .from("payment_transactions")
      .select(
        "id,amount,customer_phone,mpesa_receipt,checkout_request_id,provider_reference,confirmed_at,metadata",
      )
      .eq("station_id", stationId)
      .eq("status", "confirmed")
      .gte("confirmed_at", since)
      .order("confirmed_at", { ascending: false })
      .limit(50);
    if (error || !Array.isArray(data)) return;
    setRows(
      data
        .filter((r: any) => r.metadata?.source === "till")
        .map((r: any) => ({
          id: String(r.id),
          amount: Number(r.amount) || 0,
          phone: String(r.customer_phone || ""),
          receipt: String(r.mpesa_receipt || ""),
          request: String(r.checkout_request_id || r.provider_reference || ""),
          at: String(r.confirmed_at || ""),
        })),
    );
  }, [stationId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => isWindowVisible() && void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);
  return {
    unclaimed: rows.filter(
      (r) => !claimed.has(r.request) && !(r.receipt && claimed.has(r.receipt)),
    ),
    reload: load,
  };
}
