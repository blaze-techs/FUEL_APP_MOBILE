import type { PriceSchedule } from "@/react-app/lib/forecourt-features";
import { findInFuelList, withPrice } from "@/react-app/lib/station-fuel-list";
import type { CustomFuelType } from "@/react-app/components/FuelTypesManager";

/** Older than this, a change is not applied by itself: the owner decides. */
export const MAX_LATE_MS = 24 * 60 * 60 * 1000;

const confirmed = (s: PriceSchedule) =>
  Boolean(s.verificationConfirmedAt || s.mfaVerifiedAt);

export function getDuePriceSchedules(
  schedules: PriceSchedule[],
  now: Date = new Date(),
): PriceSchedule[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  return schedules.filter((s) => {
    if (s?.status !== "pending" || !confirmed(s)) return false;
    const effectiveMs = Date.parse(s.effectiveOn);
    return Number.isFinite(effectiveMs) && effectiveMs <= nowMs;
  });
}

export function isValidFutureSchedule(
  effectiveOn: string,
  now: Date = new Date(),
): boolean {
  const effectiveMs = Date.parse(effectiveOn);
  const nowMs = now.getTime();
  return (
    Number.isFinite(effectiveMs) &&
    Number.isFinite(nowMs) &&
    effectiveMs > nowMs
  );
}

/** The fuel a change is for; older changes only have its name. */
export function scheduledFuel(
  list: CustomFuelType[],
  s: Pick<PriceSchedule, "fuelId" | "fuelType" | "label">,
): CustomFuelType | undefined {
  return s.fuelId
    ? list.find((f) => f.id === s.fuelId)
    : findInFuelList(list, s.fuelType || s.label);
}

/** The price to set. The way back uses what was really charged before. */
const priceOf = (s: PriceSchedule, first?: PriceSchedule) =>
  first?.status === "applied" && Number(first.appliedFromPrice) > 0
    ? Number(first.appliedFromPrice)
    : Number(s.price);

export interface PlannedPrice {
  fuel: Pick<CustomFuelType, "id" | "name" | "price">;
  price: number;
}

/**
 * The list with new changes in it. A waiting change of the same fuel at the
 * same minute is replaced, and so is the one being edited. With `until`, every
 * fuel also gets a change back to the price it has now.
 */
export function withPlanned(
  schedules: PriceSchedule[],
  planned: PlannedPrice[],
  at: string,
  opts: {
    until?: string;
    note?: string;
    replaces?: string;
    now?: Date;
    newId?: () => string;
  } = {},
): PriceSchedule[] {
  const made = (opts.now ?? new Date()).toISOString();
  const newId = opts.newId ?? (() => `ps_${crypto.randomUUID()}`);
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  const rows = planned.flatMap(({ fuel, price }) => {
    const row: PriceSchedule = {
      id: newId(),
      fuelId: fuel.id,
      fuelType: fuel.name,
      label: fuel.name,
      price,
      effectiveOn: at,
      status: "pending",
      createdAt: made,
      verificationConfirmedAt: made,
      ...(opts.note && { note: opts.note }),
    };
    if (!opts.until) return [row];
    return [
      row,
      {
        ...row,
        id: newId(),
        price: fuel.price,
        effectiveOn: opts.until,
        undoes: row.id,
      },
    ];
  });
  const same = (a: PriceSchedule) =>
    a.status === "pending" &&
    rows.some(
      (r) =>
        minute(r.effectiveOn) === minute(a.effectiveOn) &&
        (a.fuelId ? a.fuelId === r.fuelId : a.fuelType === r.fuelType),
    );
  const gone = new Set(
    schedules.filter((s) => s.id === opts.replaces || same(s)).map((s) => s.id),
  );
  return [
    ...schedules.filter(
      (s) =>
        !gone.has(s.id) &&
        !(s.undoes && gone.has(s.undoes) && s.status === "pending"),
    ),
    ...rows,
  ];
}

/** Cancel a change, and with a temporary price also the way back. */
export function withCancelled(
  schedules: PriceSchedule[],
  id: string,
  now = new Date(),
): PriceSchedule[] {
  return schedules.map((s) =>
    s.status === "pending" && (s.id === id || s.undoes === id)
      ? { ...s, status: "cancelled", cancelledAt: now.toISOString() }
      : s,
  );
}

/** Midnight at the start of the next 15th: when EPRA's prices change. */
export function nextRegulatorDay(now = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), 15);
  return d > now ? d : new Date(now.getFullYear(), now.getMonth() + 1, 15);
}

export interface ScheduleOutcome {
  list: CustomFuelType[];
  schedules: PriceSchedule[];
  applied: PriceSchedule[];
  missed: PriceSchedule[];
}

/**
 * Work out every change that is due. Changes are applied oldest first, so the
 * latest one decides the price. One that is more than a day late, or whose fuel
 * no longer exists, is marked "missed" and leaves the price alone.
 */
export function applyDueSchedules(
  schedules: PriceSchedule[],
  list: CustomFuelType[],
  now: Date = new Date(),
): ScheduleOutcome {
  const due = getDuePriceSchedules(schedules, now).sort(
    (a, b) => Date.parse(a.effectiveOn) - Date.parse(b.effectiveOn),
  );
  const done = new Map<string, PriceSchedule>();
  const applied: PriceSchedule[] = [];
  const missed: PriceSchedule[] = [];
  let next = list;
  for (const s of due) {
    const fuel = scheduledFuel(next, s);
    // The way back from a temporary price that was never used: nothing to undo.
    const first = s.undoes
      ? (done.get(s.undoes) ?? schedules.find((x) => x.id === s.undoes))
      : undefined;
    const other =
      first && first.status !== "pending" && first.status !== "applied"
        ? "The temporary price was not used"
        : first?.status === "applied" &&
            fuel &&
            fuel.price !== first.appliedToPrice
          ? "Somebody set another price in between"
          : "";
    if (other) {
      done.set(s.id, {
        ...s,
        status: "cancelled",
        cancelledAt: now.toISOString(),
        missedReason: other,
      });
      continue;
    }
    const price = priceOf(s, first);
    const late = now.getTime() - Date.parse(s.effectiveOn) > MAX_LATE_MS;
    if (!fuel || late || !(price > 0)) {
      const row: PriceSchedule = {
        ...s,
        status: "missed",
        missedReason: !fuel
          ? "This fuel is no longer in your fuel list"
          : !(price > 0)
            ? "It has no price"
            : "FuelPro was not open within a day of this time",
      };
      done.set(s.id, row);
      missed.push(row);
      continue;
    }
    const row: PriceSchedule = {
      ...s,
      status: "applied",
      appliedAt: now.toISOString(),
      appliedFromPrice: fuel.price,
      appliedFromSource: fuel.source,
      appliedToPrice: price,
    };
    next = s.fuelId
      ? next.map((f) =>
          f.id === fuel.id
            ? {
                ...f,
                price,
                source: first?.appliedFromSource ?? ("scheduled" as const),
              }
            : f,
        )
      : withPrice(next, s.fuelType || s.label, price, "scheduled");
    done.set(s.id, row);
    applied.push(row);
  }
  return {
    list: next,
    schedules: done.size
      ? schedules.map((s) => done.get(s.id) ?? s)
      : schedules,
    applied,
    missed,
  };
}
