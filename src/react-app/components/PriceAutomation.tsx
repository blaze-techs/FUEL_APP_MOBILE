/**
 * Applies scheduled prices and, in Auto mode, EPRA's prices. It shows nothing
 * and runs on every screen while somebody is signed in.
 */
import { useEffect, useRef } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useStationRegulator } from "@/react-app/hooks/useStationRegulator";
import { kvBusKey, kvBusPublish } from "@/react-app/hooks/useCloudKV";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { changeFuelList } from "@/react-app/lib/station-fuel-list";
import {
  CLOUD_KEYS,
  type PriceSchedule,
} from "@/react-app/lib/forecourt-features";
import {
  applyDueSchedules,
  getDuePriceSchedules,
} from "@/react-app/lib/price-schedule";
import { recordPriceChange } from "@/react-app/lib/price-history";
import { getPricingMode } from "@/react-app/lib/pricing-mode";
import { withRegulatorPrices } from "@/react-app/lib/regulator-price";
import { toastSuccess, toastWarning } from "@/react-app/lib/toast";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

const CHECK_MS = 30_000;
/** How often the saved schedules are read again when none is due. */
const REREAD_MS = 5 * 60_000;

async function savePrices(
  stationId: string,
  change: (list: CustomFuelType[]) => CustomFuelType[],
  changedBy: string,
): Promise<string[]> {
  let before: CustomFuelType[] = [];
  const after = await changeFuelList(
    stationId,
    (list) => change((before = list)),
    "PriceAutomation",
  );
  const changed = after.filter((ft) => {
    const old = before.find((b) => b.id === ft.id);
    return old && old.price !== ft.price;
  });
  for (const ft of changed)
    void recordPriceChange({
      fuelType: ft.name,
      oldPrice: before.find((b) => b.id === ft.id)?.price,
      newPrice: ft.price,
      changedBy,
      stationId,
    });
  return changed.map((ft) => `${ft.name} ${ft.price.toFixed(2)}`);
}

/** Apply every schedule that is due. Exported for tests. */
export async function runDueSchedules(
  stationId: string,
  now: Date = new Date(),
): Promise<void> {
  const schedules =
    (await cloudStorageService.getStationAuthoritative<PriceSchedule[]>(
      CLOUD_KEYS.priceSchedules,
      stationId,
    )) ?? [];
  if (!Array.isArray(schedules) || !getDuePriceSchedules(schedules, now).length)
    return;
  let outcome = applyDueSchedules(schedules, [], now);
  let sawList = false;
  const changed = await savePrices(
    stationId,
    (list) => {
      if (!list.length) return list;
      sawList = true;
      outcome = applyDueSchedules(schedules, list, now);
      return outcome.list;
    },
    "Price Scheduler",
  );
  // Without the fuel list nothing was applied, so nothing may be marked.
  if (!sawList) return;
  await cloudStorageService.set(
    CLOUD_KEYS.priceSchedules,
    outcome.schedules,
    stationId,
    { throwOnFailure: true },
  );
  kvBusPublish(
    kvBusKey(CLOUD_KEYS.priceSchedules, stationId),
    outcome.schedules,
  );
  if (changed.length)
    toastSuccess(`Scheduled price now in use: ${changed.join(", ")}`);
  if (outcome.missed.length)
    toastWarning(
      "A scheduled price was not applied. See Fuel Type Manager, Price Scheduler.",
    );
}

export function PriceAutomation(): null {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const userId = user?.id;
  const { official, match } = useStationRegulator();
  const officialRef = useRef({ official, from: match?.from });
  officialRef.current = { official, from: match?.from };

  useEffect(() => {
    if (!userId || !stationId) return;
    let stopped = false;
    let busy = false;
    let lastRead = 0;
    const check = async () => {
      if (stopped || busy || document.visibilityState === "hidden") return;
      const known = cloudStorageService.getCached<PriceSchedule[]>(
        CLOUD_KEYS.priceSchedules,
        stationId,
      );
      const due =
        Array.isArray(known) && getDuePriceSchedules(known).length > 0;
      if (!due && Date.now() - lastRead < REREAD_MS) return;
      busy = true;
      try {
        await runDueSchedules(stationId);
        lastRead = Date.now();
        // A device's own position is not proof of where the station is.
        const { official: epra, from } = officialRef.current;
        if (
          !stopped &&
          epra &&
          from !== "device" &&
          (await getPricingMode(stationId)) === "auto"
        ) {
          const changed = await savePrices(
            stationId,
            (list) => withRegulatorPrices(list, epra.prices),
            `EPRA, ${epra.town}`,
          );
          if (changed.length)
            toastSuccess(
              `EPRA prices for ${epra.town} now in use: ${changed.join(", ")}`,
            );
        }
      } catch (error) {
        // Offline or not signed in any more: the next check tries again.
        console.warn("[PriceAutomation]", error);
      } finally {
        busy = false;
      }
    };
    void check();
    const id = window.setInterval(check, CHECK_MS);
    const now = () => void check();
    document.addEventListener("visibilitychange", now);
    window.addEventListener("online", now);
    return () => {
      stopped = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("online", now);
    };
  }, [userId, stationId, official]);

  return null;
}
