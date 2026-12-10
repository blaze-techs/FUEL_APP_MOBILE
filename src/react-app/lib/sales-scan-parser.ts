/**
 * Deterministic parser for handwritten fuel-station sales sheets.
 *
 * Handwritten forecourt pattern:
 *   opening KSh - opening litres
 *   closing KSh - closing litres
 *   sales KSh
 *
 * High confidence requires independent arithmetic agreement. Small OCR
 * discrepancies are retained as MEDIUM confidence rather than discarded.
 */
import { normalizeFuelType } from "@/react-app/config/pricing";

const roundMeterDelta = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export interface SalesSheetPump {
  name: string;
  fuelType: string;
  openingReading: number;
  closingReading: number;
  openingLitres: number;
  closingLitres: number;
  salesAmount: number;
  salesLitres: number;
  direction: "increasing" | "decreasing" | "unknown";
  confidence: "high" | "medium" | "low";
}

export interface SalesSheetExpense {
  name: string;
  amount: number;
}
export interface SalesSheetTank {
  fuelType: string;
  opening?: number;
  closing?: number;
}
export interface SalesSheetFields {
  date?: string;
  shift?: string;
  pumps: SalesSheetPump[];
  expenses: SalesSheetExpense[];
  totalSales?: number;
  tillAmount?: number;
  cashAmount?: number;
  /** Per-litre fuel prices (canonical fuel type → price). */
  fuelPricing: Record<string, number>;
  /** Tank inventory opening/closing dips per fuel type. */
  tanks: SalesSheetTank[];
  otherDetails: Array<{ label: string; value: number }>;
  confidence: "high" | "medium" | "low";
  notes: string[];
}

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function fixNumericConfusions(raw: string): string {
  return raw
    .replace(/(?<=\d)[Oo](?=\d)/g, "0")
    .replace(/(?<=\d)[Oo](?=\D|$)/g, "0")
    .replace(/(?<=\d)[lI](?=\d)/g, "1")
    .replace(/(?<=\d)[lI](?=\D|$)/g, "1")
    .replace(/[−–—]/g, "-");
}
function toNumber(raw: string | undefined | null): number {
  const n = Number.parseFloat(
    fixNumericConfusions(String(raw ?? ""))
      .replace(/[^\d.,-]/g, "")
      .replace(/,/g, ""),
  );
  return Number.isFinite(n) ? n : 0;
}
function iso(y: number, m: number, d: number): string | undefined {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31)
    return undefined;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function parseSalesSheetDate(raw: string): string | undefined {
  const s = raw
    .trim()
    .replace(/(\d+)(st|nd|rd|th)/gi, "$1")
    .replace(/(?<=[\d\-/.])\)(?=\d)/g, "1")
    .replace(/(?<=[\d\-/.])[lI](?=\d)/g, "1");
  let m = s.match(/(\d{1,2})\s+([A-Za-z]{3,9}),?\s*(\d{4})/);
  if (m && MONTHS[m[2].toLowerCase()])
    return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = s.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s*(\d{4})/);
  if (m && MONTHS[m[1].toLowerCase()])
    return iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) {
    const a = +m[1],
      b = +m[2],
      y = +m[3];
    return a > 12 ? iso(y, b, a) : b > 12 ? iso(y, a, b) : iso(y, b, a);
  }
  return undefined;
}
function numericGroups(line: string): string[] {
  const t = fixNumericConfusions(line).split(/\s+/).filter(Boolean),
    out: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const token = t[i];
    if (!/^\d[\d,.]*$/.test(token)) continue;
    if (/^\d{1,3}$/.test(token)) {
      const parts = [token];
      let j = i + 1;
      while (j < t.length && /^\d{3}(?:\.\d+)?$/.test(t[j])) {
        parts.push(t[j]);
        j++;
      }
      if (
        parts.length > 1 &&
        (/^\d{1,2}$/.test(token) || /\.\d+$/.test(parts[parts.length - 1]))
      ) {
        out.push(parts.join(""));
        i = j - 1;
        continue;
      }
    }
    out.push(token);
  }
  return out;
}
function numericValues(line: string): number[] {
  return numericGroups(line)
    .map(toNumber)
    .filter((n) => Number.isFinite(n) && n > 0);
}
function numericValuesIncludingZero(line: string): number[] {
  return numericGroups(line)
    .map(toNumber)
    .filter((n) => Number.isFinite(n) && n >= 0);
}
function meterPairFromLine(line: string): [number, number] | null {
  const p = fixNumericConfusions(line).split(/\s*-\s*/);
  if (p.length !== 2) return null;
  const a = numericValues(p[0]),
    b = numericValues(p[1]);
  if (a.length !== 1 || b.length !== 1 || a[0] < 1000 || b[0] < 1000)
    return null;
  return [a[0], b[0]];
}
function buildPump(
  name: string,
  fuelType: string,
  openingKsh: number,
  closingKsh: number,
  openingLitres: number,
  closingLitres: number,
  confidence: SalesSheetPump["confidence"],
): SalesSheetPump {
  return {
    name,
    fuelType,
    openingReading: openingKsh,
    closingReading: closingKsh,
    openingLitres,
    closingLitres,
    // Keep signed deltas: a decreasing totalizer is an error, never positive sales.
    salesAmount: roundMeterDelta(closingKsh - openingKsh),
    salesLitres: roundMeterDelta(closingLitres - openingLitres),
    direction:
      closingKsh > openingKsh
        ? "increasing"
        : closingKsh < openingKsh
          ? "decreasing"
          : "unknown",
    confidence:
      closingKsh < openingKsh || closingLitres < openingLitres
        ? "low"
        : confidence,
  };
}
function addUniquePump(pumps: SalesSheetPump[], pump: SalesSheetPump): void {
  if (
    !pumps.some(
      (p) =>
        Math.abs(p.openingReading - pump.openingReading) <= 100 &&
        Math.abs(p.closingReading - pump.closingReading) <= 100 &&
        Math.abs(p.openingLitres - pump.openingLitres) <= 2 &&
        Math.abs(p.closingLitres - pump.closingLitres) <= 2,
    )
  )
    pumps.push(pump);
}
function labelledAmount(text: string, labelRe: RegExp): number | undefined {
  // Wrap the label source in a non-capturing group so a trailing \b binds to
  // the whole alternation. Without it, a bare /cash|cach/ matches "Cash" but
  // the \b attaches to "cach" only, so the number group is never captured and
  // toNumber(undefined) crashed the entire scan.
  const m = text.match(
    new RegExp(
      `\\b(?:${labelRe.source})\\b\\s*[:=\\-–]?\\s*([\\d,.]{1,18})`,
      "i",
    ),
  );
  if (!m || m[1] === undefined) return undefined;
  const n = toNumber(m[1]);
  return n >= 0 ? n : undefined;
}
const MIN_METER_KSH = 1000;
const EXPENSE_WORD_RE =
  /^(?:supp|lunch|gener|salon|boss|bank|kcb|amref|water|trans|elec|airt|labo|sala|serv|till|cash|total|petr|dies)/i;

function explicitPumpId(line: string): { id: string; rest: string } | null {
  const m = line.match(/^([A-Za-z]{1,8}[\s-]?\d{1,3})\b[\s:;-]*(.*)$/);
  if (!m) return null;
  return { id: m[1].toUpperCase().replace(/\s+/g, "-"), rest: m[2] };
}
function fuelFromText(line: string): string {
  const f = line.match(
    /\b(petrol|pms|diesel|ago|kerosene|ik|lpg|v[- ]?power|premium\s+diesel|cng)\b/i,
  )?.[1];
  return f ? normalizeFuelType(f) || f.toLowerCase() : "";
}
function salesMatchesDelta(delta: number, written: number): boolean {
  return Math.abs(delta - written) <= Math.max(0.05, delta * 0.000001);
}

/** A per-litre fuel price: small money-per-litre, never a totalizer or volume. */
function isPlausibleLitrePrice(value: number): boolean {
  return Number.isFinite(value) && value > 1 && value < 100000;
}

const PRICE_HINT_RE =
  /\/\s*(?:l\b|lt\b|litre|liter)|per\s*(?:l\b|lt\b|litre|liter)|\bprice\b|\brate\b|@/i;
const DEEPSTICK_RE = /\b(?:deep\s*-?\s*stick|dip\s*-?\s*stick)\b/i;
const TANK_RE =
  /\btank\b|\bdip\b|\bdeep\s*-?\s*stick\b|\bdip\s*-?\s*stick\b|\bopening\s*(?:stock|level|dip)\b|\bclosing\s*(?:stock|level|dip)\b/i;
const OPEN_LABEL_RE = /\bopen(?:ing)?\b/i;
const CLOSE_LABEL_RE = /\bclos(?:ing)?\b/i;

/** First numeric value occurring after the given label match in a line. */
function valueAfterLabel(line: string, labelRe: RegExp): number | undefined {
  const m = line.match(labelRe);
  if (!m || m.index === undefined) return undefined;
  const vals = numericValues(line.slice(m.index + m[0].length));
  return vals.length ? vals[0] : undefined;
}

/**
 * Extract per-litre fuel prices from labelled lines such as
 * "PMS Price: 220.08", "Diesel 217.86 /L" or "V-Power @ 224.95 per litre".
 * Only lines that name a fuel AND look like a price are considered, so a
 * forecourt reading line ("PMS-1 ... 62,000") is never mistaken for a price.
 */
function extractFuelPricing(lines: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  let priceSection = false;
  for (const line of lines) {
    // A "PRICES"/"RATES" heading applies to the fuel lines below it, which
    // usually carry the price without any per-litre hint.
    if (/^\W*(?:fuel\s+)?(?:prices?|rates?)\b/i.test(line)) {
      priceSection = true;
      continue;
    }
    const hinted = PRICE_HINT_RE.test(line);
    const fuel = fuelFromText(line);
    if (!fuel) continue;
    const vals = numericValues(line);
    if (!vals.length) continue;
    const price = vals[vals.length - 1];
    if (!isPlausibleLitrePrice(price)) continue;
    if (!hinted && !priceSection) {
      // Without a per-litre hint or a PRICES heading, "PETROL 5433" is far
      // more likely to be a sales figure than a price. Accept only a lone,
      // clearly priced value (a decimal part under 1,000).
      if (vals.length !== 1) continue;
      if (!(price < 1000 && !Number.isInteger(price))) continue;
    }
    if (out[fuel] === undefined) out[fuel] = price;
  }
  return out;
}

/**
 * Extract tank opening/closing dips for lines explicitly marked as tank/dip
 * readings. Kept conservative: a bare two-number fuel line is a pump row, not
 * a tank, so it is ignored unless the sheet says "tank"/"dip"/"stock".
 */
function extractTanks(lines: string[]): SalesSheetTank[] {
  const byFuel: Record<string, SalesSheetTank> = {};
  const ensure = (ft: string) => (byFuel[ft] ??= { fuelType: ft });
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!TANK_RE.test(line)) continue;
    if (
      DEEPSTICK_RE.test(line) &&
      !OPEN_LABEL_RE.test(line) &&
      !CLOSE_LABEL_RE.test(line)
    ) {
      // "Deepstick petrol - 5,800" followed by "Diesel - 3,250": a list of one
      // current reading per fuel. A lone reading is the current (closing) level.
      let j = i;
      while (j < lines.length && j <= i + 4) {
        const row = lines[j];
        const rowFuel = fuelFromText(row);
        const rowVals = numericValues(row).filter(
          (v) => v > 0 && v < 100000000,
        );
        if (j > i && (!rowFuel || !rowVals.length || /\bpump\b/i.test(row)))
          break;
        if (rowFuel && rowVals.length) {
          const t = ensure(rowFuel);
          if (rowVals.length >= 2) {
            t.opening ??= rowVals[0];
            t.closing ??= rowVals[1];
          } else t.closing ??= rowVals[0];
        }
        j++;
      }
      i = Math.max(i, j - 1);
      continue;
    }
    const fuel =
      fuelFromText(line) ||
      fuelFromText(lines[i + 1] || "") ||
      fuelFromText(lines[i - 1] || "");
    if (!fuel) continue;
    const t = ensure(fuel);
    const opening = valueAfterLabel(line, OPEN_LABEL_RE);
    const closing = valueAfterLabel(line, CLOSE_LABEL_RE);
    if (opening !== undefined) t.opening ??= opening;
    if (closing !== undefined) t.closing ??= closing;
    if (opening !== undefined || closing !== undefined) continue;
    // No explicit opening/closing label on this line — fall back to position.
    const source = numericValues(line).length ? line : lines[i + 1] || "";
    const vals = numericValues(source).filter((v) => v > 0 && v < 100000000);
    if (vals.length >= 2) {
      t.opening ??= vals[0];
      t.closing ??= vals[1];
    } else if (vals.length === 1) t.opening ??= vals[0];
  }
  return Object.values(byFuel).filter(
    (t) => t.opening !== undefined || t.closing !== undefined,
  );
}

/**
 * OCR can hand the parser the same sheet more than once (multiple recognition
 * passes were concatenated). Collapsing an exactly repeated block keeps the
 * parse identical to a single read; without it every expense line was counted
 * once per copy — a KSh 1,800 expense sheet was read as 19,800.
 */
function collapseRepeatedBlocks(lines: string[]): {
  lines: string[];
  repeated: boolean;
} {
  const n = lines.length;
  for (let size = Math.floor(n / 2); size >= 3; size--) {
    if (n % size !== 0) continue;
    const head = lines.slice(0, size).join("\n");
    let same = true;
    for (let i = size; i < n && same; i += size)
      if (lines.slice(i, i + size).join("\n") !== head) same = false;
    if (same) return { lines: lines.slice(0, size), repeated: true };
  }
  return { lines, repeated: false };
}

/**
 * Column roles in a shift-sheet table. A scan sees the same counters written
 * three ways, so the reader identifies the layout instead of assuming one:
 * a row per pump, a column per pump, or the stacked handwritten block.
 */
type SheetColumn =
  | "pump"
  | "openingKsh"
  | "closingKsh"
  | "openingL"
  | "closingL"
  | "salesKsh"
  | "salesL"
  | "unknown";

/** Cells are separated by tabs, runs of spaces, or pipes. */
function splitCells(line: string): string[] {
  return line
    .split(/\t+|\s{2,}|\s*\|\s*/)
    .map((cell) => cell.trim())
    .filter(Boolean);
}

/**
 * OCR frequently collapses a table to single spaces, which the strict splitter
 * cannot see. Header detection must keep multi-word cells intact, so only data
 * rows fall back to whitespace tokens.
 */
function rowCells(line: string): string[] {
  const strict = splitCells(line);
  if (strict.length >= 2) return strict;
  return line.trim().split(/\s+/).filter(Boolean);
}

function classifyHeaderCell(cell: string): SheetColumn {
  const text = cell.toLowerCase();
  const litres = /\b(l|ltr|lt|ltrs|litre|liter|litres|liters)\b/.test(text);
  const money =
    /\b(ksh|shs?|kes|amount|amt|value|val|money|total|sales?)\b/.test(text);
  if (
    /\b(pump|pmp|nozzle|dispenser|hose)\b/.test(text) ||
    /^(?:p|no|nz)\.?\s*\d*$/.test(text)
  )
    return "pump";
  const opening = /\bopen|\bstart/.test(text);
  const closing = /\bclos|\bend\b/.test(text);
  const sales = /\bsale|\bsold\b|\bdiff/.test(text);
  // A bare "OPENING" spanning two columns cannot be mapped; leave it unknown
  // so the positional fallback decides.
  if (opening && litres && !money) return "openingL";
  if (opening && money && !litres) return "openingKsh";
  if (closing && litres && !money) return "closingL";
  if (closing && money && !litres) return "closingKsh";
  if (sales && litres && !money) return "salesL";
  if (sales) return "salesKsh";
  return "unknown";
}

/**
 * Rebuild header cells from single-space OCR output, e.g.
 * "PUMP OPENING KSH CLOSING KSH" -> ["PUMP", "OPENING KSH", "CLOSING KSH"].
 * A counter word starts a cell and the unit that follows it belongs to it.
 */
function groupHeaderTokens(line: string): string[] {
  const starters =
    /^(pump|pmp|nozzle|dispenser|hose|opening|open|closing|close|sales?|sold|total|start|end)$/i;
  const units =
    /^(ksh|kshs|sh|shs|kes|amount|amt|value|val|l|ltr|lt|litre|liter|litres|liters)$/i;
  const cells: string[] = [];
  for (const token of line.split(/\s+/).filter(Boolean)) {
    if (!cells.length || starters.test(token)) cells.push(token);
    else if (units.test(token)) cells[cells.length - 1] += ` ${token}`;
    else cells.push(token);
  }
  return cells;
}

const HEADER_COUNTER = /^(opening|open|closing|close|sales?|sold|start|end)$/i;
const HEADER_UNIT =
  /^(ksh|kshs|sh|shs|kes|amount|amt|value|val|l|ltr|lt|litre|liter|litres|liters)$/i;

/** Tokens of a line that carries header words but no readings. */
function headerTokens(line: string): string[] | null {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  if (tokens.some((token) => /\d/.test(token))) return null;
  const meaningful = tokens.some(
    (token) =>
      HEADER_COUNTER.test(token) ||
      HEADER_UNIT.test(token) ||
      /^(pump|pmp|nozzle|dispenser|hose)$/i.test(token),
  );
  return meaningful ? tokens : null;
}

/**
 * A table header written on two lines is common - the counter word on one line
 * and its unit below it, with the pump label bottom-aligned beside both:
 *
 *   OPENING CLOSING OPENING CLOSING SALES
 *   PUMP    KSH     KSH     LTR     LTR     KSH
 *
 * Pair the rows by position so each column keeps its own unit.
 */
function mergeStackedHeader(a: string[], b: string[]): string[] | null {
  const countersA = a.filter((token) => HEADER_COUNTER.test(token)).length;
  const countersB = b.filter((token) => HEADER_COUNTER.test(token)).length;
  if (Math.max(countersA, countersB) < 2) return null;
  const [top, bottom] = countersA >= countersB ? [a, b] : [b, a];
  // The shorter row may be offset by a leading label that spans both rows.
  const offset = bottom.length - top.length;
  if (offset < 0 || offset > 1) return null;
  const merged: string[] = offset === 1 ? [bottom[0]] : [];
  for (let i = 0; i < top.length; i++) {
    const unit = bottom[i + offset];
    merged.push(unit ? `${top[i]} ${unit}` : top[i]);
  }
  return merged;
}

/** Recognise a header row: at least two counter columns and no readings on it. */
function parseHeaderRow(line: string): SheetColumn[] | null {
  const strict = splitCells(line);
  const cells = strict.length >= 3 ? strict : groupHeaderTokens(line.trim());
  if (cells.length < 3) return null;
  const kinds = cells.map(classifyHeaderCell);
  const counters = kinds.filter(
    (kind) => kind !== "unknown" && kind !== "pump",
  ).length;
  const hasOpeningOrClosing = kinds.some(
    (kind) =>
      kind === "openingKsh" ||
      kind === "openingL" ||
      kind === "closingKsh" ||
      kind === "closingL",
  );
  if (counters < 2 || !hasOpeningOrClosing) return null;
  return kinds;
}

/** A heading such as "PETROL" that gives the following rows their fuel. */
function fuelHeading(line: string): string | null {
  if (/\d/.test(line)) return null;
  if (line.trim().length > 40) return null;
  return fuelFromText(line) || null;
}

/** Positional order used when a sheet states counters without a usable header. */
const POSITIONAL_FOUR: SheetColumn[] = [
  "openingKsh",
  "openingL",
  "closingKsh",
  "closingL",
];
const POSITIONAL_SIX: SheetColumn[] = [
  ...POSITIONAL_FOUR,
  "salesKsh",
  "salesL",
];

function buildPumpFromColumns(
  name: string,
  fuelType: string,
  values: number[],
  columns: SheetColumn[],
): SalesSheetPump | null {
  const pick = (kind: SheetColumn): number => {
    const index = columns.indexOf(kind);
    return index >= 0 && index < values.length ? values[index] : 0;
  };
  const openingKsh = pick("openingKsh");
  const closingKsh = pick("closingKsh");
  if (openingKsh <= 0 || closingKsh <= 0) return null;
  const openingL = pick("openingL");
  const closingL = pick("closingL");
  const pump = buildPump(
    name,
    fuelType,
    openingKsh,
    closingKsh,
    openingL,
    closingL,
    "medium",
  );
  const backward = closingKsh < openingKsh || closingL < openingL;
  const salesKsh = pick("salesKsh");
  if (!backward && salesKsh > 0) pump.salesAmount = salesKsh;
  const salesL = pick("salesL");
  if (!backward && salesL > 0) pump.salesLitres = salesL;
  if (
    !backward &&
    openingL > 0 &&
    closingL > 0 &&
    salesMatchesDelta(closingKsh - openingKsh, pump.salesAmount) &&
    salesMatchesDelta(closingL - openingL, pump.salesLitres)
  )
    pump.confidence = "high";
  return pump;
}

/**
 * Row-per-pump tables: one line per pump, one column per counter.
 * Returns the indices it consumed so the later passes do not read them again.
 */
function extractTabularPumps(
  lines: string[],
  pumps: SalesSheetPump[],
): Set<number> {
  const consumed = new Set<number>();
  let columns: SheetColumn[] | null = null;
  let fuel = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const header = parseHeaderRow(line);
    if (header) {
      columns = header;
      consumed.add(i);
      continue;
    }
    // Header written on two lines: counter words here, units on the next line.
    const topTokens = headerTokens(line);
    if (topTokens) {
      const nextIndex = i + 1;
      const bottomTokens =
        nextIndex < lines.length ? headerTokens(lines[nextIndex]) : null;
      const merged = bottomTokens
        ? mergeStackedHeader(topTokens, bottomTokens)
        : null;
      const mergedHeader = merged ? parseHeaderRow(merged.join("   ")) : null;
      if (mergedHeader) {
        columns = mergedHeader;
        consumed.add(i);
        consumed.add(nextIndex);
        i += 1;
        continue;
      }
    }
    const heading = fuelHeading(line);
    if (heading) {
      fuel = heading;
      continue;
    }
    if (!columns) continue;
    const cells = rowCells(line);
    if (cells.length < 2) continue;
    const hasName = /^(?:[a-z]{1,6}[\s-]?\d{1,3}|\d{1,3})$/i.test(cells[0]);
    if (!hasName) continue;
    const values = numericValues(cells.slice(1).join(" "));
    if (values.length < 2) continue;
    // The header wins when it lines up; otherwise fall back to the positional
    // order so a sheet with merged or missing header cells still reads.
    const counterColumns = columns.filter((kind) => kind !== "pump");
    // A trailing column is often left blank on the sheet, so a short row maps
    // to the leading columns. Only an over-long row falls back to the
    // positional order, which means the header did not line up at all.
    const usable =
      values.length <= counterColumns.length
        ? counterColumns.slice(0, values.length)
        : values.length >= 6
          ? POSITIONAL_SIX
          : POSITIONAL_FOUR;
    const pump = buildPumpFromColumns(
      cells[0].toUpperCase().replace(/\s+/g, "-"),
      fuel,
      values,
      usable,
    );
    if (!pump) continue;
    addUniquePump(pumps, pump);
    consumed.add(i);
  }
  return consumed;
}

/**
 * Column-per-pump tables: the pumps are column headings and each counter gets
 * its own row, e.g. "OPENING KSH  1234567  2345678".
 */
function extractTransposedPumps(
  lines: string[],
  pumps: SalesSheetPump[],
): Set<number> {
  const consumed = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    // Pump headings, however the OCR spaced them: "PUMP 1", "Pump1", "P-1".
    const ids = (
      lines[i].match(/(?:pump|pmp|nozzle)\s*[-#]?\s*\d{1,3}/gi) || []
    )
      .map((match) => match.match(/(\d{1,3})/)![1])
      .map((id) => `PUMP-${id}`);
    if (ids.length < 2) continue;
    const readings = ids.map(() => ({
      openingKsh: 0,
      closingKsh: 0,
      openingL: 0,
      closingL: 0,
    }));
    consumed.add(i);
    for (let j = i + 1; j < lines.length; j++) {
      const kind = classifyHeaderCell(
        lines[j].replace(/[\d.,]+/g, " ").trim() || lines[j],
      );
      if (
        kind !== "openingKsh" &&
        kind !== "closingKsh" &&
        kind !== "openingL" &&
        kind !== "closingL"
      )
        break;
      const values = numericValues(lines[j]);
      if (values.length !== ids.length) break;
      values.forEach((value, index) => {
        readings[index][kind] = value;
      });
      consumed.add(j);
    }
    const fuel = fuelHeading(lines[i - 1] || "") || "";
    readings.forEach((reading, index) => {
      const pump = buildPumpFromColumns(
        ids[index],
        fuel,
        [
          reading.openingKsh,
          reading.closingKsh,
          reading.openingL,
          reading.closingL,
        ],
        ["openingKsh", "closingKsh", "openingL", "closingL"],
      );
      if (pump) addUniquePump(pumps, pump);
    });
  }
  return consumed;
}

/**
 * Numbered shift records explicitly identify each physical nozzle and its
 * fuel type (for example "1. PETROL", "2. DIESEL"). Read Top as the current
 * closing counter and Bottom as the opening counter. These labels are stable
 * meter identities across shifts; never infer fuel from row position.
 */
function extractNumberedPumpBlocks(lines: string[]): SalesSheetPump[] {
  const headings: Array<{ index: number; number: string; fuel: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    // OCR and pasted WhatsApp/Markdown records may retain literal escape
    // slashes around emphasis markers (for example "\\_1. PETROL\\_").
    // Treat those as presentation noise while keeping the numbered fuel
    // heading anchored to the start of a line.
    const match = lines[i].match(
      /^\s*(?:\\\\?[_*#-])*\s*(\d{1,2})\s*[.)-]\s*(PETROL|PMS|DIESEL|AGO|KEROSENE|IK|LPG)\b/i,
    );
    if (!match) continue;
    const fuel = normalizeFuelType(match[2]) || match[2].toLowerCase();
    headings.push({ index: i, number: String(Number(match[1])), fuel });
  }
  const pumps: SalesSheetPump[] = [];
  for (let h = 0; h < headings.length; h++) {
    const current = headings[h];
    const end =
      headings[h + 1]?.index ??
      lines.findIndex(
        (line, i) => i > current.index && /^\s*[_*]*\s*totals?\b/i.test(line),
      );
    const block = lines.slice(current.index, end < 0 ? undefined : end);
    const readPair = (label: RegExp): [number, number] | null => {
      const line = block.find((entry) => label.test(entry));
      if (!line) return null;
      const values = numericValuesIncludingZero(line.replace(label, " "));
      return values.length >= 2 ? [values[0], values[1]] : null;
    };
    const top = readPair(/\btop\b\s*[-:]?/i);
    const bottom = readPair(/\bbottom\b\s*[-:]?/i);
    if (!top || !bottom) continue;
    const [closingKsh, closingLitres] = top;
    const [openingKsh, openingLitres] = bottom;
    const writtenKshLine = block.find((line) => /Ksh\s*Sales/i.test(line));
    const writtenLitresLine = block.find((line) => /Litres/i.test(line));
    const writtenKsh = writtenKshLine
      ? numericValuesIncludingZero(
          writtenKshLine.replace(/.*?Ksh\s*Sales\s*[-:]?/i, ""),
        )[0]
      : undefined;
    const writtenLitres = writtenLitresLine
      ? numericValuesIncludingZero(
          writtenLitresLine.replace(/.*?Litres\s*[-:]?/i, ""),
        )[0]
      : undefined;
    const deltaKsh = closingKsh - openingKsh;
    const deltaLitres = closingLitres - openingLitres;
    const noSale = block.some((line) =>
      /no\s+sale|carried\s+forward/i.test(line),
    );
    // A carried-forward row is valid only when both counters really match.
    if (noSale && (Math.abs(deltaKsh) > 0.005 || Math.abs(deltaLitres) > 0.005))
      continue;
    const kshAgrees =
      writtenKsh === undefined || Math.abs(deltaKsh - writtenKsh) <= 0.05;
    const litresAgrees =
      writtenLitres === undefined ||
      Math.abs(deltaLitres - writtenLitres) <= 0.05;
    const confidence: SalesSheetPump["confidence"] =
      deltaKsh < 0 || deltaLitres < 0
        ? "low"
        : kshAgrees && litresAgrees
          ? "high"
          : "medium";
    pumps.push({
      ...buildPump(
        current.number,
        current.fuel,
        openingKsh,
        closingKsh,
        openingLitres,
        closingLitres,
        confidence,
      ),
      salesAmount: roundMeterDelta(deltaKsh),
      salesLitres: roundMeterDelta(deltaLitres),
    });
  }
  return pumps;
}

export function extractSalesSheetFromText(rawText: string): SalesSheetFields {
  const text = String(rawText || ""),
    notes: string[] = [],
    pumps: SalesSheetPump[] = [],
    expenses: SalesSheetExpense[] = [],
    otherDetails: Array<{ label: string; value: number }> = [];
  const { lines, repeated } = collapseRepeatedBlocks(
    text
      .split(/\r?\n/)
      .map((l) => fixNumericConfusions(l).trim())
      .filter(Boolean),
  );
  const fuelPricing = extractFuelPricing(lines),
    tanks = extractTanks(lines);
  // Explicit numbered sections are the authoritative identity map. They
  // automatically create a dynamic nozzle roster (1..N) from the shift text.
  const numberedPumps = extractNumberedPumpBlocks(lines);
  numberedPumps.forEach((pump) => addUniquePump(pumps, pump));
  // Row-per-pump and column-per-pump tables carry the counters in columns,
  // which the id and handwritten passes cannot see. Read them first and mark
  // their lines so nothing is counted twice.
  const consumed = new Set<number>([
    ...extractTabularPumps(lines, pumps),
    ...extractTransposedPumps(lines, pumps),
  ]);
  let date: string | undefined;
  const dm = text.match(
    /\b\d{1,2}(?:st|nd|rd|th)?[-/.:]\d{1,2}[-/.:]\d{2,4}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s*\d{4}\b|\b[A-Za-z]{3,9}\s+\d{1,2},?\s*\d{4}\b/i,
  );
  if (dm) date = parseSalesSheetDate(dm[0]);
  const sm = text.match(/\bshift\s*[:–-]?\s*(day|night|morning|evening)/i);
  // Normalise the case: sheets are often written in capitals, and the review
  // form's options are Day/Night, so "DAY" would silently not match.
  const shift = sm
    ? sm[1].toLowerCase().replace(/^./, (c) => c.toUpperCase())
    : /\bnight\b/i.test(text)
      ? "Night"
      : /\bday\b/i.test(text)
        ? "Day"
        : undefined;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    if (consumed.has(lineIndex)) continue;
    const line = lines[lineIndex];
    const id = explicitPumpId(line);
    if (!id) continue;
    // An expense line ("Generator - 10 x 234.10", "A522 - 230 10x 20") is not
    // a nozzle: multiplication, or an id that is a known expense word.
    if (/\d\s*[x×*]\s*\d/i.test(id.rest) || EXPENSE_WORD_RE.test(id.id))
      continue;
    const v = numericValues(id.rest);
    if (v.length < 2) continue;
    // Ksh totalizers are large cumulative counters. Small numbers are almost
    // always OCR noise from handwriting.
    // A fuel name or a written sales figure that agrees with the delta (checked
    // below) is independent evidence, so only anonymous small pairs are noise.
    if (
      !fuelFromText(id.rest) &&
      v.length < 3 &&
      (v[0] < MIN_METER_KSH || v[1] < MIN_METER_KSH)
    )
      continue;
    const ft = fuelFromText(id.rest);
    if (v.length >= 4) {
      // The sheet's own header decides which number is which counter; the
      // positional order is only a fallback for header-less sheets.
      const header =
        parseHeaderRow(lines[lineIndex - 1] || "") ??
        (v.length >= 6 ? POSITIONAL_SIX : POSITIONAL_FOUR);
      const mapped = buildPumpFromColumns(
        id.id,
        ft,
        v,
        header.filter((kind) => kind !== "pump"),
      );
      if (mapped) addUniquePump(pumps, mapped);
      continue;
    }
    const opening = v[0],
      closing = v[1],
      written = v[2],
      delta = closing - opening;
    const backward = delta < 0;
    if (v.length >= 3 && !backward && !salesMatchesDelta(delta, written))
      continue;
    const p = buildPump(id.id, ft, opening, closing, 0, 0, "medium");
    if (v.length >= 3 && !backward) p.salesAmount = written;
    addUniquePump(pumps, p);
  }

  // Exact handwritten forecourt block. A <= KSh 1 OCR discrepancy is retained
  // as MEDIUM confidence so a valid row is not lost; it can never elevate the
  // whole document to HIGH unless the meter arithmetic also agrees.
  for (let i = 0; i < lines.length - 2; i++) {
    const first = meterPairFromLine(lines[i]),
      second = meterPairFromLine(lines[i + 1]);
    if (!first || !second) continue;
    const sv = numericValuesIncludingZero(lines[i + 2]);
    if (sv.length !== 1) continue;
    let [ok, ol] = first,
      [ck, cl] = second;
    const written = sv[0];
    // Many sheets write the CLOSING line first. Totalizers only ever increase,
    // so when the lines are reversed and the written sales equals the absolute
    // KSh difference the order is unambiguous: swap, and say so.
    const reversedButConfirmed =
      ck < ok &&
      cl < ol &&
      Math.abs(ok - ck - written) <= Math.max(1, written * 0.001);
    if (reversedButConfirmed) {
      [ok, ck] = [ck, ok];
      [ol, cl] = [cl, ol];
      notes.push(
        "A pump block lists the closing line first; the larger counters were treated as closing because the written sales matches the difference.",
      );
    }
    const delta = ck - ok,
      magnitudeDiff = Math.abs(Math.abs(delta) - written),
      backward = delta < 0 || cl < ol;
    if (magnitudeDiff > 1 && !backward) continue;
    // An order inferred from the written sales is never HIGH: the operator
    // confirms it in review, so it can never auto-apply.
    const level: salesSheetPumpConfidence = backward
      ? "low"
      : reversedButConfirmed
        ? "medium"
        : salesMatchesDelta(delta, written)
          ? "high"
          : "medium";
    // A heading just above the block ("Pump C Petrol") names the nozzle/fuel.
    let blockName = `SCAN-${pumps.length + 1}`,
      blockFuel = "";
    for (let back = 1; back <= 2 && i - back >= 0; back++) {
      const head = lines[i - back];
      if (/\bpump\b|\bnozzle\b/i.test(head) && !numericValues(head).length) {
        blockFuel = fuelFromText(head);
        const tag = head.match(/\b(?:pump|nozzle)\s*([a-z0-9]{1,3})\b/i)?.[1];
        if (tag) blockName = `Pump ${tag.toUpperCase()}`;
        break;
      }
    }
    const p = buildPump(blockName, blockFuel, ok, ck, ol, cl, level);
    // Never replace a negative meter delta with a positive written amount.
    if (!backward) p.salesAmount = written;
    addUniquePump(pumps, p);
    i += 2;
    if (backward) {
      notes.push(
        `A pump totalizer decreases from opening to closing (KSh ${delta.toFixed(2)}, litres ${(cl - ol).toFixed(2)}). The row is retained as invalid and cannot be auto-applied.`,
      );
      if (magnitudeDiff > 0.05)
        notes.push(
          `The written sales amount also differs from the absolute meter KSh delta by ${magnitudeDiff.toFixed(2)}; verify the original readings.`,
        );
    } else if (level === "medium") {
      notes.push(
        `One pump sales line differs from its meter KSh delta by ${magnitudeDiff.toFixed(2)}; retained for review and not used for HIGH confidence.`,
      );
    }
  }

  let tillAmount = labelledAmount(text, /(?:till|tll|m-?pesa|mobile\s*money)/i),
    cashAmount = labelledAmount(text, /cash|cach/i),
    totalSales = labelledAmount(
      text,
      /(?:total|fotal|tota1)\s*(?:sales|sale|revenue|amount|collection)/i,
    );
  let inExpenseSection = false;
  for (const line of lines) {
    if (/^expenses?\s*:?$/i.test(line)) {
      inExpenseSection = true;
      continue;
    }
    if (/^(?:total|cash|deep\s*-?\s*stick|dip\s*-?\s*stick)\b/i.test(line))
      inExpenseSection = false;
    const n = line.match(/^[-•]?\s*([a-z][a-z &/]+?)\s*(?:[-:]\s*|\s+)(.*)$/i);
    if (!n) continue;
    const label = n[1].trim(),
      nums = numericValues(n[2]);
    if (!nums.length) continue;
    // Price/tank lines are captured separately; don't duplicate them here.
    if (PRICE_HINT_RE.test(line) || TANK_RE.test(line)) continue;
    // "TILL: 4500 CASH: 4000" is one line, so the amount is the number that
    // follows the label, never the last number on the line.
    if (/^(?:till|tll)\b/i.test(label)) {
      tillAmount = nums[0];
      continue;
    }
    if (/^cash\b/i.test(label)) {
      cashAmount = nums[0];
      continue;
    }
    if (/^(petrol|pms|diesel|ago|kerosene|lpg|v[- ]?power)\b/i.test(label)) {
      // A line that supplied the per-litre price is not a second reading.
      const fuel = normalizeFuelType(label) || label.toLowerCase();
      const value = nums[nums.length - 1];
      if (fuelPricing[fuel] !== value) otherDetails.push({ label, value });
      continue;
    }
    if (
      inExpenseSection ||
      /^(supplier|supplies|supper|saloon|salon|generator|expense|lunch|transport|electricity|water|maintenance|fuel|labou?r|salary|airtime|bank|deposit|boss|home|amref|kcb)\b/i.test(
        label,
      )
    )
      expenses.push({ name: label, amount: nums[nums.length - 1] });
  }
  // Sanity gate. A shift total of a few hundred shillings (or cash of a few
  // tens) is handwriting noise, not a reading; presenting it as extracted
  // data with "medium" confidence invites the operator to apply it.
  if (totalSales !== undefined && totalSales < 1000 && pumps.length === 0) {
    notes.push(
      `Ignored an implausible total sales value (${totalSales}); it is most likely a misread.`,
    );
    totalSales = undefined;
  }
  if (cashAmount !== undefined && cashAmount > 0 && cashAmount < 100) {
    notes.push(
      `Ignored an implausible cash value (${cashAmount}); it is most likely a misread.`,
    );
    cashAmount = undefined;
  }
  const hasBackwardCounters = pumps.some(
    (pump) =>
      pump.direction === "decreasing" ||
      pump.salesAmount < 0 ||
      pump.salesLitres < 0,
  );
  const computed = pumps
    .filter(
      (pump) =>
        pump.direction !== "decreasing" &&
        pump.salesAmount >= 0 &&
        pump.salesLitres >= 0,
    )
    .reduce((sum, pump) => sum + pump.salesAmount, 0);
  if (totalSales === undefined && computed > 0) {
    totalSales = computed;
    notes.push(
      "Total sales was derived from independently validated pump meter deltas.",
    );
  }
  const agrees =
    !hasBackwardCounters &&
    (totalSales === undefined ||
      computed === 0 ||
      Math.abs(totalSales - computed) <= Math.max(0.05, computed * 0.0005));
  if (totalSales !== undefined && computed > 0 && !agrees)
    notes.push(
      `Written total sales differs from validated pump-meter sales by ${(totalSales - computed).toFixed(2)}; automatic application is blocked.`,
    );
  for (let i = 1; i < lines.length; i++) {
    if (!/^\s*=\s*[\d,.]+\s*$/.test(lines[i])) continue;
    const v = numericValues(lines[i])[0],
      prev = lines[i - 1];
    if (!v) continue;
    if (
      /^(?:[-•]?\s*)?(supplier|supplies|generator|expense|lunch|transport|electricity|water|maintenance|fuel|labou?r|salary|airtime)\b/i.test(
        prev,
      ) &&
      expenses.length
    )
      expenses[expenses.length - 1].amount = v;
  }
  const complete = pumps.filter(
    (p) =>
      p.openingReading > 0 &&
      p.closingReading > 0 &&
      p.openingLitres > 0 &&
      p.closingLitres > 0 &&
      Number.isFinite(p.salesAmount) &&
      Number.isFinite(p.salesLitres) &&
      p.salesAmount >= 0 &&
      p.salesLitres >= 0 &&
      p.direction !== "decreasing",
  );
  let confidence: SalesSheetFields["confidence"] = "low";
  if (
    complete.length >= 2 &&
    complete.length === pumps.length &&
    agrees &&
    complete.every((p) => p.confidence === "high")
  )
    confidence = "high";
  else if (
    !hasBackwardCounters &&
    (complete.length > 0 ||
      totalSales !== undefined ||
      tillAmount !== undefined ||
      cashAmount !== undefined)
  )
    confidence = "medium";
  if (!complete.length)
    notes.push(
      "No complete handwritten pump blocks were validated. Do not auto-apply unreadable meter data.",
    );
  if (!date)
    notes.push(
      "Date was not visible/recognized in this image; the existing form date is retained and should be confirmed.",
    );
  if (hasBackwardCounters)
    notes.push(
      "One or more totalizers decrease from opening to closing. Negative deltas are retained, excluded from sales totals, and block automatic application.",
    );
  if (pumps.length)
    notes.push(
      "Pump/fuel identity is resolved against the station roster and shift-continuity readings; no identity is invented from row order.",
    );
  if (Object.keys(fuelPricing).length)
    notes.push(
      `Detected fuel price(s): ${Object.entries(fuelPricing)
        .map(([f, p]) => `${f} ${p}`)
        .join(", ")}. Applied only if plausible for the station's market.`,
    );
  if (tanks.length)
    notes.push(
      `Detected tank dip(s) for: ${tanks.map((t) => t.fuelType).join(", ")}.`,
    );
  if (repeated) {
    const seenExpense = new Set<string>();
    for (const e of expenses) {
      const key = `${e.name.toLowerCase()}|${e.amount}`;
      if (seenExpense.has(key)) {
        expenses.splice(expenses.indexOf(e), 1);
        continue;
      }
      seenExpense.add(key);
    }
    const seenDetail = new Set<string>();
    for (const d of otherDetails) {
      const key = `${d.label.toLowerCase()}|${d.value}`;
      if (seenDetail.has(key)) {
        otherDetails.splice(otherDetails.indexOf(d), 1);
        continue;
      }
      seenDetail.add(key);
    }
    notes.push(
      "The scan repeated the same sheet more than once; duplicate rows were collapsed.",
    );
  }
  return {
    date,
    shift,
    pumps,
    expenses,
    totalSales,
    tillAmount,
    cashAmount,
    fuelPricing,
    tanks,
    otherDetails,
    confidence,
    notes,
  };
}

type salesSheetPumpConfidence = "high" | "medium" | "low";
