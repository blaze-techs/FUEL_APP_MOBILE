import { normalizeFuelType, getFuelCode } from "@/react-app/config/pricing";

export interface ScannedPumpInput {
  name?: string | null;
  fuelType?: string | null;
  openingReading?: number | null;
  closingReading?: number | null;
  openingLitres?: number | null;
  closingLitres?: number | null;
}

export interface PumpRow {
  [key: string]: string | number;
  id: string;
  name?: string;
  openingKsh: number;
  closingKsh: number;
  openingL: number;
  closingL: number;
  salesL: number;
  salesKsh: number;
}

export interface MergeScannedPumpsArgs {
  pumps: ScannedPumpInput[];
  working: Record<string, PumpRow[]>;
  fuelTypes: string[];
  /** A saved previous shift locks opening counters, so only closings move. */
  continuityLocked?: boolean;
  makeId?: (code: string, index: number) => string;
}

export interface MergeScannedPumpsResult {
  working: Record<string, PumpRow[]>;
  unmatched: string[];
  created: number;
  matched: number;
}

const defaultMakeId = (code: string, index: number) =>
  `${code}-${index}-${Math.random().toString(36).slice(2, 6)}`;

function normaliseId(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-");
}

/** Match a plain photographed nozzle number to legacy IDs such as PMS-1. */
function sameMeterIdentity(left: unknown, right: unknown): boolean {
  const a = normaliseId(left);
  const b = normaliseId(right);
  if (!a || !b) return false;
  if (a === b) return true;
  const plainNumber = (value: string) => value.match(/^0*(\d{1,3})$/)?.[1];
  const suffixNumber = (value: string) =>
    value.match(/(?:^|-)0*(\d{1,3})$/)?.[1];
  const plainA = plainNumber(a);
  const plainB = plainNumber(b);
  return Boolean(
    (plainA && suffixNumber(b) === plainA) ||
    (plainB && suffixNumber(a) === plainB),
  );
}

/**
 * Place scanned pump readings onto the station's pump rows.
 *
 * A reading is never assigned by row order: it must either name a pump or
 * match exactly one row's opening meter. The one addition is an
 * operator-assigned fuel type - the review screen asks for it precisely
 * because a photographed sheet does not say which product a nozzle draws. Once
 * the operator has said so, the sheet is the only record of that pump, so the
 * row is created rather than the reading being discarded.
 */
export function mergeScannedPumps({
  pumps,
  working,
  fuelTypes,
  continuityLocked = false,
  makeId = defaultMakeId,
}: MergeScannedPumpsArgs): MergeScannedPumpsResult {
  const next: Record<string, PumpRow[]> = {};
  for (const fuelType of fuelTypes) {
    next[fuelType] = [...(working[fuelType] || [])];
  }

  const unmatched: string[] = [];
  let created = 0;
  let matched = 0;

  for (const pump of pumps || []) {
    const explicitType = normalizeFuelType(pump.fuelType || "");
    const stableScannedId = normaliseId(pump.name);
    if (continuityLocked && stableScannedId) {
      const lockedMatches: Array<{ fuelType: string; index: number }> = [];
      for (const fuelType of fuelTypes) {
        if (explicitType && fuelType !== explicitType) continue;
        (next[fuelType] || []).forEach((row, index) => {
          if (
            sameMeterIdentity(row.id, stableScannedId) ||
            sameMeterIdentity(row.name, stableScannedId)
          )
            lockedMatches.push({ fuelType, index });
        });
      }
      if (lockedMatches.length === 1) {
        const { fuelType, index } = lockedMatches[0];
        const row = next[fuelType][index];
        const closingKsh = Number(pump.closingReading);
        const closingL = Number(pump.closingLitres);
        if (
          pump.closingReading == null ||
          pump.closingLitres == null ||
          !Number.isFinite(closingKsh) ||
          !Number.isFinite(closingL)
        ) {
          unmatched.push(
            `${pump.name} (closing KSh or litre reading is missing)`,
          );
          continue;
        }
        // The previous shift's closing counter is the default opening only
        // when the new shift record omits its Bottom/opening reading. If the
        // record supplies an opening, preserve it exactly so continuity
        // differences remain visible instead of being silently overwritten.
        const openingKsh =
          pump.openingReading == null
            ? Number(row.closingKsh)
            : Number(pump.openingReading);
        const openingL =
          pump.openingLitres == null
            ? Number(row.closingL)
            : Number(pump.openingLitres);
        if (
          !Number.isFinite(openingKsh) ||
          !Number.isFinite(openingL) ||
          closingKsh < openingKsh ||
          closingL < openingL
        ) {
          unmatched.push(
            `${pump.name} (missing or backward meter counter; correct the source reading before applying)`,
          );
          continue;
        }
        const salesKsh =
          Math.round((closingKsh - openingKsh + Number.EPSILON) * 100) / 100;
        const salesL =
          Math.round((closingL - openingL + Number.EPSILON) * 100) / 100;
        next[fuelType][index] = {
          ...row,
          name: pump.name || row.name,
          openingKsh,
          openingL,
          closingKsh,
          closingL,
          salesL,
          salesKsh,
        };
        matched += 1;
        continue;
      }
      if (lockedMatches.length > 1) {
        unmatched.push(
          `${pump.name} (meter ID is ambiguous in the station configuration)`,
        );
        continue;
      }
    }
    const rawReadings = [
      pump.openingReading,
      pump.closingReading,
      pump.openingLitres,
      pump.closingLitres,
    ];
    const missing = rawReadings.some(
      (value) =>
        value === null ||
        value === undefined ||
        !Number.isFinite(Number(value)),
    );
    if (missing) {
      unmatched.push(
        `${pump.name || "Unlabelled pump"} (one or more of opening/closing KSh/litre readings is missing)`,
      );
      continue;
    }
    const openingKsh = Number(pump.openingReading);
    const closingKsh = Number(pump.closingReading);
    const openingL = Number(pump.openingLitres);
    const closingL = Number(pump.closingLitres);
    if (closingKsh < openingKsh || closingL < openingL) {
      unmatched.push(
        `${pump.name || "Unlabelled pump"} (backward meter counter; correct the source reading before applying)`,
      );
      continue;
    }

    const candidates: Array<{
      fuelType: string;
      index: number;
      score: number;
    }> = [];
    for (const fuelType of fuelTypes) {
      if (explicitType && fuelType !== explicitType) continue;
      next[fuelType].forEach((row, index) => {
        const rowKsh = Number(row.openingKsh || 0);
        const rowL = Number(row.openingL || 0);
        const kshMatches =
          openingKsh > 0 && Math.abs(rowKsh - openingKsh) <= 0.05;
        const litresMatches = openingL > 0 && Math.abs(rowL - openingL) <= 0.05;
        if (kshMatches && (openingL <= 0 || litresMatches))
          candidates.push({ fuelType, index, score: 3 });
        else if (kshMatches) candidates.push({ fuelType, index, score: 2 });
        else if (litresMatches) candidates.push({ fuelType, index, score: 1 });
      });
    }

    const scannedId = normaliseId(pump.name);
    const idMatches: Array<{ fuelType: string; index: number }> = [];
    for (const fuelType of fuelTypes) {
      if (explicitType && fuelType !== explicitType) continue;
      next[fuelType].forEach((row, index) => {
        if (
          scannedId &&
          (sameMeterIdentity(row.id, scannedId) ||
            sameMeterIdentity(row.name, scannedId))
        )
          idMatches.push({ fuelType, index });
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    const bestScore = candidates[0]?.score;
    const bestMatches = candidates.filter((c) => c.score === bestScore);
    const match =
      idMatches.length === 1
        ? { fuelType: idMatches[0].fuelType, index: idMatches[0].index }
        : idMatches.length > 1
          ? null
          : bestMatches.length === 1
            ? { fuelType: bestMatches[0].fuelType, index: bestMatches[0].index }
            : null;

    if (match) {
      const row = next[match.fuelType][match.index];
      const appliedOpeningKsh = continuityLocked
        ? Number(row.closingKsh || 0)
        : openingKsh;
      const appliedOpeningL = continuityLocked
        ? Number(row.closingL || 0)
        : openingL;
      next[match.fuelType][match.index] = {
        ...row,
        name: pump.name || row.name,
        openingKsh: appliedOpeningKsh,
        closingKsh,
        openingL: appliedOpeningL,
        closingL,
        salesL:
          Math.round((closingL - appliedOpeningL + Number.EPSILON) * 100) / 100,
        salesKsh:
          Math.round((closingKsh - appliedOpeningKsh + Number.EPSILON) * 100) /
          100,
      };
      matched += 1;
      continue;
    }

    if (explicitType) {
      const code = getFuelCode(explicitType) || explicitType.toUpperCase();
      // A sheet may name a product the station has not configured yet; the
      // reading still belongs somewhere rather than throwing mid-scan.
      if (!next[explicitType]) next[explicitType] = [];
      const rows = next[explicitType];
      const stableId = normaliseId(pump.name);
      const stableIdAlreadyUsed = stableId
        ? Object.values(next).some((items) =>
            items.some((row) => normaliseId(row.id) === stableId),
          )
        : false;
      rows.push({
        // Keep the photographed meter label as its persistent identity when
        // possible, so the next shift can match the same physical nozzle.
        id:
          stableId && !stableIdAlreadyUsed
            ? stableId
            : makeId(code, rows.length + 1),
        name: pump.name || undefined,
        openingKsh,
        closingKsh,
        openingL,
        closingL,
        salesL: closingL - openingL,
        salesKsh: closingKsh - openingKsh,
      });
      created += 1;
      continue;
    }

    unmatched.push(`${pump.name || "Unlabelled pump"} (no fuel type assigned)`);
  }

  return { working: next, unmatched, created, matched };
}

/**
 * Decide BEFORE applying. Applying ends by clearing the scan result, so a
 * review requested afterwards has nothing left to show. This is a dry run:
 * mergeScannedPumps works on copies, so nothing is written.
 */
export function scannedPumpsNeedReview(args: MergeScannedPumpsArgs): boolean {
  return mergeScannedPumps(args).unmatched.length > 0;
}
