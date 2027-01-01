import { useEffect, useMemo, useState } from "react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useLocation } from "@/react-app/context/LocationContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { kenyaToday } from "@/react-app/config/epra-prices";
import { resolveMarketCountry } from "@/react-app/lib/station-market";
import {
  PRICING_TOWN_KEY,
  regulatorPrices,
  stationTown,
  type RegulatorPrices,
} from "@/react-app/lib/regulator-price";

/** The EPRA town and today's EPRA prices for the current station. */
export function useStationRegulator() {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const { preciseLocation } = useLocation();
  const stationId = currentStation?.id;
  const {
    data: chosen,
    setData: chooseTown,
    loading: townLoading,
  } = useCloudKV<string>(PRICING_TOWN_KEY, stationId, "");
  const isKenya =
    (currentStation?.country || resolveMarketCountry(stationId)) === "KE";
  const company = state.companyData;
  const match = useMemo(
    () =>
      isKenya
        ? stationTown({
            chosen,
            address: [
              currentStation?.location,
              company?.town,
              company?.physicalAddress,
              company?.county,
            ],
            lat: preciseLocation?.lat,
            lng: preciseLocation?.lng,
          })
        : null,
    [
      isKenya,
      chosen,
      currentStation?.location,
      company?.town,
      company?.physicalAddress,
      company?.county,
      preciseLocation?.lat,
      preciseLocation?.lng,
    ],
  );
  const town = match?.town ?? "";

  // EPRA's prices change at midnight on the 15th; look again when the day does.
  const [day, setDay] = useState(() => kenyaToday());
  useEffect(() => {
    const id = window.setInterval(() => setDay(kenyaToday()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const [found, setFound] = useState<{
    key: string;
    prices: RegulatorPrices | null;
  }>({ key: "", prices: null });
  const key = town ? `${town}|${day}` : "";
  useEffect(() => {
    if (!key) return;
    let stop = false;
    let timer = 0;
    const look = async () => {
      const prices = await regulatorPrices(town);
      if (stop) return;
      setFound({ key, prices });
      // New prices can come out hours late, and the network can be down.
      if (!prices) timer = window.setTimeout(look, 30 * 60_000);
    };
    void look();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [key, town]);

  return {
    isKenya,
    match,
    chosen,
    chooseTown,
    /** Null while loading, and when EPRA's current prices are not known. */
    official: found.key === key && key ? found.prices : null,
    loading: townLoading || Boolean(key && found.key !== key),
  };
}
