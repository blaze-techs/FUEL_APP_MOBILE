/* theft-anomaly.ts — pure, testable unexplained-loss detection on tank
 * readings. The book level already accounts for sales and deliveries, so fuel
 * is missing when the MEASURED level is below it by more than `thresholdPct`.
 * Comparing one reading's level with the previous one flagged every ordinary
 * day of sales as theft, and never looked at the measured level at all.
 */
import type { TankReading } from "@/react-app/lib/forecourt-features";

export interface TheftAnomaly {
  id: string;
  fuelLabel: string;
  date: string;
  fromLevel: number;
  toLevel: number;
  dropPct: number;
}

export function computeAnomalies(
  readings: TankReading[],
  thresholdPct: number,
): TheftAnomaly[] {
  if (!readings) return [];
  const byFuel = new Map<string, TankReading[]>();
  for (const r of readings) {
    if (!byFuel.has(r.fuelType)) byFuel.set(r.fuelType, []);
    byFuel.get(r.fuelType)!.push(r);
  }
  const out: TheftAnomaly[] = [];
  for (const [fuel, rows] of byFuel) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    for (const row of rows) {
      const book = row.expectedLevel ?? 0;
      const measured = row.measuredLevel ?? 0;
      if (book <= 0) continue;
      const dropPct = ((book - measured) / book) * 100;
      if (dropPct > thresholdPct) {
        out.push({
          id: `${row.id}-anomaly`,
          fuelLabel: row.label || fuel,
          date: row.date,
          fromLevel: book,
          toLevel: measured,
          dropPct,
        });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
