/**
 * Asks when a price is not EPRA's: before it is saved, and when the station is
 * already selling at another one.
 */
import { Fuel, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { inputClass } from "@/react-app/components/ui/Bits";
import Teleport from "@/react-app/components/ui/Teleport";
import { EPRA_TOWNS, kenyaToday } from "@/react-app/config/epra-prices";
import type { useStationRegulator } from "@/react-app/hooks/useStationRegulator";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import {
  notEpra,
  onPriceQuestion,
  type PriceQuestion,
} from "@/react-app/lib/epra-guard";

const TOWNS = EPRA_TOWNS.map((t) => t.town).sort((a, b) => a.localeCompare(b));
const ksh = (n: number) => `KSh ${n.toFixed(2)}`;
const LATER = "fuelpro_epra_later";

export function PriceGuard({
  stationId,
  regulator,
  onUse,
  onKeep,
}: {
  stationId: string;
  regulator: ReturnType<typeof useStationRegulator>;
  onUse: (ids: string[]) => void;
  onKeep: (ids: string[]) => void;
}) {
  const [q, setQ] = useState<PriceQuestion | null>(null);
  useEffect(
    () =>
      onPriceQuestion((next) =>
        setQ((old) => {
          old?.answer(null);
          return next;
        }),
      ),
    [],
  );
  const say = (a: "epra" | "mine" | null) => {
    q?.answer(a);
    setQ(null);
  };

  const { fuelTypes, loading } = useStationFuelTypes(stationId);
  const { official, match, isKenya, chooseTown, chosen } = regulator;
  const rows = useMemo(
    () => (official ? notEpra(fuelTypes, official.prices) : []),
    [fuelTypes, official],
  );
  const today = `${stationId}|${kenyaToday()}`;
  const [later, setLater] = useState(() => {
    try {
      return localStorage.getItem(LATER) || "";
    } catch {
      return "";
    }
  });
  const wait = () => {
    setLater(today);
    try {
      localStorage.setItem(LATER, today);
    } catch {
      /* asked again after a reload */
    }
  };
  const [town, setTown] = useState("");
  const askTown =
    isKenya &&
    !regulator.loading &&
    !chosen &&
    (!match || match.from === "device");
  const show =
    isKenya &&
    !loading &&
    fuelTypes.length > 0 &&
    later !== today &&
    (askTown || rows.length > 0);

  const over = q?.rows.some((r) => r.price > r.official);
  return (
    <>
      {q && (
        <Teleport>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="EPRA's price"
            className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4"
          >
            <div className="w-full max-w-md space-y-3 rounded-xl bg-white p-5 text-sm text-gray-800 shadow-2xl dark:bg-gray-800 dark:text-gray-100">
              <h2 className="text-lg font-semibold">
                {over ? "Above EPRA's price" : "This is not EPRA's price"}
              </h2>
              <ul className="space-y-1">
                {q.rows.map((r) => (
                  <li key={r.id}>
                    <b>{r.name}</b>: you entered {ksh(r.price)}. EPRA&apos;s
                    price for {q.town} is <b>{ksh(r.official)}</b>.
                  </li>
                ))}
              </ul>
              <p>
                {over
                  ? "EPRA does not allow a higher price than its own."
                  : `You may sell for less. You will be asked again after ${q.validTo}.`}
              </p>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => say(null)}
                >
                  Cancel
                </button>
                {!over && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => say("mine")}
                  >
                    Keep my lower price
                  </button>
                )}
                <button
                  type="button"
                  autoFocus
                  className="btn btn-primary"
                  onClick={() => say("epra")}
                >
                  Use EPRA&apos;s price
                </button>
              </div>
            </div>
          </div>
        </Teleport>
      )}
      {show && !q && (
        <section
          aria-label="EPRA's prices"
          className="fixed inset-x-3 bottom-24 z-40 mx-auto max-w-md space-y-3 rounded-xl border border-amber-500 bg-white p-4 text-sm text-gray-800 shadow-2xl dark:bg-gray-800 dark:text-gray-100 md:bottom-6 md:left-6 md:mx-0"
        >
          <div className="flex items-start gap-2">
            <Fuel size={18} className="mt-0.5 shrink-0 text-amber-500" />
            <h2 className="flex-1 font-semibold">
              {askTown
                ? "Which town is the station in?"
                : "Your prices are not EPRA's"}
            </h2>
            <button type="button" aria-label="Not today" onClick={wait}>
              <X size={18} />
            </button>
          </div>
          {askTown ? (
            <>
              <p>
                EPRA has another price for every town. Yours then follow it by
                themselves.
              </p>
              <div className="flex gap-2">
                <select
                  aria-label="Town"
                  className={`${inputClass} flex-1`}
                  value={town || match?.town || ""}
                  onChange={(e) => setTown(e.target.value)}
                >
                  <option value="">Choose a town</option>
                  {TOWNS.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!town && !match}
                  onClick={() => chooseTown(town || match!.town)}
                >
                  Save
                </button>
              </div>
            </>
          ) : (
            <>
              <ul className="space-y-1">
                {rows.map((r) => (
                  <li key={r.id}>
                    {r.name}: {ksh(r.price)}, EPRA for {official!.town}{" "}
                    <b>{ksh(r.official)}</b>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onUse(rows.map((r) => r.id))}
                >
                  Use EPRA&apos;s prices
                </button>
                {rows.every((r) => r.price < r.official) && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => onKeep(rows.map((r) => r.id))}
                  >
                    Keep mine
                  </button>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
