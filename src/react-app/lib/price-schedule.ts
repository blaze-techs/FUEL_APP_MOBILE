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
    const fuel = findInFuelList(next, s.fuelType || s.label);
    const late = now.getTime() - Date.parse(s.effectiveOn) > MAX_LATE_MS;
    if (!fuel || late || !(Number(s.price) > 0)) {
      const row: PriceSchedule = {
        ...s,
        status: "missed",
        missedReason: !fuel
          ? "This fuel is no longer in your fuel list"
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
      appliedToPrice: Number(s.price),
    };
    next = withPrice(next, s.fuelType || s.label, Number(s.price), "scheduled");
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
