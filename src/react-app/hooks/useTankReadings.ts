import { useMemo } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  CLOUD_KEYS,
  type TankReading,
} from "@/react-app/lib/forecourt-features";
import { bookStock, readingsFromShifts } from "@/react-app/lib/tank-book";

/** Typed and gauge readings together with the dipsticks of the shifts. */
export function useTankReadings(stationId: string | undefined) {
  const { state } = useFuel();
  const { data, setData, loading } = useCloudKV<TankReading[]>(
    CLOUD_KEYS.tankReadings,
    stationId,
    [],
  );
  const typed = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const readings = useMemo(
    () =>
      [
        ...typed,
        ...readingsFromShifts(state.salesHistory, state.offloadingRecords),
      ].sort((a, b) => (a.date < b.date ? 1 : -1)),
    [typed, state.salesHistory, state.offloadingRecords],
  );
  const book = useMemo(
    () => bookStock(state.salesHistory, state.offloadingRecords, typed),
    [state.salesHistory, state.offloadingRecords, typed],
  );
  return { readings, typed, setTyped: setData, book, loading };
}
