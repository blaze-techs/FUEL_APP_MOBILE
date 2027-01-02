import { useCallback, useEffect, useState } from "react";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { payWays, type PortalPaymentMethod } from "@/react-app/lib/pay-ways";
import {
  darajaConfigured,
  payheroConfigured,
} from "@/react-app/lib/integrations-client";
import {
  getKopokopoConfig,
  getMpesaConfig,
  getPayheroConfig,
} from "@/react-app/lib/mpesa-integration-service";
import { PAY_KEY } from "@/react-app/lib/reminder-letter";

/**
 * live: requests move real money. test: Safaricom's practice system, no money.
 * none: no gateway, so customers pay to the till themselves.
 */
export type GatewayState = "live" | "test" | "none";

interface Bank {
  bankName?: string;
  branchName?: string;
  accountHolder?: string;
  accountNumber?: string;
}

/** Where customers can pay, and whether the till can send requests. */
export function useTillGateway(stationId: string | undefined, bank?: Bank) {
  const [ways, setWays] = useState<PortalPaymentMethod[]>([]);
  const [gateway, setGateway] = useState<GatewayState>("none");
  const [tick, setTick] = useState(0);
  const bankKey = [
    bank?.bankName,
    bank?.branchName,
    bank?.accountHolder,
    bank?.accountNumber,
  ].join("|");

  useEffect(() => {
    let on = true;
    (async () => {
      const [mpesa, kopokopo, payhero, details] = await Promise.all([
        getMpesaConfig(stationId),
        getKopokopoConfig(stationId),
        getPayheroConfig(stationId),
        cloudStorageService.get<Parameters<typeof payWays>[0]["details"]>(
          PAY_KEY,
          stationId,
        ),
      ]);
      if (!on) return;
      setWays(payWays({ mpesa, kopokopo, bank, details }));
      const daraja = mpesa.enabled && darajaConfigured(mpesa);
      const hero = payhero.enabled && payheroConfigured(payhero);
      setGateway(
        (daraja && mpesa.environment === "production") || hero
          ? "live"
          : daraja
            ? "test"
            : "none",
      );
    })().catch(() => {
      /* the till still takes cash, and codes typed in */
    });
    return () => {
      on = false;
    };
    // `bank` is compared by its words: the object is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stationId, bankKey, tick]);

  return {
    ways,
    gateway,
    refresh: useCallback(() => setTick((n) => n + 1), []),
  };
}
