/**
 * EPRA's price comes first.
 *
 * In Kenya, petrol, diesel and kerosene have a highest allowed price for every
 * town. Whatever changes a price in this app is compared with it here: what
 * differs is asked about before it is saved, and nothing above it is saved.
 */
import { kenyaToday } from "@/react-app/config/epra-prices";
import {
  regulatorRows,
  type RegulatorPrices,
  type RegulatorRow,
} from "@/react-app/lib/regulator-price";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

export interface EpraNow extends RegulatorPrices {
  stationId: string;
}
let now: EpraNow | null = null;
/** Told by PriceAutomation, for the station that is open. */
export const setEpraNow = (v: EpraNow | null) => {
  now = v;
};
export const epraNow = (stationId?: string): EpraNow | null =>
  now && now.stationId === stationId ? now : null;

export interface PriceQuestion {
  town: string;
  validTo: string;
  rows: Array<RegulatorRow & { before: number }>;
  answer: (a: "epra" | "mine" | null) => void;
}
let asker: ((q: PriceQuestion) => void) | null = null;
export function onPriceQuestion(fn: (q: PriceQuestion) => void): () => void {
  asker = fn;
  return () => {
    if (asker === fn) asker = null;
  };
}

/** The owner was asked and keeps a lower price, until EPRA's next prices. */
export const isKept = (f: CustomFuelType, official: number, at = new Date()) =>
  f.price > 0 && f.price < official && (f.keptUntil || "") >= kenyaToday(at);

/** Fuels whose price is not EPRA's and was not agreed to. */
export function notEpra(
  list: CustomFuelType[],
  prices: RegulatorPrices["prices"],
  at = new Date(),
): RegulatorRow[] {
  return regulatorRows(list, prices).filter((r) => {
    const f = list.find((x) => x.id === r.id)!;
    return r.price !== r.official && !isKept(f, r.official, at);
  });
}

/**
 * Those that may go to EPRA's price without a question: on automatic, never
 * priced by anybody, or above what EPRA allows.
 */
export const followsEpra = (f: CustomFuelType, official: number) =>
  !f.source || f.source === "auto" || !(f.price > 0) || f.price > official;

const at = (
  list: CustomFuelType[],
  ids: string[],
  change: (f: CustomFuelType) => CustomFuelType,
) => list.map((f) => (ids.includes(f.id) ? change(f) : f));

/**
 * The list that may be saved in place of `after`, or null when the person
 * changed their mind. Everything except a price that differs passes through.
 */
export async function withEpra(
  before: CustomFuelType[],
  after: CustomFuelType[],
  stationId?: string,
): Promise<CustomFuelType[] | null> {
  const epra = epraNow(stationId);
  if (!epra || after === before) return after;
  const changed = regulatorRows(after, epra.prices).flatMap((r) => {
    const old = before.find((f) => f.id === r.id)?.price ?? 0;
    return r.price !== old && r.price > 0 ? [{ ...r, before: old }] : [];
  });
  const same = changed.filter((r) => r.price === r.official).map((r) => r.id);
  const rows = changed.filter((r) => r.price !== r.official);
  const list = same.length
    ? at(after, same, (f) => ({
        ...f,
        source: "auto" as const,
        keptUntil: undefined,
      }))
    : after;
  if (!rows.length) return list;
  const ids = rows.map((r) => r.id);
  const answer = asker
    ? await new Promise<"epra" | "mine" | null>((done) =>
        asker!({
          town: epra.town,
          validTo: epra.validTo,
          rows,
          answer: done,
        }),
      )
    : rows.some((r) => r.price > r.official)
      ? "epra"
      : "mine";
  if (!answer) return null;
  return at(list, ids, (f) => {
    const official = rows.find((r) => r.id === f.id)!.official;
    return answer === "epra" || f.price > official
      ? { ...f, price: official, source: "auto" as const, keptUntil: undefined }
      : { ...f, source: "user" as const, keptUntil: epra.validTo };
  });
}

/** For changes that run with nobody watching: never above EPRA's price. */
export function cappedAtEpra(
  list: CustomFuelType[],
  prices: RegulatorPrices["prices"],
): { list: CustomFuelType[]; capped: string[] } {
  const over = regulatorRows(list, prices).filter((r) => r.price > r.official);
  return {
    list: over.length
      ? at(
          list,
          over.map((r) => r.id),
          (f) => ({
            ...f,
            price: over.find((r) => r.id === f.id)!.official,
            source: "auto" as const,
          }),
        )
      : list,
    capped: over.map((r) => r.name),
  };
}
