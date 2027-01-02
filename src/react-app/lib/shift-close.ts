/**
 * Closing a shift from a photographed notebook page.
 *
 * The AI only reads what is written. Everything else is decided here: which
 * nozzle a pair of readings belongs to, what a missing reading is, every sum
 * and every check. Nothing in this file touches the network or the screen.
 *
 * Vocabulary follows the notebook: "Top" is the closing reading, "Bottom" is
 * the opening one, and a shift's Bottoms are the previous shift's Tops.
 */
import { unclear } from "@/react-app/lib/expense-check";
import {
  shiftFuelTotals,
  shiftPumpsByFuel,
  shiftOrder,
} from "@/react-app/lib/shift-totals";

export type Num = number | null;

/** One pair of readings exactly as read from the page. */
export interface ReadBlock {
  number: string | null;
  fuel: string | null;
  topKsh: Num;
  topL: Num;
  bottomKsh: Num;
  bottomL: Num;
  writtenKsh: Num;
  writtenL: Num;
  uncertain?: string[];
}

export interface ReadExpense {
  name: string;
  amount: Num;
  quantity?: Num;
  unitPrice?: Num;
}

export interface PageReading {
  date: string | null;
  shift: string | null;
  blocks: ReadBlock[];
  totalSales: Num;
  tills: number[];
  /** The last Cash on the page: what was handed over. */
  cash: Num;
  /** An earlier Cash line, before "Less" was taken off. */
  cashBefore?: Num;
  /** Taken out of the cash, written as "Less". */
  less?: Num;
  expenses: ReadExpense[];
  dips: Record<string, Num>;
  uncertain: string[];
}

/** A nozzle the station owns, with the last reading anyone recorded for it. */
export interface Nozzle {
  id: string;
  no: number;
  fuel: string;
  name?: string;
  lastKsh: Num;
  lastL: Num;
  /** The shift that reading came from, e.g. "2026-12-29_Night". */
  lastKey: string | null;
}

export interface NozzleLine extends Nozzle {
  topKsh: Num;
  topL: Num;
  bottomKsh: Num;
  bottomL: Num;
  writtenKsh: Num;
  writtenL: Num;
  /** Only a Top was written: count its movement as sales? */
  countMovement?: boolean;
  /** Litres pumped as a test and poured back into the tank. */
  testL: number;
  uncertain: string[];
  /** Figures whose first digits were off the photo, as they were read. */
  completed?: Partial<Record<ReadingField, number>>;
}
type ReadingField = "topKsh" | "topL" | "bottomKsh" | "bottomL";

export interface DraftExpense {
  name: string;
  amount: Num;
  quantity?: Num;
  unitPrice?: Num;
}

export interface ShiftDraft {
  date: string;
  shift: "Day" | "Night";
  nozzles: NozzleLine[];
  /** Readings that match no nozzle: the operator says whose they are. */
  unplaced: ReadBlock[];
  totalSales: Num;
  tills: number[];
  cash: Num;
  expenses: DraftExpense[];
  /** `opening` is typed only when no earlier shift has a dipstick. */
  dips: Record<string, { closing: Num; delivered: number; opening?: Num }>;
}

export const r2 = (n: number): number =>
  Math.round((n + Number.EPSILON * Math.sign(n || 1)) * 100) / 100;

const has = (n: Num | undefined): n is number =>
  typeof n === "number" && Number.isFinite(n);

const num = (v: unknown): Num => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ------------------------------------------------------------------ */
/* Shifts                                                              */
/* ------------------------------------------------------------------ */

export { shiftOrder };

const isShiftKey = (key: string) =>
  /^\d{4}-\d{2}-\d{2}_(day|night)$/i.test(key);

/** Saved shifts before `key`, latest first. */
export function shiftsBefore(
  history: Record<string, any> | undefined,
  key: string,
): string[] {
  const at = shiftOrder(key);
  return Object.keys(history || {})
    .filter((k) => isShiftKey(k) && shiftOrder(k) < at)
    .sort((a, b) => (shiftOrder(a) < shiftOrder(b) ? 1 : -1));
}

/**
 * The last shift before `key` that has meter readings. Shifts filled in from a
 * pasted monthly table only have totals, so nothing can continue from them.
 */
export const lastReadShift = (
  history: Record<string, any> | undefined,
  key: string,
): string | undefined =>
  shiftsBefore(history, key).find((k) => !history![k]?.totalsOnly);

export function nextShift(key: string): string {
  const [date, shift] = key.split("_");
  if (/day/i.test(shift)) return `${date}_Night`;
  const [y, m, d] = date.split("-").map(Number);
  return `${new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)}_Day`;
}

export function shiftBefore(key: string): string {
  const [date, shift] = key.split("_");
  if (/night/i.test(shift)) return `${date}_Day`;
  const [y, m, d] = date.split("-").map(Number);
  return `${new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)}_Night`;
}

/** Shifts between `from` and `to` that were never saved. */
export function skippedShifts(from: string | null, to: string): string[] {
  const out: string[] = [];
  if (!from) return out;
  for (
    let k = nextShift(from);
    shiftOrder(k) < shiftOrder(to) && out.length < 400;
    k = nextShift(k)
  )
    out.push(k);
  return out;
}

/* ------------------------------------------------------------------ */
/* The station's nozzles                                               */
/* ------------------------------------------------------------------ */

/** "No.4", "4", "Nozzle 4" and "4 petrol" are all nozzle 4. */
export function nozzleNumber(label: unknown): number | null {
  const m = /^\s*(?:no\.?|nozzle|pump|n)?\s*#?\s*0*(\d{1,2})\b/i.exec(
    String(label ?? ""),
  );
  return m ? Number(m[1]) : null;
}

/** Only rows whose meters were really read tell us a nozzle's last reading. */
const wasRead = (p: any) => (num(p?.closingKsh) ?? 0) > 0;

/**
 * Every nozzle the station has before `key`, with its last known readings.
 *
 * A nozzle that was not used, or not written down, for many shifts must not
 * disappear, so older shifts are searched until each one is found. Once a
 * shift was closed here it lists all nozzles, and is trusted as the full set.
 */
export function stationNozzles(
  history: Record<string, any> | undefined,
  key: string,
): Nozzle[] {
  const found = new Map<string, Nozzle & { pinned: boolean }>();
  for (const k of shiftsBefore(history, key)) {
    const entry = history![k];
    for (const [fuel, pumps] of Object.entries(shiftPumpsByFuel(entry)))
      for (const p of pumps as any[]) {
        const id = String(p?.id || "").trim();
        if (!id || found.has(id) || !wasRead(p)) continue;
        const pinned = num(p.nozzleNo);
        found.set(id, {
          id,
          no: pinned ?? nozzleNumber(p.name) ?? 0,
          pinned: pinned !== null,
          fuel,
          name: p.name || undefined,
          lastKsh: num(p.closingKsh),
          lastL: num(p.closingL),
          lastKey: k,
        });
      }
    if (entry?.shiftClose) break;
  }
  return numbered([...found.values()]);
}

/** Give every nozzle its own number, keeping the ones already decided. */
function numbered(list: Array<Nozzle & { pinned?: boolean }>): Nozzle[] {
  const used = new Set<number>();
  const order = [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  for (const n of order) {
    if (!n.no || used.has(n.no)) n.no = 0;
    else used.add(n.no);
  }
  for (const n of list) {
    if (n.no) continue;
    let next = 1;
    while (used.has(next)) next += 1;
    n.no = next;
    used.add(next);
  }
  return list
    .map(({ pinned: _pinned, ...n }) => n as Nozzle)
    .sort((a, b) => a.no - b.no);
}

/** Last recorded closing dip per fuel before `key`. */
export function previousDips(
  history: Record<string, any> | undefined,
  key: string,
): Record<string, { litres: number; key: string }> {
  const out: Record<string, { litres: number; key: string }> = {};
  for (const k of shiftsBefore(history, key)) {
    for (const [fuel, litres] of Object.entries(closingDips(history![k])))
      if (!out[fuel] && litres > 0) out[fuel] = { litres, key: k };
    if (out.petrol && out.diesel) break;
  }
  return out;
}

/** Closing dips of a saved shift. A dip nobody took is left out. */
export function closingDips(entry: any): Record<string, number> {
  const out: Record<string, number> = {};
  const taken = entry?.shiftClose?.dips as
    Record<string, { closing: Num }> | undefined;
  if (taken) {
    for (const [fuel, d] of Object.entries(taken))
      if (has(d?.closing)) out[fuel] = d.closing;
    return out;
  }
  for (const [fuel, v] of Object.entries(entry?.fuelTankValuesByType || {})) {
    const n = num((v as any)?.closing);
    if (n) out[fuel] = n;
  }
  const petrol = num(entry?.pmsTankClosing);
  const diesel = num(entry?.agoTankClosing);
  if (petrol) out.petrol = petrol;
  if (diesel) out.diesel = diesel;
  return out;
}

/* ------------------------------------------------------------------ */
/* Placing what was read                                               */
/* ------------------------------------------------------------------ */

const fuelOf = (raw: string | null | undefined): string | null => {
  const s = String(raw || "").toLowerCase();
  if (/petrol|pms|super|\bp\b/.test(s)) return "petrol";
  if (/diesel|ago|\bd\b/.test(s)) return "diesel";
  if (/kero|dpk|\bik\b/.test(s)) return "kerosene";
  return null;
};
export const readFuel = fuelOf;

/**
 * The meters have hardly moved since the last shift, so a reading belongs to
 * the nozzle it is closest to. Half a percent is many shifts of sales on a
 * totalizer, and far less than the distance between two nozzles.
 */
const NEAR = 0.005;

const away = (read: Num, last: Num) =>
  has(read) && has(last) && last > 0 ? Math.abs(read - last) / last : 9;

/**
 * A page is often photographed with its edge cut off: 133,069,700.40 is read
 * as 33,069,700.40, and 60,204,110.25 as 204,110.25. The last reading of the
 * same nozzle says which digits are missing, up to three of them.
 */
export function completeReading(read: Num, last: Num): Num {
  if (!has(read) || !has(last) || away(read, last) <= NEAR || read >= last)
    return read;
  const size = String(Math.trunc(last)).length;
  for (let d = size - 1; d >= Math.max(3, size - 3); d--) {
    const unit = 10 ** d;
    if (read >= unit) break;
    const base = Math.floor(last / unit) * unit;
    for (const full of [base + read, base + unit + read])
      // Meters only go up, so the full reading is never below the last one.
      if (full >= last - 0.05 && away(full, last) <= NEAR) return r2(full);
  }
  return read;
}

/** How well a block fits a nozzle, and the block the right way round for it. */
function fit(raw: ReadBlock, n: Nozzle): { d: number; block: ReadBlock } {
  const turned: ReadBlock = {
    ...raw,
    topKsh: raw.topL,
    topL: raw.topKsh,
    bottomKsh: raw.bottomL,
    bottomL: raw.bottomKsh,
  };
  let best = { d: 9, block: raw };
  for (const block of [raw, turned]) {
    const ksh = block.bottomKsh ?? block.topKsh;
    const litres = block.bottomL ?? block.topL;
    // One misread digit in either counter must not lose the nozzle.
    let d = Math.min(away(ksh, n.lastKsh), away(litres, n.lastL));
    // Both counters cut off: only an exact previous Top is proof enough.
    if (
      d > NEAR &&
      has(n.lastKsh) &&
      has(n.lastL) &&
      Math.abs((completeReading(ksh, n.lastKsh) ?? 0) - n.lastKsh) <= 0.05 &&
      Math.abs((completeReading(litres, n.lastL) ?? 0) - n.lastL) <= 0.05
    )
      d = NEAR / 10;
    if (d < best.d) best = { d, block };
  }
  return best;
}

/** Fill in the digits the photo cut off, and remember what was read. */
function completeBlock(
  b: ReadBlock,
  n: Nozzle,
): { block: ReadBlock; completed: NozzleLine["completed"] } {
  const block = { ...b };
  const completed: NonNullable<NozzleLine["completed"]> = {};
  for (const [f, last] of [
    ["topKsh", n.lastKsh],
    ["topL", n.lastL],
    ["bottomKsh", n.lastKsh],
    ["bottomL", n.lastL],
  ] as const) {
    const full = completeReading(b[f], last);
    if (full === b[f]) continue;
    completed[f] = b[f]!;
    block[f] = full;
  }
  block.uncertain = (b.uncertain || []).filter((f) => !(f in completed));
  return {
    block,
    completed: Object.keys(completed).length ? completed : undefined,
  };
}

/** Bigger is closing; shillings are always more than litres. */
export function tidyBlock(raw: ReadBlock, turn = true): ReadBlock {
  const b = { ...raw };
  if (turn && has(b.topKsh) && has(b.topL) && b.topKsh < b.topL)
    [b.topKsh, b.topL] = [b.topL, b.topKsh];
  if (turn && has(b.bottomKsh) && has(b.bottomL) && b.bottomKsh < b.bottomL)
    [b.bottomKsh, b.bottomL] = [b.bottomL, b.bottomKsh];
  // A single reading is a Top.
  if (!has(b.topKsh) && !has(b.topL)) {
    b.topKsh = b.bottomKsh;
    b.topL = b.bottomL;
    b.bottomKsh = null;
    b.bottomL = null;
  }
  if (
    has(b.topKsh) &&
    has(b.bottomKsh) &&
    b.topKsh < b.bottomKsh &&
    !(has(b.topL) && has(b.bottomL) && b.topL > b.bottomL)
  ) {
    [b.topKsh, b.bottomKsh] = [b.bottomKsh, b.topKsh];
    [b.topL, b.bottomL] = [b.bottomL, b.topL];
  }
  return b;
}

const blank = (n: Nozzle): NozzleLine => ({
  ...n,
  topKsh: null,
  topL: null,
  bottomKsh: null,
  bottomL: null,
  writtenKsh: null,
  writtenL: null,
  testL: 0,
  uncertain: [],
});

export function setBlock(line: NozzleLine, b: ReadBlock): NozzleLine {
  return {
    ...line,
    topKsh: b.topKsh,
    topL: b.topL,
    bottomKsh: b.bottomKsh,
    bottomL: b.bottomL,
    writtenKsh: b.writtenKsh,
    writtenL: b.writtenL,
    uncertain: b.uncertain || [],
  };
}

const FIELDS = [
  "topKsh",
  "topL",
  "bottomKsh",
  "bottomL",
  "writtenKsh",
  "writtenL",
] as const;

/** Put the readings of one or more photos of the same shift on the nozzles. */
export function placeBlocks(
  nozzles: Nozzle[],
  blocks: ReadBlock[],
): { lines: NozzleLine[]; unplaced: ReadBlock[]; conflicts: string[] } {
  const lines = new Map(nozzles.map((n) => [n.id, blank(n)]));
  const taken = new Set<string>();
  const unplaced: ReadBlock[] = [];
  const conflicts: string[] = [];

  const matchOf = (b: ReadBlock): { n: Nozzle; block: ReadBlock } | null => {
    const no = nozzleNumber(b.number);
    const fuel = fuelOf(b.fuel) ?? fuelOf(b.number);
    const byNear = nozzles
      .map((n) => ({ n, ...fit(b, n) }))
      .sort((x, y) => x.d - y.d);
    const best = byNear[0];
    // The meters decide first: a label can be misread, two totalizers with
    // the same reading do not happen.
    if (
      best &&
      best.d <= NEAR &&
      (byNear.length < 2 || byNear[1].d > best.d * 4 || byNear[1].d > NEAR)
    )
      return best;
    // A nozzle with no earlier reading can only be known by its number.
    const named = nozzles.find(
      (n) => n.no === no && (!fuel || n.fuel === fuel) && !has(n.lastKsh),
    );
    return named ? { n: named, block: tidyBlock(b) } : null;
  };

  for (const raw of blocks) {
    if (FIELDS.slice(0, 4).every((f) => !has(raw[f]))) continue;
    const match = matchOf(raw);
    if (!match) {
      unplaced.push(tidyBlock(raw));
      continue;
    }
    const { n } = match;
    const label = fuelOf(raw.fuel) ?? fuelOf(raw.number);
    if (label && label !== n.fuel)
      conflicts.push(
        `No.${n.no} is saved as ${title(n.fuel)}, but the page calls it ${title(label)}. Change its fuel below if the page is right.`,
      );
    const { block, completed } = completeBlock(match.block, n);
    const b = tidyBlock(block, false);
    if (!taken.has(n.id)) {
      lines.set(n.id, { ...setBlock(lines.get(n.id)!, b), completed });
      taken.add(n.id);
      continue;
    }
    // The same nozzle again: another photo of the page, or a second page.
    const line = { ...lines.get(n.id)! };
    for (const f of FIELDS) {
      if (!has(b[f])) continue;
      if (!has(line[f])) line[f] = b[f];
      else if (Math.abs(line[f]! - b[f]!) > 0.005) {
        conflicts.push(
          `No.${n.no}: the photos show two different values, ${fmt(line[f]!)} and ${fmt(b[f]!)}.`,
        );
        line.uncertain = [...new Set([...line.uncertain, f])];
      }
    }
    lines.set(n.id, line);
  }
  return { lines: [...lines.values()], unplaced, conflicts };
}

export const LESS = "Less";
const isLess = (e: DraftExpense) => /^less$/i.test(e.name.trim());

/**
 * "Less" is money taken out of the cash. Some pages write Cash before it is
 * taken off, some after. The page's own total says which: till, expenses, Less
 * and the cash that is left make the sales.
 */
export function settleLess(draft: ShiftDraft): {
  draft: ShiftDraft;
  note: string | null;
} {
  const less = draft.expenses.find(isLess)?.amount;
  const total = draft.totalSales;
  if (!has(less) || !less || !has(draft.cash) || !has(total))
    return { draft, note: null };
  const all =
    draft.tills.reduce((s, t) => s + t, 0) +
    draft.expenses.reduce((s, e) => s + (e.amount || 0), 0) +
    draft.cash;
  // `all` counts Less. Without it, is the page closer to its own total?
  if (Math.abs(all - less - total) >= Math.abs(all - total))
    return { draft, note: null };
  const cash = r2(draft.cash - less);
  return {
    draft: { ...draft, cash },
    note: `Cash ${fmt(draft.cash)} on the page is before Less ${fmt(less)}. ${fmt(cash)} is left.`,
  };
}

/**
 * Two pages that show the same nozzles at different readings are different
 * shifts. One figure that differs is a misread; most of them is not.
 */
export function areDifferentShifts(pages: PageReading[]): boolean {
  const values = (b: ReadBlock) => [b.topKsh, b.topL].filter(has);
  const close = (a: number, b: number) =>
    Math.abs(a - b) / Math.max(a, b) < NEAR;
  return pages.some((p, i) =>
    pages.slice(i + 1).some((q) => {
      let matched = 0;
      let moved = 0;
      for (const x of p.blocks)
        for (const y of q.blocks) {
          const pairs = values(x).flatMap((v) =>
            values(y)
              .filter((w) => close(v, w))
              .map((w) => Math.abs(v - w)),
          );
          if (!pairs.length) continue;
          matched += 1;
          if (pairs.every((d) => d > 1)) moved += 1;
        }
      return moved > matched / 2;
    }),
  );
}

/**
 * A digit too many, such as 12334567.89 for 1234567.89: the figure without one
 * of its digits that makes the litres fit the price.
 */
function withoutExtraDigit(
  long: number,
  /** How far the litres are from the price, 0 being exact. */
  miss: (x: number) => number,
): number | null {
  const text = long.toFixed(2);
  const options = new Map<number, number>();
  for (let i = 0; i < text.length - 3; i++) {
    const x = Number(text.slice(0, i) + text.slice(i + 1));
    if (miss(x) < 0.03) options.set(x, miss(x));
  }
  const [best, next] = [...options].sort((x, y) => x[1] - y[1]);
  // Two digits that could both be the extra one: only a clear winner counts.
  return best && (!next || next[1] > best[1] * 3) ? best[0] : null;
}

/** What this fuel really sold at in this shift, or else the station's price. */
function pricesOf(
  draft: ShiftDraft,
  board: Record<string, number> = {},
): (line: NozzleLine) => number {
  return (line) => {
    const seen = draft.nozzles
      .filter((n) => n.id !== line.id && n.fuel === line.fuel)
      .map((n) => {
        const ksh = (n.topKsh ?? 0) - (n.bottomKsh ?? n.lastKsh ?? 0);
        const litres = (n.topL ?? 0) - (n.bottomL ?? n.lastL ?? 0);
        return litres > 20 ? ksh / litres : 0;
      })
      .filter((p) => p > 0);
    const price = board[line.fuel] || 0;
    return (
      seen.find((p) => !price || Math.abs(p - price) / price < 0.03) ?? price
    );
  };
}

/** The saved shift that already has the Tops of this page, if any. */
export function shiftWithTops(
  history: Record<string, any> | undefined,
  draft: ShiftDraft,
): string | null {
  const read = draft.nozzles.filter((n) => has(n.topKsh) && has(n.bottomKsh));
  if (!read.length) return null;
  const own = `${draft.date}_${draft.shift}`;
  for (const [key, entry] of Object.entries(history || {})) {
    if (key === own || entry?.totalsOnly || !isShiftKey(key)) continue;
    const rows = Object.values(shiftPumpsByFuel(entry)).flat() as any[];
    if (
      read.every((n) => {
        const p = rows.find((x) => String(x.id) === n.id);
        return (
          p &&
          num(p.closingKsh) === n.topKsh &&
          num(p.openingKsh) !== num(p.closingKsh)
        );
      })
    )
      return key;
  }
  return null;
}

/** The first page ever: its pairs become the station's nozzles, in order. */
export function nozzlesFromPage(
  pages: PageReading[],
  fallbackFuel: string,
): { nozzles: Nozzle[]; blocks: ReadBlock[] } {
  const blocks = pages[0].blocks
    .map((b) => tidyBlock(b))
    .filter((b) => has(b.topKsh) || has(b.topL));
  const taken = new Set<number>();
  const nozzles = blocks.map((b) => {
    let no = nozzleNumber(b.number) ?? 1;
    while (taken.has(no)) no += 1;
    taken.add(no);
    return {
      id: `N${no}`,
      no,
      fuel: fuelOf(b.fuel) ?? fuelOf(b.number) ?? fallbackFuel,
      name: `No.${no}`,
      lastKsh: null,
      lastL: null,
      lastKey: null,
    };
  });
  return {
    nozzles,
    blocks: blocks.map((b, i) => ({ ...b, number: String(nozzles[i].no) })),
  };
}

/** One draft from everything read for this shift. */
export function draftFromPages(
  date: string,
  shift: "Day" | "Night",
  nozzles: Nozzle[],
  pages: PageReading[],
): { draft: ShiftDraft; conflicts: string[] } {
  const { lines, unplaced, conflicts } = placeBlocks(
    nozzles,
    pages.flatMap((p) => p.blocks),
  );
  const once = (label: string, values: Num[]): Num => {
    const seen = [...new Set(values.filter(has))];
    if (seen.length > 1)
      conflicts.push(
        `${label}: the photos show ${seen.map(fmt).join(" and ")}. The first is used.`,
      );
    return seen[0] ?? null;
  };
  const expenses: DraftExpense[] = [];
  for (const page of pages) {
    // A second photo of the same page repeats its lines; the same line twice
    // on ONE page is two payments.
    const before = [...expenses];
    for (const e of page.expenses) {
      const i = before.findIndex(
        (x) =>
          x.name.trim().toLowerCase() === e.name.trim().toLowerCase() &&
          x.amount === e.amount,
      );
      if (i >= 0) before.splice(i, 1);
      else expenses.push(tidyExpense(e));
    }
  }
  const less = once(
    LESS,
    pages.map((p) => p.less ?? null),
  );
  if (has(less) && less > 0 && !expenses.some(isLess))
    expenses.push({ name: LESS, amount: less });
  const tillPages = pages.filter((p) => p.tills.length);
  const sum = (a: number[]) => r2(a.reduce((s, x) => s + x, 0));
  once(
    "Till",
    tillPages.map((p) => sum(p.tills)),
  );
  const dips: ShiftDraft["dips"] = {};
  for (const fuel of new Set([
    "petrol",
    "diesel",
    ...pages.flatMap((p) => Object.keys(p.dips)),
  ]))
    dips[fuel] = {
      closing: once(
        `${title(fuel)} dipstick`,
        pages.map((p) => p.dips[fuel] ?? null),
      ),
      delivered: 0,
    };
  const settled = settleLess({
    date,
    shift,
    nozzles: lines,
    unplaced,
    totalSales: once(
      "Total sales",
      pages.map((p) => p.totalSales),
    ),
    tills: tillPages[0]?.tills ?? [],
    cash: once(
      "Cash",
      pages.map((p) => p.cash),
    ),
    expenses,
    dips,
  });
  if (settled.note) conflicts.push(settled.note);
  return { conflicts, draft: settled.draft };
}

/**
 * Add what a later photo shows to a shift that was already read or typed.
 * What is there stays, because the operator may have corrected it.
 */
export function mergeRead(
  now: ShiftDraft,
  read: ShiftDraft,
): { draft: ShiftDraft; conflicts: string[] } {
  const conflicts: string[] = [];
  const keep = (label: string, a: Num, b: Num): Num => {
    if (has(a) && has(b) && Math.abs(a - b) > 0.005)
      conflicts.push(
        `${label}: the new photo shows ${fmt(b)}, but ${fmt(a)} is entered. ${fmt(a)} is kept.`,
      );
    return a ?? b;
  };
  const nozzles = now.nozzles.map((n) => {
    const r = read.nozzles.find((x) => x.id === n.id);
    if (!r) return n;
    const out = { ...n, completed: n.completed ?? r.completed };
    for (const f of FIELDS) {
      if (n[f] === null && r[f] !== null && r.uncertain.includes(f))
        out.uncertain = [...out.uncertain, f];
      out[f] = keep(`No.${n.no}`, n[f], r[f]);
    }
    return out;
  });
  const rest = [...now.expenses];
  const added = read.expenses.filter((e) => {
    const i = rest.findIndex(
      (x) => x.name.trim().toLowerCase() === e.name.trim().toLowerCase(),
    );
    if (i < 0) return true;
    keep(e.name, rest[i].amount, e.amount);
    rest.splice(i, 1);
    return false;
  });
  const total = (t: number[]) => r2(t.reduce((s, x) => s + x, 0));
  if (now.tills.length && read.tills.length)
    keep("Till", total(now.tills), total(read.tills));
  const dips = { ...now.dips };
  for (const [fuel, d] of Object.entries(read.dips)) {
    const mine = dips[fuel] ?? { closing: null, delivered: 0 };
    dips[fuel] = {
      ...mine,
      closing: keep(`${title(fuel)} dipstick`, mine.closing, d.closing),
      delivered: mine.delivered || d.delivered,
    };
  }
  return {
    conflicts,
    draft: {
      ...now,
      nozzles,
      unplaced: [...now.unplaced, ...read.unplaced],
      totalSales: keep("Total sales", now.totalSales, read.totalSales),
      tills: now.tills.length ? now.tills : read.tills,
      cash: keep("Cash", now.cash, read.cash),
      expenses: [...now.expenses, ...added],
      dips,
    },
  };
}

/** "20 x 234.10 = 4,682": the app multiplies, it does not trust the page. */
export function tidyExpense(e: ReadExpense): DraftExpense {
  const priced = has(e.quantity) && has(e.unitPrice);
  return {
    name: e.name.trim() || "Expense",
    amount:
      priced && !has(e.amount) ? r2(e.quantity! * e.unitPrice!) : e.amount,
    ...(priced ? { quantity: e.quantity, unitPrice: e.unitPrice } : {}),
  };
}

export function emptyDraft(
  date: string,
  shift: "Day" | "Night",
  nozzles: Nozzle[],
): ShiftDraft {
  return draftFromPages(date, shift, nozzles, []).draft;
}

/** A nozzle as an empty line of a draft. */
export const addNozzle = (draft: ShiftDraft, n: Nozzle): ShiftDraft => ({
  ...draft,
  nozzles: [...draft.nozzles, blank(n)].sort((a, b) => a.no - b.no),
});

/** Previous Tops as they are saved now, in case an earlier shift changed. */
export function withPreviousTops(
  draft: ShiftDraft,
  history: Record<string, any> | undefined,
): ShiftDraft {
  const now = new Map(
    stationNozzles(history, `${draft.date}_${draft.shift}`).map((n) => [
      n.id,
      n,
    ]),
  );
  return {
    ...draft,
    nozzles: draft.nozzles.map((n) => {
      const p = now.get(n.id);
      return p
        ? { ...n, lastKsh: p.lastKsh, lastL: p.lastL, lastKey: p.lastKey }
        : n;
    }),
  };
}

/* ------------------------------------------------------------------ */
/* The sums and the checks                                             */
/* ------------------------------------------------------------------ */

export type NozzleStatus =
  "sold" | "reading_only" | "carried" | "no_reading" | "error";

export interface NozzleResult {
  id: string;
  no: number;
  fuel: string;
  name?: string;
  status: NozzleStatus;
  topKsh: number;
  topL: number;
  bottomKsh: number;
  bottomL: number;
  /** Counted as sold. */
  ksh: number;
  litres: number;
  /** What the meters moved, counted or not. */
  movedKsh: number;
  movedL: number;
  testL: number;
  price: Num;
  bottomFromPrevious: boolean;
}

export interface Flag {
  level: "error" | "warn" | "info" | "ask";
  text: string;
  nozzleId?: string;
  /** A correction the operator can accept with one tap. */
  fix?: { label: string; field: (typeof FIELDS)[number]; value: number };
}

export interface FuelDip {
  fuel: string;
  previous: Num;
  previousKey: string | null;
  delivered: number;
  closing: Num;
  sold: Num;
  pump: number;
  variance: Num;
}

export interface ShiftResult {
  key: string;
  nozzles: NozzleResult[];
  byFuel: Record<string, { ksh: number; litres: number }>;
  ksh: number;
  litres: number;
  /** The total on the page when it agrees, otherwise the calculated one. */
  totalSales: number;
  salesDiff: Num;
  till: number;
  expenses: number;
  expectedCash: number;
  cash: number;
  cashWritten: boolean;
  /** Till + expenses + cash minus total sales. Negative is a shortage. */
  cashDiff: number;
  cashLevel: "ok" | "warn" | "bad";
  dips: FuelDip[];
  flags: Flag[];
  canFinalise: boolean;
}

export interface CheckContext {
  history: Record<string, any> | undefined;
  /** Station price per litre, by fuel. */
  prices?: Record<string, number>;
  conflicts?: string[];
}

const TOLERANCE = 1;

/** True when the two numbers differ in exactly one digit: a likely misread. */
export function oneDigitApart(a: number, b: number): boolean {
  const x = a.toFixed(2);
  const y = b.toFixed(2);
  if (x.length !== y.length) return false;
  let n = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) n += 1;
  return n === 1;
}

export const fmt = (n: number): string =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** "8,100", or "81,400.50" when there are cents. */
export const plainNumber = (n: number): string =>
  Number.isInteger(n) ? n.toLocaleString("en-US") : fmt(n);

export const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function closeNozzle(
  line: NozzleLine,
  flags: Flag[],
  expected: number,
  /** Shifts are missing between the last saved one and this one. */
  gap: boolean,
): NozzleResult {
  const flag = (
    level: Flag["level"],
    text: string,
    fix?: Flag["fix"],
  ): number =>
    flags.push({
      level,
      text: `No.${line.no} ${title(line.fuel)}: ${text}`,
      nozzleId: line.id,
      fix,
    });
  const base = {
    id: line.id,
    no: line.no,
    fuel: line.fuel,
    name: line.name,
    ksh: 0,
    litres: 0,
    movedKsh: 0,
    movedL: 0,
    testL: 0,
    price: null as Num,
    bottomFromPrevious: false,
  };
  const last = has(line.lastKsh) && has(line.lastL);
  const read = has(line.topKsh) || has(line.topL);

  if (!read) {
    if (!last) {
      flag("error", "no reading yet. Enter its Top to start it.");
      return {
        ...base,
        status: "no_reading",
        topKsh: 0,
        topL: 0,
        bottomKsh: 0,
        bottomL: 0,
      };
    }
    return {
      ...base,
      status: "carried",
      topKsh: line.lastKsh!,
      topL: line.lastL!,
      bottomKsh: line.lastKsh!,
      bottomL: line.lastL!,
      bottomFromPrevious: true,
    };
  }

  const bottomWritten = has(line.bottomKsh) || has(line.bottomL);
  // The first reading ever of a nozzle, with no sale beside it: it starts here.
  const starts =
    !bottomWritten &&
    !has(line.lastKsh) &&
    !has(line.lastL) &&
    !has(line.writtenKsh) &&
    !has(line.writtenL);
  const bottomKsh =
    line.bottomKsh ?? line.lastKsh ?? (starts ? line.topKsh : null);
  const bottomL = line.bottomL ?? line.lastL ?? (starts ? line.topL : null);
  const topKsh = line.topKsh;
  const topL = line.topL;
  if (!has(topKsh) || !has(topL) || !has(bottomKsh) || !has(bottomL)) {
    flag(
      "error",
      !has(topKsh) || !has(topL)
        ? `the Top ${has(topKsh) ? "litres" : "Ksh"} could not be read. Type it from the page.`
        : "no Bottom on the page and no earlier shift to take it from. Type it in.",
    );
    return {
      ...base,
      status: "error",
      topKsh: topKsh ?? 0,
      topL: topL ?? 0,
      bottomKsh: bottomKsh ?? 0,
      bottomL: bottomL ?? 0,
    };
  }

  const cut = Object.entries(line.completed || {}).filter(
    ([f, was]) =>
      line[f as ReadingField] ===
      completeReading(was, /L$/.test(f) ? line.lastL : line.lastKsh),
  );
  if (cut.length)
    flag(
      "info",
      `the start of ${cut
        .map(
          ([f, was]) => `${fmt(was!)} (now ${fmt(line[f as ReadingField]!)})`,
        )
        .join(
          " and ",
        )} was cut off in the photo. It was completed from the last shift.`,
    );

  const movedKsh = r2(topKsh - bottomKsh);
  const movedL = r2(topL - bottomL);
  const out = {
    ...base,
    topKsh,
    topL,
    bottomKsh,
    bottomL,
    movedKsh,
    movedL,
    bottomFromPrevious: !bottomWritten,
  };

  if (starts) {
    flag("info", "this is its first reading here. It starts from it, sold 0.");
    return { ...out, status: "reading_only" };
  }

  // Continuity: a Bottom is the previous Top. After a shift that was not saved
  // the difference is that shift's sales, and must not be counted in this one.
  const between =
    gap &&
    last &&
    bottomWritten &&
    bottomKsh > line.lastKsh! + 0.005 &&
    bottomL >= line.lastL! - 0.005 &&
    !oneDigitApart(bottomKsh, line.lastKsh!);
  if (between)
    flag(
      "info",
      `sold ${fmt(r2(bottomKsh - line.lastKsh!))} Ksh / ${fmt(r2(bottomL - line.lastL!))} L in the shifts that were not saved. Not counted here.`,
    );
  else if (bottomWritten && last)
    for (const [f, read_, prev, unit] of [
      ["bottomKsh", bottomKsh, line.lastKsh!, "Ksh"],
      ["bottomL", bottomL, line.lastL!, "litres"],
    ] as const)
      if (Math.abs(read_ - prev) > 0.005)
        flag(
          "warn",
          `Bottom ${unit} ${fmt(read_)} is not the previous Top ${fmt(prev)}${
            oneDigitApart(read_, prev)
              ? ". Only one digit differs, so it is probably a misread"
              : ` (${read_ > prev ? "+" : ""}${fmt(r2(read_ - prev))})`
          }.`,
          { label: "Use previous Top", field: f, value: prev },
        );

  if (movedKsh < 0 || movedL < 0) {
    // Ten times too big means one digit too many.
    const right =
      movedKsh > 0 && bottomL > topL * 5
        ? withoutExtraDigit(bottomL, (x) =>
            topL > x && expected > 0
              ? Math.abs(movedKsh / (topL - x) - expected) / expected
              : 1,
          )
        : null;
    flag(
      "error",
      `Top ${movedKsh < 0 ? "Ksh" : "litres"} is below its Bottom. A meter cannot go backwards.${
        right ? ` ${fmt(bottomL)} seems to have one digit too many.` : ""
      }`,
      right
        ? { label: `Use Bottom ${fmt(right)}`, field: "bottomL", value: right }
        : undefined,
    );
    return { ...out, status: "error" };
  }

  // Only a Top was written and nobody wrote a sale for it.
  const readingOnly =
    (!bottomWritten || line.countMovement === false) &&
    !has(line.writtenKsh) &&
    !has(line.writtenL);
  if (readingOnly && line.countMovement !== true) {
    if (movedKsh === 0 && movedL === 0) return { ...out, status: "carried" };
    if (line.countMovement === undefined)
      flag(
        "ask",
        `only one reading is on the page. It moved ${fmt(movedKsh)} Ksh / ${fmt(movedL)} L since the last shift. Count it as sales?`,
      );
    return { ...out, status: "reading_only" };
  }

  // A written sale that agrees with the meters is the figure in the book.
  let ksh = movedKsh;
  let litres = movedL;
  if (has(line.writtenKsh)) {
    if (Math.abs(line.writtenKsh - movedKsh) <= TOLERANCE)
      ksh = line.writtenKsh;
    else {
      const should = r2(bottomKsh + line.writtenKsh);
      flag(
        "warn",
        `the page says ${fmt(line.writtenKsh)} Ksh sold, the readings give ${fmt(movedKsh)}. The readings are used.`,
        oneDigitApart(should, topKsh)
          ? { label: `Use Top ${fmt(should)}`, field: "topKsh", value: should }
          : undefined,
      );
    }
  }
  if (has(line.writtenL)) {
    if (Math.abs(line.writtenL - movedL) <= 0.05) litres = line.writtenL;
    else {
      const should = r2(bottomL + line.writtenL);
      flag(
        "warn",
        `the page says ${fmt(line.writtenL)} litres sold, the readings give ${fmt(movedL)}. The readings are used.`,
        oneDigitApart(should, topL)
          ? { label: `Use Top ${fmt(should)} L`, field: "topL", value: should }
          : undefined,
      );
    }
  }
  const price = litres > 0 ? r2(ksh / litres) : null;
  const testL = Math.min(Math.max(line.testL || 0, 0), litres);
  if (testL > 0 && litres > 0) {
    // Poured back into the tank: the meters moved, nothing was sold.
    ksh = r2(ksh - (testL * ksh) / litres);
    litres = r2(litres - testL);
  }
  return { ...out, status: "sold", ksh, litres, testL, price };
}

export function closeShift(draft: ShiftDraft, ctx: CheckContext): ShiftResult {
  const key = `${draft.date}_${draft.shift}`;
  const flags: Flag[] = (ctx.conflicts || []).map((text) => ({
    level: "warn",
    text,
  }));
  const latest = lastReadShift(ctx.history, key) ?? null;
  const skipped = skippedShifts(latest, key);
  const price = pricesOf(draft, ctx.prices);
  const nozzles = draft.nozzles.map((n) =>
    closeNozzle(n, flags, price(n), skipped.length > 0),
  );

  for (const n of draft.nozzles)
    if (!n.no || draft.nozzles.some((o) => o.id < n.id && o.no === n.no))
      flags.push({
        level: "error",
        nozzleId: n.id,
        text: n.no
          ? `Two nozzles are numbered ${n.no}. Give each its own number.`
          : "A nozzle has no number.",
      });
  for (const b of draft.unplaced)
    flags.push({
      level: "error",
      text: `${fmt(b.topKsh ?? b.topL ?? 0)} matches no nozzle. Choose which one it is.`,
    });
  for (const n of draft.nozzles)
    if (n.uncertain.length)
      flags.push({
        level: "warn",
        nozzleId: n.id,
        text: `No.${n.no} ${title(n.fuel)}: hard to read on the page. Compare the marked figures with the photo.`,
      });

  // Shillings per litre: nozzles of one fuel sell at one price.
  const checkPrice = (n: NozzleResult) => {
    if (n.price === null || n.litres < 2) return;
    // What the other nozzles charged in this shift is nearer than the board,
    // unless it is another nozzle that has the wrong reading.
    const expected = price(draft.nozzles.find((x) => x.id === n.id)!);
    if (!expected) return;
    if (Math.abs(n.price - expected) / expected > 0.03)
      flags.push({
        level: "warn",
        nozzleId: n.id,
        text: `No.${n.no} ${title(n.fuel)}: ${fmt(n.ksh)} / ${fmt(n.litres)} L is ${fmt(n.price)} per litre, but the price is about ${fmt(expected)}. One of its readings is probably wrong: at that price the Top would be about ${Math.round(n.bottomL + n.movedKsh / expected).toLocaleString("en-US")} litres, not ${fmt(n.topL)}. Check the pump before closing, because the next shift starts from it.`,
      });
  };
  nozzles.forEach(checkPrice);

  const byFuel: ShiftResult["byFuel"] = {};
  for (const n of nozzles) {
    const row = (byFuel[n.fuel] ??= { ksh: 0, litres: 0 });
    row.ksh = r2(row.ksh + n.ksh);
    row.litres = r2(row.litres + n.litres);
  }
  const ksh = r2(nozzles.reduce((s, n) => s + n.ksh, 0));
  const litres = r2(nozzles.reduce((s, n) => s + n.litres, 0));

  const salesDiff = has(draft.totalSales) ? r2(ksh - draft.totalSales) : null;
  const agrees = salesDiff !== null && Math.abs(salesDiff) <= TOLERANCE;
  const totalSales = agrees ? draft.totalSales! : ksh;
  if (salesDiff !== null && !agrees) {
    const uncounted = nozzles.find(
      (n) =>
        n.status === "reading_only" &&
        Math.abs(n.movedKsh + salesDiff) <= TOLERANCE,
    );
    flags.push({
      level: "warn",
      text: `The page says total sales ${fmt(draft.totalSales!)}, the readings give ${fmt(ksh)} (difference ${fmt(salesDiff)}).${
        uncounted ? ` Counting No.${uncounted.no} would explain it.` : ""
      }`,
      nozzleId: uncounted?.id,
    });
  }

  for (const [i, e] of draft.expenses.entries()) {
    const why = isLess(e) ? null : unclear(e.name);
    if (why)
      flags.push({
        // Without a word nobody can say later what was paid.
        level: /\p{L}{2}/u.test(e.name) ? "warn" : "error",
        text: `Expense ${i + 1}${has(e.amount) ? ` of ${fmt(e.amount)}` : ""}: ${why}`,
      });
    if (has(e.amount) && e.amount < 0)
      flags.push({
        level: "error",
        text: `Expense "${e.name}" is less than 0.`,
      });
    if (
      has(e.amount) &&
      draft.expenses
        .slice(0, i)
        .some(
          (x) =>
            x.amount === e.amount &&
            x.name.trim().toLowerCase() === e.name.trim().toLowerCase(),
        )
    )
      flags.push({
        level: "warn",
        text: `Expense "${e.name}" of ${fmt(e.amount)} is written twice. Delete one if it was paid once.`,
      });
    if (!has(e.amount))
      flags.push({
        level: "error",
        text: `Expense "${e.name}": the amount could not be read.`,
      });
    else if (
      has(e.quantity) &&
      has(e.unitPrice) &&
      Math.abs(e.quantity * e.unitPrice - e.amount) > TOLERANCE
    )
      flags.push({
        level: "warn",
        text: `Expense "${e.name}": ${e.quantity} x ${fmt(e.unitPrice)} is ${fmt(r2(e.quantity * e.unitPrice))}, but ${fmt(e.amount)} is written.`,
      });
  }

  const till = r2(draft.tills.reduce((s, t) => s + (t || 0), 0));
  const expenses = r2(draft.expenses.reduce((s, e) => s + (e.amount || 0), 0));
  const expectedCash = r2(totalSales - till - expenses);
  const cashWritten = has(draft.cash);
  const cash = cashWritten ? draft.cash! : expectedCash;
  const cashDiff = r2(cash - expectedCash);
  const off = Math.abs(cashDiff);
  const cashLevel = off <= TOLERANCE ? "ok" : off <= 50 ? "warn" : "bad";
  if (!draft.tills.length)
    flags.push({ level: "warn", text: "No Till amount was found." });
  if (!cashWritten)
    flags.push({
      level: "info",
      text: `No Cash amount was written, so ${fmt(expectedCash)} is calculated.`,
    });
  else if (cashLevel === "bad")
    flags.push({
      level: "warn",
      text: `Cash is ${cashDiff < 0 ? "short" : "over"} by ${fmt(off)}.`,
    });

  const prev = previousDips(ctx.history, key);
  const dips: FuelDip[] = Object.entries(draft.dips)
    .filter(([fuel, d]) => has(d.closing) || byFuel[fuel] || prev[fuel])
    .map(([fuel, d]) => {
      const previous = prev[fuel]?.litres ?? d.opening ?? null;
      const sold =
        has(d.closing) && previous !== null
          ? r2(previous + (d.delivered || 0) - d.closing)
          : null;
      const pump = byFuel[fuel]?.litres ?? 0;
      if (!has(d.closing))
        flags.push({
          level: "warn",
          text: `${title(fuel)} dipstick is missing.`,
        });
      else if (sold !== null && sold < 0)
        flags.push({
          level: "warn",
          text: `${title(fuel)} dipstick rose by ${fmt(-sold)} L. If fuel was offloaded, enter the litres delivered.`,
        });
      return {
        fuel,
        previous,
        previousKey: prev[fuel]?.key ?? null,
        delivered: d.delivered || 0,
        closing: d.closing,
        sold,
        pump,
        variance: sold === null ? null : r2(pump - sold),
      };
    });

  if (skipped.length)
    flags.push({
      level: "warn",
      text: `${skipped.length === 1 ? `${shiftName(skipped[0])} was` : `${skipped.length} shifts (${shiftName(skipped[0])} to ${shiftName(skipped[skipped.length - 1])}) were`} never saved. Sales in between appear as a difference between Bottom and previous Top.`,
    });
  const later = ctx.history?.[nextShift(key)];
  if (later) {
    const bottoms = Object.values(shiftPumpsByFuel(later)).flat() as any[];
    for (const n of nozzles) {
      const row = bottoms.find((p) => String(p.id) === n.id);
      const open = num(row?.openingKsh);
      if (open && Math.abs(open - n.topKsh) > 0.005)
        flags.push({
          level: "warn",
          nozzleId: n.id,
          text: `No.${n.no} ${title(n.fuel)}: ${shiftName(nextShift(key))} is already saved with Bottom ${fmt(open)}, but this Top is ${fmt(n.topKsh)}.`,
        });
    }
  }

  return {
    key,
    nozzles,
    byFuel,
    ksh,
    litres,
    totalSales,
    salesDiff,
    till,
    expenses,
    expectedCash,
    cash,
    cashWritten,
    cashDiff,
    cashLevel,
    dips,
    flags,
    canFinalise: nozzles.length > 0 && !flags.some((f) => f.level === "error"),
  };
}

/** "29 Dec Night" */
export function shiftName(key: string): string {
  const [date, shift] = key.split("_");
  const [y, m, d] = date.split("-").map(Number);
  const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", {
    month: "short",
    timeZone: "UTC",
  });
  return `${String(d).padStart(2, "0")} ${month} ${shift}`;
}

/* ------------------------------------------------------------------ */
/* The month                                                           */
/* ------------------------------------------------------------------ */

export interface MonthRow {
  key: string;
  petrolKsh: number;
  petrolL: number;
  dieselKsh: number;
  dieselL: number;
  otherKsh: number;
  otherL: number;
  ksh: number;
}

export interface MonthReport {
  month: string;
  rows: MonthRow[];
  /** Shifts of the period with no saved sales. */
  missing: string[];
  through: string | null;
  complete: boolean;
  total: Omit<MonthRow, "key">;
}

/** Every shift of `month` ("2026-12") up to `through`, or to the last saved. */
export function monthReport(
  history: Record<string, any> | undefined,
  month: string,
  through?: string,
): MonthReport {
  const saved = Object.keys(history || {})
    .filter((k) => isShiftKey(k) && k.startsWith(month))
    .sort((a, b) => (shiftOrder(a) < shiftOrder(b) ? -1 : 1));
  const rows: MonthRow[] = [];
  for (const k of saved) {
    const totals = shiftFuelTotals(history![k]);
    // Opened but never filled in is not a shift that sold nothing.
    if (
      !history![k]?.shiftClose &&
      !Object.values(totals).some((t) => t.amount)
    )
      continue;
    const row: MonthRow = {
      key: k,
      petrolKsh: r2(totals.petrol?.amount ?? 0),
      petrolL: r2(totals.petrol?.litres ?? 0),
      dieselKsh: r2(totals.diesel?.amount ?? 0),
      dieselL: r2(totals.diesel?.litres ?? 0),
      otherKsh: 0,
      otherL: 0,
      ksh: 0,
    };
    for (const [fuel, t] of Object.entries(totals))
      if (fuel !== "petrol" && fuel !== "diesel") {
        row.otherKsh = r2(row.otherKsh + t.amount);
        row.otherL = r2(row.otherL + t.litres);
      }
    row.ksh = r2(row.petrolKsh + row.dieselKsh + row.otherKsh);
    rows.push(row);
  }
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastOfMonth = `${month}-${String(days).padStart(2, "0")}_Night`;
  const end = through ?? rows[rows.length - 1]?.key ?? null;
  const inRange = rows.filter(
    (r) => end !== null && shiftOrder(r.key) <= shiftOrder(end),
  );
  const have = new Set(inRange.map((r) => r.key));
  const missing: string[] = [];
  if (end)
    for (
      let k = `${month}-01_Day`;
      shiftOrder(k) <= shiftOrder(end) && k.startsWith(month);
      k = nextShift(k)
    )
      if (!have.has(k)) missing.push(k);
  const add = (f: keyof Omit<MonthRow, "key">) =>
    r2(inRange.reduce((s, r) => s + r[f], 0));
  return {
    month,
    rows: inRange,
    missing,
    through: end,
    complete: end === lastOfMonth && missing.length === 0,
    total: {
      petrolKsh: add("petrolKsh"),
      petrolL: add("petrolL"),
      dieselKsh: add("dieselKsh"),
      dieselL: add("dieselL"),
      otherKsh: add("otherKsh"),
      otherL: add("otherL"),
      ksh: add("ksh"),
    },
  };
}

export interface PastedRow {
  key: string;
  petrolKsh: number;
  dieselKsh: number;
  petrolL: number;
  dieselL: number;
  /** Kerosene and the rest, when the table has that column. */
  otherKsh?: number;
}

/**
 * A shift known only by its totals, from a monthly table. Stored as one line
 * per fuel without readings, so every report counts it and no nozzle appears.
 */
export function totalsRecord(row: PastedRow, at: string): any {
  const [date, shift] = row.key.split("_");
  const line = (fuel: string, salesKsh: number, salesL: number) => [
    {
      id: `total-${fuel}`,
      name: "From the monthly table",
      openingKsh: 0,
      closingKsh: 0,
      openingL: 0,
      closingL: 0,
      salesKsh,
      salesL,
    },
  ];
  const petrol = line("petrol", row.petrolKsh, row.petrolL);
  const diesel = line("diesel", row.dieselKsh, row.dieselL);
  const other = row.otherKsh ? { other: line("other", row.otherKsh, 0) } : {};
  return {
    date,
    shift,
    pmsPumps: petrol,
    agoPumps: diesel,
    fuelPumpsByType: { petrol, diesel, ...other },
    expenses: [],
    tillPayment: 0,
    totalsOnly: true,
    savedAt: at,
  };
}

/* ------------------------------------------------------------------ */
/* The saved record                                                    */
/* ------------------------------------------------------------------ */

export interface AuditEntry {
  at: string;
  by: string;
  reason: string;
  changes: string[];
}

export interface ShiftCloseInfo {
  finalisedAt: string;
  finalisedBy: string;
  totalSales: Num;
  cash: Num;
  tills: number[];
  expenses: DraftExpense[];
  dips: ShiftDraft["dips"];
  nozzles: NozzleLine[];
  audit: AuditEntry[];
  photos?: string[];
  /** Opened for a correction that is not finished yet. */
  reopened?: { at: string; by: string; reason: string };
}

export const isFinalised = (entry: any): boolean =>
  Boolean(entry?.shiftClose?.finalisedAt) && !entry.shiftClose.reopened;

/** What changed between the closed shift and its correction, in plain words. */
export function shiftChanges(before: any, draft: ShiftDraft): string[] {
  const old = before?.shiftClose as ShiftCloseInfo | undefined;
  if (!old) return [];
  const out: string[] = [];
  const say = (v: Num | undefined) => (has(v) ? fmt(v) : "not written");
  const compare = (label: string, a: Num | undefined, b: Num | undefined) => {
    if ((a ?? null) !== (b ?? null))
      out.push(`${label}: ${say(a)} → ${say(b)}`);
  };
  compare("Total sales", old.totalSales, draft.totalSales);
  const sum = (t: number[]) => r2((t || []).reduce((s, x) => s + x, 0));
  compare("Till", sum(old.tills), sum(draft.tills));
  compare("Cash", old.cash, draft.cash);
  for (const fuel of new Set([
    ...Object.keys(old.dips || {}),
    ...Object.keys(draft.dips),
  ])) {
    const a = old.dips?.[fuel];
    const b = draft.dips[fuel];
    compare(`${title(fuel)} dipstick`, a?.closing, b?.closing);
    compare(`${title(fuel)} delivered`, a?.delivered ?? 0, b?.delivered ?? 0);
  }
  const names: Record<(typeof FIELDS)[number], string> = {
    topKsh: "Top",
    topL: "Top litres",
    bottomKsh: "Bottom",
    bottomL: "Bottom litres",
    writtenKsh: "written Ksh",
    writtenL: "written litres",
  };
  for (const n of draft.nozzles) {
    const o = old.nozzles?.find((x) => x.id === n.id);
    for (const f of FIELDS) compare(`No.${n.no} ${names[f]}`, o?.[f], n[f]);
    compare(`No.${n.no} test litres`, o?.testL ?? 0, n.testL);
    if (Boolean(o?.countMovement) !== Boolean(n.countMovement))
      out.push(
        `No.${n.no} movement ${n.countMovement ? "counted" : "not counted"}`,
      );
  }
  const line = (e: DraftExpense) => `${e.name} ${say(e.amount)}`;
  const was = (old.expenses || []).map(line);
  const now = draft.expenses.map(line);
  for (const e of was) if (!now.includes(e)) out.push(`Expense removed: ${e}`);
  for (const e of now) if (!was.includes(e)) out.push(`Expense added: ${e}`);
  return out;
}

/**
 * The shift as the rest of the app stores it. Dashboard, reports, Day Book and
 * the manual form all read the same record, so it keeps their field names.
 */
export function shiftRecord(
  draft: ShiftDraft,
  result: ShiftResult,
  opts: {
    existing?: any;
    prices?: Record<string, number>;
    by: string;
    at: string;
    reason?: string;
    thumbnails?: unknown[];
    photos?: string[];
  },
): any {
  // Real readings replace totals that were pasted from a monthly table.
  const { totalsOnly: _totals, ...existing } = opts.existing || {};
  const pumps: Record<string, any[]> = {};
  for (const n of result.nozzles) {
    if (n.status === "no_reading") continue;
    (pumps[n.fuel] ??= []).push({
      id: n.id,
      name: n.name || `No.${n.no}`,
      nozzleNo: n.no,
      openingKsh: n.bottomKsh,
      closingKsh: n.topKsh,
      openingL: n.bottomL,
      closingL: n.topL,
      salesKsh: n.ksh,
      salesL: n.litres,
    });
  }
  const tanks: Record<string, { opening: number; closing: number }> = {};
  for (const d of result.dips) {
    const opening = d.previous ?? d.closing ?? 0;
    tanks[d.fuel] = { opening, closing: d.closing ?? opening };
  }
  const old = existing.shiftClose as ShiftCloseInfo | undefined;
  const changes = shiftChanges(existing, draft);
  const info: ShiftCloseInfo = {
    finalisedAt: opts.at,
    finalisedBy: opts.by,
    totalSales: draft.totalSales,
    cash: draft.cash,
    tills: draft.tills,
    expenses: draft.expenses,
    dips: draft.dips,
    nozzles: draft.nozzles,
    audit: [
      ...(old?.audit || []),
      ...(old
        ? [
            {
              at: opts.at,
              by: opts.by,
              reason: old.reopened?.reason || opts.reason || "Correction",
              changes,
            },
          ]
        : []),
    ],
    photos: opts.photos?.length ? opts.photos : old?.photos,
  };
  return {
    ...existing,
    date: draft.date,
    shift: draft.shift,
    pmsPumps: pumps.petrol || [],
    agoPumps: pumps.diesel || [],
    fuelPumpsByType: pumps,
    fuelPricesByType: {
      ...(existing.fuelPricesByType || {}),
      ...(opts.prices || {}),
    },
    fuelTankValuesByType: tanks,
    pmsPrice: opts.prices?.petrol ?? existing.pmsPrice,
    agoPrice: opts.prices?.diesel ?? existing.agoPrice,
    pmsTankOpening: tanks.petrol?.opening ?? 0,
    pmsTankClosing: tanks.petrol?.closing ?? 0,
    agoTankOpening: tanks.diesel?.opening ?? 0,
    agoTankClosing: tanks.diesel?.closing ?? 0,
    expenses: draft.expenses.map((e) => ({
      desc:
        has(e.quantity) && has(e.unitPrice)
          ? `${e.name} (${e.quantity} x ${fmt(e.unitPrice)})`
          : e.name,
      amount: e.amount || 0,
    })),
    tillPayment: result.till,
    tillBreakdown: draft.tills,
    photoThumbnails: opts.thumbnails?.length
      ? opts.thumbnails
      : existing.photoThumbnails,
    savedAt: opts.at,
    shiftClose: info,
  };
}

/** Open a saved shift again, whether it was closed here or typed in the form. */
export function draftFromRecord(
  entry: any,
  history: Record<string, any> | undefined,
): ShiftDraft {
  const key = `${entry.date}_${entry.shift}`;
  const nozzles = stationNozzles(history, key);
  const info = entry.shiftClose as ShiftCloseInfo | undefined;
  if (info?.nozzles) {
    return withPreviousTops(
      {
        date: entry.date,
        shift: entry.shift,
        nozzles: info.nozzles,
        unplaced: [],
        totalSales: info.totalSales,
        tills: info.tills || [],
        cash: info.cash,
        expenses: info.expenses || [],
        dips: info.dips,
      },
      history,
    );
  }
  const rows = shiftPumpsByFuel(entry);
  const known = new Map(nozzles.map((n) => [n.id, blank(n)]));
  let next = nozzles.reduce((m, n) => Math.max(m, n.no), 0);
  for (const [fuel, pumps] of Object.entries(rows))
    for (const p of pumps as any[]) {
      const id = String(p.id || "");
      if (!id) continue;
      const line =
        known.get(id) ??
        blank({
          id,
          no: num(p.nozzleNo) ?? nozzleNumber(p.name) ?? ++next,
          fuel,
          name: p.name,
          lastKsh: null,
          lastL: null,
          lastKey: null,
        });
      if (wasRead(p)) {
        const moved =
          num(p.closingKsh) !== num(p.openingKsh) ||
          num(p.closingL) !== num(p.openingL);
        known.set(id, {
          ...line,
          topKsh: num(p.closingKsh),
          topL: num(p.closingL),
          bottomKsh: moved || line.lastKsh === null ? num(p.openingKsh) : null,
          bottomL: moved || line.lastL === null ? num(p.openingL) : null,
        });
      } else known.set(id, line);
    }
  const dips: ShiftDraft["dips"] = {
    petrol: { closing: null, delivered: 0 },
    diesel: { closing: null, delivered: 0 },
  };
  for (const [fuel, litres] of Object.entries(closingDips(entry)))
    dips[fuel] = { closing: litres, delivered: 0 };
  return {
    date: entry.date,
    shift: entry.shift,
    nozzles: [...known.values()].sort((a, b) => a.no - b.no),
    unplaced: [],
    totalSales: num(entry.writtenTotal),
    tills: entry.tillBreakdown?.length
      ? entry.tillBreakdown
      : entry.tillPayment
        ? [Number(entry.tillPayment)]
        : [],
    cash: num(entry.cashCounted),
    expenses: (entry.expenses || []).map((e: any) => ({
      name: e.desc || e.name || "Expense",
      amount: num(e.amount),
    })),
    dips,
  };
}
