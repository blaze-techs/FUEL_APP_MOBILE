/**
 * Advances that were paid out of the sales cash, and the payroll they are taken
 * back from.
 *
 * "Advance John 3,000" on a shift, or in Expenses, waits in the payroll of its
 * month until somebody approves it for John, or takes it off the list. Every payroll row remembers which advances are in
 * its figure (`advance_sales`), so the same one never counts twice, and a
 * corrected shift corrects the pay. What is in a closed payroll stays there:
 * only the difference comes to the open one.
 */
import { lettersApart, nameKey, sameName } from "@/react-app/lib/names";
import { payrollKey, payrollName } from "@/react-app/lib/team";

export const ADVANCES_KEY = "payroll_advances";

export interface AdvanceBook {
  /** Advances before this day were settled before this was kept. */
  since: string;
  /** Names as they are written on the shifts, and who that is. */
  people: Record<string, string>;
  /** What somebody decided about one advance. */
  choices: Record<string, { to: string; by: string; at: string }>;
}
export const NOT_AN_ADVANCE = "none";

export interface SaleAdvance {
  id: string;
  date: string;
  /** Where it is written. */
  where: string;
  text: string;
  /** What is left of the words without "advance": the name, mostly. */
  who: string;
  amount: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown) =>
  Number.isFinite(Number(v)) && v !== "" ? Number(v) : 0;
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter(Boolean) : []);

const ADVANCE = /\badv(?:an[cs]e?[ds]?)?\b\.?/gi;
/** Money paid early to a firm is no pay. */
const NOT_STAFF =
  /\b(supplier|deposit|rent|fuel|delivery|customer|booking|tax|permit|repay|repaid|returned|refund)/i;
export const isAdvance = (text: string) => {
  ADVANCE.lastIndex = 0;
  return ADVANCE.test(text) && !NOT_STAFF.test(text);
};

const FILLER =
  /^(salary|pay|wage|wages|staff|attendant|cashier|worker|employee|cash|paid|given|gave|taken|took|to|for|of|by|from|the|a|on|in|mr|mrs|ms|miss|madam|ksh|kes|sh|shs|month|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/i;
const nameWords = (text: string) =>
  text
    .replace(ADVANCE, " ")
    .replace(/[^\p{L}' ]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !FILLER.test(w));

/** The name in the words of an advance. */
export const advanceName = (text: string) => nameWords(text).join(" ");

const SHIFT = /^(\d{4}-\d{2}-\d{2})_(day|night)$/i;

/** Every advance that stands in the sales and in Expenses. */
export function findAdvances(src: {
  history?: Record<string, any>;
  expenses?: unknown;
}): SaleAdvance[] {
  const out: SaleAdvance[] = [];
  const add = (a: Omit<SaleAdvance, "id" | "who">, key: string) => {
    const words = nameWords(a.text).join(" ");
    const base = `${key}|${nameKey("staff", words)}`;
    let id = base;
    // Two advances to one person on one shift are two.
    for (let n = 2; out.some((o) => o.id === id); n += 1) id = `${base}|${n}`;
    out.push({ ...a, id, who: words });
  };
  for (const [key, entry] of Object.entries(src.history || {})) {
    const m = SHIFT.exec(key);
    if (!m) continue;
    for (const e of list(entry?.expenses)) {
      const text = String(e.desc || e.name || e.description || "");
      if (isAdvance(text) && num(e.amount) > 0)
        add(
          {
            date: m[1],
            where: /night/i.test(m[2]) ? "Night shift" : "Day shift",
            text,
            amount: r2(num(e.amount)),
          },
          key,
        );
    }
  }
  const onShifts = [...out];
  for (const e of list(src.expenses)) {
    const text = [e.description, e.vendor].filter(Boolean).join(" ");
    if (!isAdvance(text) || !(num(e.amount) > 0) || e.status === "rejected")
      continue;
    // Given in the Advances tab, which takes it back by itself.
    if (/^ln_/.test(String(e.reference || ""))) continue;
    const words = nameWords(text);
    // The same money as on a shift of that day.
    if (
      onShifts.some(
        (o) =>
          o.date === e.date &&
          Math.abs(o.amount - num(e.amount)) < 0.01 &&
          (!words.length ||
            !o.who ||
            words.some((w) =>
              o.who.toLowerCase().split(" ").includes(w.toLowerCase()),
            )),
      )
    )
      continue;
    add(
      {
        date: String(e.date || ""),
        where: "Expenses",
        text: String(e.description || text),
        amount: r2(num(e.amount)),
      },
      `exp:${e.id}`,
    );
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** Who is meant. `sure` only when every word of the name fits one person. */
export function whoIs(
  who: string,
  people: Array<{ key: string; name: string }>,
  known: Record<string, string> = {},
): { key: string; sure: boolean } | null {
  const words = who.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const exact = people.filter((p) => sameName("staff", p.name, who));
  if (exact.length === 1) return { key: exact[0].key, sure: true };
  const parts = (name: string) => name.toLowerCase().split(/[^\p{L}']+/u);
  // Two people called John: one answer does not hold for the next "John".
  const several =
    people.filter((p) => words.every((w) => parts(p.name).includes(w))).length >
    1;
  const learnt = known[nameKey("staff", who)];
  if (learnt && !several && people.some((p) => p.key === learnt))
    return { key: learnt, sure: true };
  const best = (fits: (w: string, n: string) => boolean) => {
    const scored = people
      .map((p) => ({
        key: p.key,
        hits: words.filter((w) => parts(p.name).some((n) => fits(w, n))).length,
      }))
      .filter((x) => x.hits)
      .sort((a, b) => b.hits - a.hits);
    return scored[0] && scored[0].hits !== scored[1]?.hits ? scored[0] : null;
  };
  const same = best((w, n) => w === n);
  if (same?.hits === words.length) return { key: same.key, sure: true };
  // Akiru and Nakiru are two people: a letter more is only a proposal.
  const near = best(
    (w, n) =>
      w === n || (w.length > 4 && n.length > 4 && lettersApart(n, w, 1) <= 1),
  );
  return near && { key: near.key, sure: false };
}

export type AdvanceState =
  /** Approved: in the pay of the open payroll. */
  | "on"
  /** In a payroll that is closed. */
  | "closed"
  /** Of the month that is open, and nobody has approved it yet. */
  | "wait"
  /** Of a month that was closed without it. */
  | "late"
  /** Of another month. It is not shown. */
  | "other"
  /** Taken off the list: it was written down already, or is no advance. */
  | "none";

/** Why an advance that waits needs a second look. */
export type AdvanceHint =
  /** An advance was typed for this person by hand: perhaps this one. */
  | "typed"
  /** The same sum was given in the Advances tab. */
  | "loan";

export interface PlacedAdvance extends SaleAdvance {
  state: AdvanceState;
  /** Whose it is, or probably is. */
  person?: string;
  name?: string;
  hint?: AdvanceHint;
  /** The name fits this one person. */
  sure?: boolean;
}

export interface ClosedRows {
  /** "2026-12" */
  id: string;
  rows: any[];
  reopened?: unknown;
}

const saleMap = (row: any): Record<string, number> =>
  row?.advance_sales && typeof row.advance_sales === "object"
    ? row.advance_sales
    : {};
const advanceOf = (row: any) => num(row?.advance_amount ?? row?.advance);

/** What of the advance column was not put there by the sales or by a loan. */
export const typedByHand = (row: any, fromLoans = 0) =>
  r2(
    advanceOf(row) -
      Object.values(saleMap(row)).reduce((s, v) => s + num(v), 0) -
      fromLoans,
  );

const DAY = 864e5;

export function placeAdvances(src: {
  advances: SaleAdvance[];
  rows: any[];
  book: AdvanceBook;
  closed?: ClosedRows[];
  loans?: any[];
  expenses?: unknown;
  /** "2027-01": the payroll that is open. */
  month: string;
  history?: Record<string, any>;
}): { placed: PlacedAdvance[]; rows: any[]; changed: boolean } {
  const rows = list(src.rows);
  const people = rows.map((r) => ({
    key: payrollKey(r),
    name: payrollName(r),
  }));
  const names = new Map(people.map((p) => [p.key, p.name]));
  const choices = src.book.choices || {};
  const loans = list(src.loans);

  /** advance -> person -> how much of it is in closed payrolls. */
  const settled = new Map<string, Record<string, number>>();
  const closedMonths = new Set<string>();
  for (const c of src.closed || []) if (!c.reopened) closedMonths.add(c.id);
  for (const c of src.closed || [])
    if (!c.reopened)
      for (const row of list(c.rows))
        for (const [id, amount] of Object.entries(saleMap(row))) {
          const by = settled.get(id) || {};
          by[payrollKey(row)] = r2((by[payrollKey(row)] || 0) + num(amount));
          settled.set(id, by);
        }
  // Expenses that have arrived: one that is not among them was deleted.
  const expensesHere = list(src.expenses).length > 0;
  const nowOn = new Map<string, string>();
  for (const row of rows)
    for (const id of Object.keys(saleMap(row))) nowOn.set(id, payrollKey(row));

  const want = new Map<string, Record<string, number>>();
  const put = (person: string, id: string, amount: number) => {
    const map = want.get(person) || {};
    map[id] = r2((map[id] || 0) + amount);
    want.set(person, map);
  };

  const placed = src.advances.map((a): PlacedAdvance => {
    const choice = choices[a.id]?.to;
    const before = settled.get(a.id);
    const say = (state: AdvanceState, person?: string): PlacedAdvance => ({
      ...a,
      state,
      person,
      name: person && names.get(person),
    });
    const take = (person: string) => {
      put(person, a.id, a.amount);
      for (const [p, v] of Object.entries(before || {})) put(p, a.id, -v);
      return say(
        before && Math.abs((before[person] || 0) - a.amount) < 0.01
          ? "closed"
          : "on",
        person,
      );
    };
    if (choice === NOT_AN_ADVANCE) {
      for (const [p, v] of Object.entries(before || {})) put(p, a.id, -v);
      return say("none");
    }
    if (choice && names.has(choice)) return take(choice);
    if (before) {
      const [person] = Object.entries(before).sort((x, y) => y[1] - x[1])[0];
      return take(person);
    }
    // An advance belongs to the payroll of its own month.
    const month = a.date.slice(0, 7);
    if (month === src.month && nowOn.has(a.id)) return take(nowOn.get(a.id)!);
    const found = whoIs(a.who, people, src.book.people);
    if (month !== src.month)
      return say(
        closedMonths.has(month) && a.date >= src.book.since ? "late" : "other",
        found?.key,
      );
    if (!found) return say("wait");
    const loan = loans.some(
      (l) =>
        l.employeeId === found.key &&
        Math.abs(num(l.principal) - a.amount) < 0.01 &&
        Math.abs(Date.parse(l.date) - Date.parse(a.date)) <= 3 * DAY,
    );
    const row = rows.find((r) => payrollKey(r) === found.key);
    const fromLoans = loans
      .filter((l) => l.employeeId === found.key)
      .flatMap((l) => list(l.repayments))
      .filter((r) => r.payMonth === src.month)
      .reduce((s, r) => s + num(r.amount), 0);
    const hint = loan
      ? "loan"
      : typedByHand(row, fromLoans) > 0.009
        ? "typed"
        : undefined;
    return {
      ...say("wait", found.key),
      sure: found.sure,
      ...(hint && { hint }),
    };
  });

  // An advance taken off its shift again comes off the pay. A shift that is not
  // there at all may only not have arrived yet.
  const seen = new Set(src.advances.map((a) => a.id));
  const shiftIsThere = (id: string) => {
    const shift = src.history?.[id.split("|")[0]];
    return !!shift && !shift.totalsOnly;
  };
  for (const [id, by] of settled)
    if (!seen.has(id) && shiftIsThere(id))
      for (const [p, v] of Object.entries(by)) put(p, id, -v);

  let changed = false;
  const next = rows.map((row) => {
    const now = saleMap(row);
    const should: Record<string, number> = {};
    for (const [id, v] of Object.entries(want.get(payrollKey(row)) || {}))
      if (Math.abs(v) > 0.009) should[id] = v;
    for (const [id, v] of Object.entries(now))
      if (
        !seen.has(id) &&
        !(id in should) &&
        !(id.startsWith("exp:") ? expensesHere : shiftIsThere(id))
      )
        should[id] = v;
    const sum = (m: Record<string, number>) =>
      Object.values(m).reduce((s, v) => s + num(v), 0);
    const same =
      Object.keys(should).length === Object.keys(now).length &&
      Object.entries(should).every(
        ([id, v]) => Math.abs(num(now[id]) - v) < 0.009,
      );
    if (same) return row;
    changed = true;
    return {
      ...row,
      advance_amount: r2(advanceOf(row) + sum(should) - sum(now)),
      advance_sales: should,
    };
  });
  return { placed, rows: changed ? next : rows, changed };
}

/** The first day that counts, when this is kept for the first time. */
export function firstDay(month: string, today: string): string {
  const [y, m] = today.split("-").map(Number);
  const last =
    m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  // A payroll that was left open for months does not take them all at once.
  return `${month < last ? today.slice(0, 7) : month}-01`;
}
