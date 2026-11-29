/**
 * Pump meter arithmetic.
 *
 * A totalizer only ever advances. A closing reading below its opening is a data
 * error — a typo, an OCR misread, or an unauthorised reset — and must never be
 * reported as a sale. Taking `Math.abs()` of the difference turns such a
 * reading into a plausible positive figure, which is worse than a wrong sign:
 * the error becomes invisible and the shift looks healthy.
 *
 * So the delta is signed, and any backward counter blocks save/print/export
 * until it is corrected.
 */
export interface MeterCounters {
  openingKsh?: number | string | null;
  closingKsh?: number | string | null;
  openingL?: number | string | null;
  closingL?: number | string | null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Signed difference. Negative means the counter went backwards. */
export function meterDelta(opening: unknown, closing: unknown): number {
  return num(closing) - num(opening);
}

/**
 * True when either counter is below its opening. Equal readings are NOT
 * backward — a new shift inherits `opening === closing` until the first sale.
 */
export function isBackwardCounter(counters: MeterCounters): boolean {
  return (
    num(counters.closingKsh) < num(counters.openingKsh) ||
    num(counters.closingL) < num(counters.openingL)
  );
}

export function hasBackwardCounters(
  pumps: readonly MeterCounters[] | null | undefined,
): boolean {
  return Array.isArray(pumps) && pumps.some(isBackwardCounter);
}

/** First offending pump, for naming it in an operator-facing message. */
export function firstBackwardCounter(
  pumps: readonly MeterCounters[] | null | undefined,
): number {
  if (!Array.isArray(pumps)) return -1;
  return pumps.findIndex(isBackwardCounter);
}
