/**
 * Many WhatsApp reports in one go: Combined, Sales, Pump Reading and Nozzle
 * Reading Formats and Monthly Fuel Sales Reports, in any order and any mix.
 *
 * The text is cut into reports, the reports of one shift are put together, and
 * every shift is worked out from the oldest to the newest, so each one starts
 * from the Tops before it. Nothing here saves: the result says what is new,
 * what is already there and what differs, and the operator chooses.
 */
import {
  shiftFuelTotals,
  shiftPumpSales,
  shiftPumpsByFuel,
} from "./shift-totals";
import {
  FORMAT_LABELS,
  nozzleTitle,
  type FormatName,
} from "@/react-app/lib/shift-formats";
import {
  addNozzle,
  closeShift,
  closingDips,
  draftFromRecord,
  emptyDraft,
  fmt,
  nozzleNumber,
  placeBlocks,
  r2,
  readFuel,
  setBlock,
  shiftOrder,
  shiftRecord,
  stationNozzles,
  title,
  totalsRecord,
  type DraftExpense,
  type PastedRow,
  type ReadBlock,
  type ShiftDraft,
} from "@/react-app/lib/shift-close";
import {
  applyMessage,
  monthOf,
  nozzlesToStart,
  parseExpense,
  parseMonthTable,
  parseShiftName,
  writtenSales,
} from "@/react-app/lib/shift-message";

type History = Record<string, any>;

export interface BatchReport {
  format: Exclude<FormatName, "month"> | "typed";
  key: string;
  text: string;
  source: string;
}
export interface BatchMonth {
  /** "2026-12", or null when the text does not say which month it is. */
  month: string | null;
  text: string;
  source: string;
}
export interface SplitResult {
  reports: BatchReport[];
  months: BatchMonth[];
  /** Parts that look like a report but say no date. */
  problems: string[];
}

/* ------------------------------------------------------------------ */
/* Cutting the text                                                    */
/* ------------------------------------------------------------------ */

// "[30/12/2026, 21:14:03] Name: " and "30/12/2026, 21:14 - Name: "
const STAMP =
  /^[\u200e\u200f\u202a]*(?:\[(?=[^\]]*\d:\d\d)[^\]]{8,40}\]\s*(?:[^:\n]{1,60}:\s?)?|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s+\d{1,2}[:.]\d{2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?\s+-\s+(?:[^:\n]{1,60}:\s)?)/i;
const CHAT =
  /^\s*(?:<?media omitted>?|<?this message was edited>?|this message was deleted|image omitted)\.?\s*$/i;
const MONTH_HEAD =
  /monthly fuel sales report|reconciliation ledger|period covered/i;
const DATE =
  /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+\d{4}\b/gi;
const FORMAT_WORDS: Array<[BatchReport["format"], RegExp]> = [
  ["combined", /combined\s+format/i],
  ["sales", /sales\s+format/i],
  ["pump", /pump\s+readings?\s+format/i],
  ["nozzle", /nozzle\s+readings?\s+format/i],
];

const clean = (line: string) => line.replace(/[*_`"“”]/g, " ").trim();

/** A line that says only which shift, and perhaps which format, follows. */
function headerOf(
  line: string,
): { key: string; format: BatchReport["format"] | null } | null {
  const text = clean(line);
  if (text.length > 120) return null;
  const dates = text.match(DATE);
  const shifts = text.match(/\b(day|night)\b/gi);
  if (dates?.length !== 1 || shifts?.length !== 1) return null;
  const rest = FORMAT_WORDS.reduce((t, [, re]) => t.replace(re, " "), text)
    .replace(DATE, " ")
    .replace(
      /\b(day|night|final|shift|date|report|for|of|the|re)\b|\b(re)?generate\b/gi,
      " ",
    );
  if (/[a-z0-9]/i.test(rest)) return null;
  const name = parseShiftName(`${dates[0]} ${shifts[0]}`);
  if (!name) return null;
  return {
    key: `${name.date}_${name.shift}`,
    format: FORMAT_WORDS.find(([, re]) => re.test(text))?.[0] ?? null,
  };
}

const monthRow = (line: string) => {
  const m =
    /^\s*\d{1,2}(?:\/\d{1,2}\/\d{4})?\s*\(?\s*(?:day|night)\b\)?(.*)$/i.exec(
      line.replace(/[*_|]/g, " "),
    );
  return !!m && (m[1].match(/\d[\d,]*(?:\.\d+)?/g) || []).length >= 3;
};

const PAIR = /^\D{0,12}([\d,]+(?:\.\d+)?)\s*[-–—]\s*([\d,]+(?:\.\d+)?)\s*$/;

/** The format a text is in, by what stands in it. */
function formatOf(text: string): BatchReport["format"] {
  const t = text.replace(/[*_`]/g, " ");
  if (/cash check|ksh sales\s*-/i.test(t)) return "combined";
  if (
    /\btop\b/i.test(t) &&
    /^\W*(?:no\.?|nozzle|pump)?\s*\d{1,2}\b.*(petrol|diesel|kerosene|pms|ago)/im.test(
      t,
    )
  )
    return "nozzle";
  if (/=>\s*[\d,.]+\s*ksh/i.test(t) || (/^\W*pump\b/im.test(t) && /=>/.test(t)))
    return "pump";
  if (/total sales?/i.test(t)) return "sales";
  return "typed";
}

const looksLikeReport = (text: string) =>
  formatOf(text) !== "typed" ||
  text.split("\n").filter((l) => PAIR.test(clean(l))).length >= 2;

/** Cut one pasted text, or one file, into its reports. */
export function splitBatch(text: string, source = "Pasted text"): SplitResult {
  const out: SplitResult = { reports: [], months: [], problems: [] };
  let lines: string[] = [];
  let head: ReturnType<typeof headerOf> = null;
  let kind: "report" | "month" = "report";

  const close = () => {
    const body = lines.join("\n");
    lines = [];
    const was = head;
    const as = kind;
    head = null;
    kind = "report";
    if (as === "month") {
      // Its month, or the month of the shift whose report it closes.
      const dated = body.split("\n").some((l) => /^\W*\d+\/\d+\/\d{4}/.test(l));
      if (body.split("\n").some(monthRow))
        out.months.push({
          month:
            monthOf(body) ?? was?.key.slice(0, 7) ?? (dated ? "0000-00" : null),
          text: body,
          source,
        });
      return;
    }
    if (!/\d/.test(body)) return;
    if (!was) {
      if (looksLikeReport(body)) {
        const first = body.split("\n").map(clean).find(Boolean) || "";
        out.problems.push(
          `A report in ${source} has no date with Day or Night, so it was left out. It starts with "${first.slice(0, 60)}".`,
        );
      }
      return;
    }
    const found = formatOf(body);
    out.reports.push({
      key: was.key,
      format: found === "typed" ? (was.format ?? found) : found,
      text: body,
      source,
    });
  };

  const all = text
    .replace(/\r/g, "")
    .replace(/\u00a0|\u202f/g, " ")
    .split("\n");
  for (let i = 0; i < all.length; i++) {
    const line = all[i].replace(STAMP, "");
    const message = line !== all[i];
    if (CHAT.test(clean(line))) continue;
    let next = headerOf(line);
    // The date and "Day" on two lines.
    if (!next && !/\b(day|night)\b/i.test(line) && clean(line).match(DATE)) {
      const both = `${line} ${all[i + 1] ?? ""}`;
      next = headerOf(both);
      if (next) i += 1;
    }
    if (next) {
      close();
      head = next;
      continue;
    }
    if (MONTH_HEAD.test(line) || (kind === "report" && monthRow(line))) {
      if (kind !== "month" || (lines.some(monthRow) && !monthRow(line))) {
        // A table under a Combined Format is in that report's month.
        const from = head;
        close();
        head = from;
        kind = "month";
      }
    } else if (message) {
      // A new message ends the report before it.
      close();
    }
    lines.push(line);
  }
  close();
  return out;
}

/* ------------------------------------------------------------------ */
/* Reading one report                                                  */
/* ------------------------------------------------------------------ */

/** The blocks of a Pump Reading Format: a name, a Top pair, a Bottom pair. */
export function pumpBlocks(text: string): Array<ReadBlock & { label: string }> {
  const out: Array<ReadBlock & { label: string }> = [];
  let now: (ReadBlock & { label: string }) | null = null;
  const n = (s: string) => Number(s.replace(/,/g, ""));
  for (const raw of text.split("\n")) {
    const line = clean(raw).replace(/^[-•]\s*/, "");
    if (!line) continue;
    if (/^=+>/.test(line)) {
      const [ksh, litres] = (line.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n);
      if (now) {
        now.writtenKsh = ksh ?? null;
        now.writtenL = litres ?? null;
      }
      now = null;
      continue;
    }
    const pair = PAIR.exec(line);
    if (pair && now) {
      if (now.topKsh === null)
        [now.topKsh, now.topL] = [n(pair[1]), n(pair[2])];
      else if (now.bottomKsh === null)
        [now.bottomKsh, now.bottomL] = [n(pair[1]), n(pair[2])];
      continue;
    }
    if (/^pump\b/i.test(line) || readFuel(line)) {
      if (/total/i.test(line)) {
        now = null;
        continue;
      }
      now = {
        label: line.replace(/[:\s]+$/, ""),
        number: line,
        fuel: readFuel(line.replace(/^pump\s+\S+/i, "")) ?? readFuel(line),
        topKsh: null,
        topL: null,
        bottomKsh: null,
        bottomL: null,
        writtenKsh: null,
        writtenL: null,
      };
      out.push(now);
    }
  }
  return out.filter((b) => b.topKsh !== null);
}

function applyPumps(input: ShiftDraft, text: string, notes: string[]) {
  let draft = { ...input, nozzles: input.nozzles.map((n) => ({ ...n })) };
  const taken = new Set<string>();
  for (const b of pumpBlocks(text)) {
    const free = draft.nozzles.filter((n) => !taken.has(n.id));
    const { lines } = placeBlocks(free, [b]);
    const same = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    // The meters decide first, then the name, then the number.
    let line =
      lines.find((n) => n.topKsh !== null) ??
      free.find((n) => same(nozzleTitle(n)) === same(b.label)) ??
      free.find(
        (n) => n.no === nozzleNumber(b.label) && (!b.fuel || n.fuel === b.fuel),
      );
    if (!line) {
      if (!b.fuel) {
        draft.unplaced = [...draft.unplaced, b];
        continue;
      }
      let no = nozzleNumber(b.label) ?? 1;
      while (draft.nozzles.some((n) => n.no === no)) no += 1;
      const plain = /^pump\s+\d+\s+\w+$/i.test(b.label);
      const nozzle = {
        id: `N${no}-${b.fuel}`,
        no,
        fuel: b.fuel,
        name: plain ? `No.${no}` : b.label,
        lastKsh: null,
        lastL: null,
        lastKey: null,
      };
      if (input.nozzles.length)
        notes.push(`${b.label} is not at the station yet, so it is added.`);
      draft = addNozzle(draft, nozzle);
      line = draft.nozzles.find((n) => n.id === nozzle.id)!;
    }
    const placed = line.topKsh !== null ? line : setBlock(line, b);
    if (b.writtenKsh !== null && b.writtenL !== null)
      writtenSales(placed, b.writtenKsh, b.writtenL);
    taken.add(placed.id);
    draft.nozzles = draft.nozzles.map((n) => (n.id === placed.id ? placed : n));
  }
  return draft;
}

/** The expense lines of a report. The same name twice is two payments. */
function expensesOf(text: string): DraftExpense[] | null {
  const lines = text.split("\n").map((l) => clean(l).replace(/^[-•]\s*/, ""));
  const start = lines.findIndex((l) => /^expenses?\s*:?$/i.test(l));
  if (start < 0) return null;
  const out: DraftExpense[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^(total expenses?|cash|till|total sales?|={3,}|-{3,})/i.test(line))
      break;
    const e = parseExpense(line);
    if (e) out.push(e);
  }
  return out;
}

const RANK: BatchReport["format"][] = [
  "typed",
  "sales",
  "pump",
  "nozzle",
  "combined",
];
const label = (f: BatchReport["format"]) =>
  f === "typed" ? "the typed notes" : FORMAT_LABELS[f];

const sum = (t: number[]) => r2(t.reduce((s, x) => s + x, 0));

/** The figures two formats of one shift can disagree about. */
function stated(d: ShiftDraft): Map<string, number> {
  const out = new Map<string, number>();
  const put = (k: string, v: number | null | undefined) =>
    v !== null && v !== undefined && out.set(k, v);
  put("Total sales", d.totalSales);
  if (d.tills.length) put("Till", sum(d.tills));
  put("Cash", d.cash);
  for (const [fuel, dip] of Object.entries(d.dips))
    put(`${title(fuel)} dipstick`, dip.closing);
  for (const n of d.nozzles) {
    put(`No.${n.no} Top`, n.topKsh);
    put(`No.${n.no} Top litres`, n.topL);
    put(`No.${n.no} Bottom`, n.bottomKsh);
    put(`No.${n.no} Bottom litres`, n.bottomL);
  }
  return out;
}

interface Read {
  draft: ShiftDraft;
  hasReadings: boolean;
  hasMoney: boolean;
  /** The Grand Total the reports give, to check the readings with. */
  grand: number | null;
  notes: string[];
}

/** All reports of one shift on top of `start`. */
function readShift(
  reports: BatchReport[],
  start: ShiftDraft,
  history: History,
): Read {
  const key = `${start.date}_${start.shift}`;
  const notes: string[] = [];
  const kept: BatchReport[] = [];
  const bare = (s: string) => s.replace(/[\s*_`]/g, "");
  for (const r of reports) {
    const i = kept.findIndex((k) => k.format === r.format);
    if (r.format === "typed" || i < 0) {
      if (!kept.some((k) => bare(k.text) === bare(r.text))) kept.push(r);
    } else if (bare(kept[i].text) !== bare(r.text)) {
      kept[i] = r;
      notes.push(
        `There are two different versions of its ${label(r.format)}. The last one is used.`,
      );
    }
  }
  kept.sort((a, b) => RANK.indexOf(a.format) - RANK.indexOf(b.format));

  const apply = (draft: ShiftDraft, r: BatchReport, say: string[]) => {
    if (r.format === "pump") return applyPumps(draft, r.text, say);
    const named = `${key.replace("_", " ")}\n${r.text}`;
    let next = draft;
    for (const n of nozzlesToStart(named, key)) {
      if (next.nozzles.some((x) => x.no === n.no && x.fuel === n.fuel))
        continue;
      if (start.nozzles.length)
        say.push(
          `No.${n.no} ${title(n.fuel)} is not at the station yet, so it is added.`,
        );
      next = addNozzle(next, n);
    }
    // A cash that was only worked out is worked out again.
    const typed = applyMessage(
      next,
      r.text
        .split("\n")
        .filter((l) => !/calculated, not written/i.test(l))
        .join("\n"),
    );
    const expenses = expensesOf(r.text);
    for (const l of typed.ignored)
      if (!/^none$/i.test(l) && /\d/.test(l)) say.push(`Not understood: ${l}`);
    return expenses ? { ...typed.draft, expenses } : typed.draft;
  };

  // What the reports contain decides which saved figures they replace.
  const empty = emptyDraft(
    start.date,
    start.shift,
    stationNozzles(history, key),
  );
  const alone = kept.map((r) => apply(empty, r, []));
  const hasReadings = alone.some((d) =>
    d.nozzles.some((n) => n.topKsh !== null || n.topL !== null),
  );
  const hasMoney = alone.some(
    (d) =>
      d.totalSales !== null ||
      d.tills.length > 0 ||
      d.cash !== null ||
      d.expenses.length > 0,
  );
  let draft = start;
  if (hasReadings)
    draft = {
      ...draft,
      unplaced: [],
      nozzles: draft.nozzles.map((n) => ({
        ...n,
        topKsh: null,
        topL: null,
        bottomKsh: null,
        bottomL: null,
        writtenKsh: null,
        writtenL: null,
        testL: 0,
        uncertain: [],
        completed: undefined,
        countMovement: undefined,
      })),
    };
  if (hasMoney)
    draft = { ...draft, totalSales: null, tills: [], cash: null, expenses: [] };

  kept.forEach((r, i) => {
    // Figures an earlier format of this batch gave and this one changes.
    const mine = stated(alone[i]);
    for (const [j, other] of alone.slice(0, i).entries())
      for (const [name, v] of stated(other)) {
        const now = mine.get(name);
        if (now !== undefined && Math.abs(now - v) > 0.01)
          notes.push(
            `${name} is ${fmt(v)} in ${label(kept[j].format)} and ${fmt(now)} in ${label(r.format)}. ${fmt(now)} is used.`,
          );
      }
    draft = apply(draft, r, notes);
  });

  let grand: number | null = null;
  for (const r of kept) {
    const m = /grand(?:\s+total)?[\s*_-]*([\d,]+(?:\.\d+)?)\s*ksh/i.exec(
      r.text,
    );
    if (m) grand = Number(m[1].replace(/,/g, ""));
  }
  return { draft, hasReadings, hasMoney, grand, notes: [...new Set(notes)] };
}

/* ------------------------------------------------------------------ */
/* Saved records                                                       */
/* ------------------------------------------------------------------ */

/** The figures of a saved shift an owner would compare. */
export function figuresOf(entry: any, totalsOnly = false): Map<string, number> {
  const out = new Map<string, number>();
  const totals = shiftFuelTotals({ ...entry, posSales: undefined });
  let all = 0;
  for (const [fuel, t] of Object.entries(totals)) {
    all += t.amount;
    if (!t.amount && !t.litres) continue;
    out.set(`${title(fuel)} Ksh`, r2(t.amount));
    if (t.litres) out.set(`${title(fuel)} litres`, r2(t.litres));
  }
  out.set("Total sales", r2(all));
  if (totalsOnly) return out;
  const close = entry?.shiftClose;
  if (entry?.tillPayment || close?.tills?.length)
    out.set("Till", r2(Number(entry.tillPayment) || 0));
  const expenses = sum(
    (entry?.expenses || []).map((e: any) => Number(e.amount) || 0),
  );
  if (expenses) out.set("Expenses", expenses);
  // Cash nobody wrote is what the sales leave, as the Sales Format prints it.
  const cash = close
    ? (close.cash ??
      r2(
        (close.totalSales ?? all) - (Number(entry.tillPayment) || 0) - expenses,
      ))
    : entry?.cashCounted;
  if (typeof cash === "number") out.set("Cash", r2(cash));
  for (const [fuel, litres] of Object.entries(closingDips(entry)))
    out.set(`${title(fuel)} dipstick`, litres);
  for (const [fuel, pumps] of Object.entries(shiftPumpsByFuel(entry)))
    for (const p of pumps as any[]) {
      if (!(Number(p.closingKsh) > 0)) continue;
      const no = p.nozzleNo ?? nozzleNumber(p.name);
      const name = no ? `No.${no} ${title(fuel)}` : p.name;
      out.set(`${name} Top`, r2(Number(p.closingKsh)));
      out.set(`${name} Top litres`, r2(Number(p.closingL) || 0));
    }
  return out;
}

export interface Difference {
  label: string;
  saved: number | null;
  next: number | null;
}

export function differences(
  saved: any,
  next: any,
  totalsOnly = false,
): Difference[] {
  const a = figuresOf(saved, totalsOnly);
  const b = figuresOf(next, totalsOnly);
  return [...new Set([...a.keys(), ...b.keys()])]
    .map((k) => ({
      label: k,
      saved: a.get(k) ?? null,
      next: b.get(k) ?? null,
    }))
    .filter((d) => Math.abs((d.saved ?? 0) - (d.next ?? 0)) > 0.011);
}

/**
 * Something is saved for this shift. A till sale alone is not a logged shift:
 * it only opens the record.
 */
export function isLogged(entry: any): boolean {
  if (!entry) return false;
  if (entry.shiftClose || entry.totalsOnly) return true;
  return (
    Object.values(shiftPumpSales(entry)).some((t) => t.amount || t.litres) ||
    (entry.expenses || []).length > 0
  );
}

/** Till, expenses, cash and dipsticks kept with a shift without readings. */
export function withSavedMoney(draft: ShiftDraft, entry: any): ShiftDraft {
  if (!entry?.totalsOnly || !entry.fromSalesFormat) return draft;
  const dips = { ...draft.dips };
  for (const [fuel, closing] of Object.entries(closingDips(entry)))
    dips[fuel] = { delivered: 0, ...dips[fuel], closing };
  return {
    ...draft,
    totalSales: entry.writtenTotal ?? null,
    tills: entry.tillBreakdown || [],
    cash: entry.cashCounted ?? null,
    expenses: entry.expenseLines || [],
    dips,
  };
}

/** A Sales Format has the money of a shift, but no readings. */
function salesRecord(
  draft: ShiftDraft,
  row: PastedRow | undefined,
  saved: any,
  at: string,
): any {
  const total = draft.totalSales ?? 0;
  const key = `${draft.date}_${draft.shift}`;
  const fuels =
    !row && saved?.totalsOnly && !saved.fuelPumpsByType?.other
      ? saved
      : totalsRecord(
          row ?? {
            key,
            petrolKsh: 0,
            dieselKsh: 0,
            petrolL: 0,
            dieselL: 0,
            otherKsh: total,
          },
          at,
        );
  const tanks: Record<string, { opening: number; closing: number }> = {};
  for (const [fuel, d] of Object.entries(draft.dips))
    if (d.closing !== null)
      tanks[fuel] = { opening: d.opening ?? d.closing, closing: d.closing };
  return {
    ...fuels,
    posSales: saved?.posSales,
    totalsOnly: true,
    fromSalesFormat: true,
    savedAt: at,
    writtenTotal: draft.totalSales,
    tillPayment: sum(draft.tills),
    tillBreakdown: draft.tills,
    cashCounted: draft.cash,
    expenseLines: draft.expenses,
    expenses: draft.expenses.map((e) => ({
      desc: e.name,
      amount: e.amount || 0,
    })),
    fuelTankValuesByType: tanks,
  };
}

/** What each fuel sold at in this shift, from its own nozzles. */
function pricesIn(draft: ShiftDraft, history: History): Record<string, number> {
  const seen: Record<string, number[]> = {};
  for (const n of closeShift(draft, { history }).nozzles)
    if (n.price && n.litres >= 2) (seen[n.fuel] ??= []).push(n.price);
  return Object.fromEntries(
    Object.entries(seen).map(([fuel, p]) => [
      fuel,
      p.sort((a, b) => a - b)[Math.floor(p.length / 2)],
    ]),
  );
}

/* ------------------------------------------------------------------ */
/* The whole batch                                                     */
/* ------------------------------------------------------------------ */

export type BatchChoice = "new" | "saved";
export interface BatchItem {
  key: string;
  /** "Combined Format", "Monthly Fuel Sales Report", ... */
  from: string[];
  status: "new" | "same" | "different" | "blocked";
  kind: "readings" | "totals" | "sales";
  choice: BatchChoice;
  /** What would be saved. */
  record: any;
  total: number;
  litres: number;
  differences: Difference[];
  /** Why it cannot be saved. */
  errors: string[];
  /** What the operator should look at. */
  warnings: string[];
}
export interface BatchPlan {
  items: BatchItem[];
  problems: string[];
  /** A month table is there that does not say its month. */
  needsMonth: boolean;
}

export function planBatch(
  parts: SplitResult,
  opts: {
    history: History | undefined;
    /** For a table that does not say its month. */
    month?: string;
    choices?: Record<string, BatchChoice>;
    by: string;
    at: string;
  },
): BatchPlan {
  const problems = [...parts.problems];
  const rows = new Map<string, PastedRow>();
  let needsMonth = false;
  for (const m of parts.months) {
    if (!m.month && !opts.month) {
      needsMonth = true;
      continue;
    }
    const table = parseMonthTable(m.text, m.month ?? opts.month!);
    problems.push(...table.problems);
    for (const r of table.rows) {
      const old = rows.get(r.key);
      const size = (x: PastedRow) =>
        r2(x.petrolKsh + x.dieselKsh + (x.otherKsh || 0));
      if (old && Math.abs(size(old) - size(r)) > 1)
        problems.push(
          `${r.key.replace("_", " ")}: two monthly tables say ${fmt(size(old))} and ${fmt(size(r))}. The last one is used.`,
        );
      rows.set(r.key, r);
    }
  }
  const groups = new Map<string, BatchReport[]>();
  for (const r of parts.reports)
    groups.set(r.key, [...(groups.get(r.key) || []), r]);

  const keys = [...new Set([...groups.keys(), ...rows.keys()])].sort((a, b) =>
    shiftOrder(a) < shiftOrder(b) ? -1 : 1,
  );
  let history: History = { ...(opts.history || {}) };
  const items: BatchItem[] = [];
  for (const key of keys) {
    const saved = history[key];
    const logged = isLogged(saved);
    const reports = groups.get(key) || [];
    const row = rows.get(key);
    const errors: string[] = [];
    const warnings: string[] = [];
    let kind: BatchItem["kind"] = "totals";
    let record: any;
    const [date, shift] = key.split("_") as [string, "Day" | "Night"];

    if (reports.length) {
      const nozzles = stationNozzles(history, key);
      const start =
        logged && !saved.totalsOnly
          ? draftFromRecord(saved, history)
          : withSavedMoney(emptyDraft(date, shift, nozzles), saved);
      const read = readShift(reports, start, history);
      warnings.push(...read.notes);
      const savedReadings = logged && !saved.totalsOnly;
      if (read.hasReadings || (savedReadings && read.hasMoney)) {
        kind = "readings";
        const prices = pricesIn(read.draft, history);
        const result = closeShift(read.draft, { history, prices });
        for (const f of result.flags)
          if (f.level === "error") errors.push(f.text);
          else if (f.level !== "info")
            // Nothing to ask later: what is not counted in the report stays so.
            warnings.push(
              f.text.replace(
                / Count it as sales\?$/,
                " It is not counted as sales.",
              ),
            );
        if (
          read.hasReadings &&
          read.grand !== null &&
          Math.abs(read.grand - result.ksh) > 1
        )
          warnings.push(
            `The report's Grand Total is ${fmt(read.grand)}, its readings give ${fmt(result.ksh)}.`,
          );
        if (row) {
          const t = r2(row.petrolKsh + row.dieselKsh + (row.otherKsh || 0));
          if (Math.abs(t - result.ksh) > 1)
            warnings.push(
              `The monthly table says ${fmt(t)} for this shift, its readings give ${fmt(result.ksh)}. The readings are used.`,
            );
        }
        record = shiftRecord(read.draft, result, {
          existing: saved,
          prices,
          by: opts.by,
          at: opts.at,
          reason: "Batch entry",
        });
      } else if (read.hasMoney) {
        kind = "sales";
        const total = read.draft.totalSales;
        if (total === null && !row)
          errors.push("It has no Total sales and no readings.");
        record = salesRecord(read.draft, row, saved, opts.at);
        const have = sum(
          Object.values(shiftPumpSales(record)).map((t) => t.amount),
        );
        if (total !== null && Math.abs(have - total) > 1)
          warnings.push(
            `Total sales is ${fmt(total)}, petrol and diesel make ${fmt(have)}.`,
          );
        const e = sum(read.draft.expenses.map((x) => x.amount || 0));
        if (total !== null && read.draft.cash !== null) {
          const off = r2(sum(read.draft.tills) + e + read.draft.cash - total);
          if (Math.abs(off) > 50)
            warnings.push(
              `Cash is ${off < 0 ? "short" : "over"} by ${fmt(Math.abs(off))}.`,
            );
        }
        if (!row && shiftPumpSales(record).other)
          warnings.push(
            "A Sales Format has no readings, so petrol and diesel are not separated. Add its Pump or Nozzle Reading Format to split them.",
          );
      } else {
        errors.push("No figures could be read in this report.");
      }
    } else if (row) {
      record = {
        ...(saved?.totalsOnly ? saved : {}),
        ...totalsRecord(row, opts.at),
        ...(saved?.fromSalesFormat
          ? {
              expenses: saved.expenses,
              tillPayment: saved.tillPayment,
            }
          : {}),
        posSales: saved?.posSales,
      };
    }
    if (record && !record.posSales) delete record.posSales;

    const diff =
      logged && record ? differences(saved, record, kind === "totals") : [];
    // A table is rounded; a shilling apart is the same shift.
    const real =
      kind === "totals"
        ? diff.filter((d) => Math.abs((d.saved ?? 0) - (d.next ?? 0)) > 1)
        : diff;
    const status: BatchItem["status"] = errors.length
      ? "blocked"
      : !logged
        ? "new"
        : real.length
          ? "different"
          : "same";
    if (status === "different" && kind === "totals" && !saved.totalsOnly)
      warnings.unshift(
        "Only totals are in the monthly table. Using it removes the saved readings, till, expenses and cash of this shift.",
      );
    const choice: BatchChoice =
      status === "blocked" || status === "same"
        ? "saved"
        : (opts.choices?.[key] ?? (status === "new" ? "new" : "saved"));
    if (choice === "new") history = { ...history, [key]: record };
    const t = Object.values(
      record ? shiftFuelTotals({ ...record, posSales: undefined }) : {},
    );
    items.push({
      key,
      from: [
        ...new Set([
          ...reports.map((r) =>
            r.format === "typed" ? "Typed notes" : FORMAT_LABELS[r.format],
          ),
          ...(row ? [FORMAT_LABELS.month] : []),
        ]),
      ],
      status,
      kind,
      choice,
      record,
      total: sum(t.map((x) => x.amount)),
      litres: sum(t.map((x) => x.litres)),
      differences: real,
      errors,
      warnings: [...new Set(warnings)],
    });
  }
  return { items, problems: [...new Set(problems)], needsMonth };
}
