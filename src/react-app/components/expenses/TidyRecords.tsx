/** Runs the clean-up of lib/tidy-records for the owner or a manager. */
import { useEffect, useRef } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import {
  REMOVED_KEY,
  tidyDeliveries,
  tidyExpenses,
  withRemoved,
} from "@/react-app/lib/tidy-records";
import { toastSuccess } from "@/react-app/lib/toast";

export default function TidyRecords() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { state, dispatch } = useFuel();
  const { data, setData, loading } = useCloudKV<any[] | null>(
    "expenses_data",
    stationId,
    null,
  );
  const { salesHistory: history, offloadingRecords: deliveries } = state;
  const latest = useRef({ history, deliveries });
  latest.current = { history, deliveries };
  const busy = useRef(false);
  useEffect(() => {
    if (!stationId || loading || busy.current) return;
    // The shifts have not arrived: what is on them is not known yet.
    if (!Object.keys(history || {}).length && !data?.length) return;
    const timer = setTimeout(async () => {
      const at = new Date().toISOString();
      const now = latest.current;
      const e = tidyExpenses(data, now.history, at);
      const d = tidyDeliveries(now.deliveries, at);
      const removed = [...e.removed, ...d.removed];
      if (!removed.length && e.expenses === data) return;
      busy.current = true;
      try {
        if (removed.length) {
          // Kept first, and only then taken out.
          const kept = await cloudStorageService.getStationAuthoritative<any[]>(
            REMOVED_KEY,
            stationId,
          );
          await cloudStorageService.set(
            REMOVED_KEY,
            withRemoved(kept, removed, at),
            stationId,
            { throwOnFailure: true },
          );
        }
        if (e.removed.length || e.expenses !== data)
          setData((l) => tidyExpenses(l, latest.current.history, at).expenses);
        if (d.removed.length)
          dispatch({
            type: "SET_OFFLOADING_RECORDS",
            payload: tidyDeliveries(latest.current.deliveries, at).deliveries,
          });
        if (removed.length)
          toastSuccess(
            `${removed.length} ${removed.length === 1 ? "record that was" : "records that were"} double or said nothing ${removed.length === 1 ? "is" : "are"} taken out. See Expenses, Taken out.`,
          );
      } catch (err) {
        console.warn("[tidy] not now:", err);
      } finally {
        busy.current = false;
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [stationId, loading, data, history, deliveries, setData, dispatch]);
  return null;
}
