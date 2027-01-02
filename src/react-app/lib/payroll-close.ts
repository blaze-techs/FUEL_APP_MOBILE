/**
 * Closing a payroll month, like closing a shift: what was paid is kept as it
 * was, a later correction needs a reason and is written down, and its
 * difference goes to the payroll that is open.
 */
import {
  lawDeductions,
  LEVY_TYPE,
  PAYE_TYPE,
} from "@/react-app/lib/kenya-payroll";
import {
  calcNetPay,
  deductionAmountFor,
  normalizeCustomDeductions,
  normalizeCustomEarnings,
  resolveDeductionAmount,
  resolveEarningAmount,
  setDeductionAmount,
  setEarningAmount,
  type CustomDeduction,
} from "@/react-app/lib/payroll-deductions";
import {
  payrollPeriodKey,
  payrollPeriodLabel,
} from "@/react-app/lib/payslip-records";
import { sameName } from "@/react-app/lib/names";
import { payrollKey, payrollName } from "@/react-app/lib/team";

export const CLOSED_KEY = "payroll_closed";

export interface PayrollAudit {
  at: string;
  by: string;
  reason: string;
  changes: string[];
}
export interface ClosedPayroll {
  /** "2026-12" */
  id: string;
  month: number;
  year: number;
  closedAt: string;
  closedBy: string;
  /** The payroll rows as they were paid. */
  rows: any[];
  audit: PayrollAudit[];
  reopened?: { at: string; by: string; reason: string };
  /** false: the rows are still to start again for the next month. */
  moved?: boolean;
}

const num = (v: unknown) =>
  Number.isFinite(Number(v)) && v !== "" ? Number(v) : 0;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const money = (n: number) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const periodId = (month: number, year: number) =>
  payrollPeriodKey(month, year);
export const periodName = (c: { month: number; year: number }) =>
  payrollPeriodLabel(c.month, c.year);
export const nextPeriod = (month: number, year: number) =>
  month === 12 ? { month: 1, year: year + 1 } : { month: month + 1, year };

export const closedList = (v: unknown): ClosedPayroll[] =>
  (Array.isArray(v) ? v : [])
    .filter((c) => c?.id && Array.isArray(c.rows))
    .sort((a, b) => b.id.localeCompare(a.id));
export const isClosed = (list: ClosedPayroll[], month: number, year: number) =>
  list.some((c) => c.id === periodId(month, year) && !c.reopened);

/** The month that is open: a closed one is never worked on again. */
export function openPeriod(
  list: ClosedPayroll[],
  month: number,
  year: number,
): { month: number; year: number } {
  let p = { month, year };
  while (isClosed(list, p.month, p.year)) p = nextPeriod(p.month, p.year);
  return p;
}

/** The pay of one row, in the old and the new field names. */
export function payOf(e: any) {
  const basic = num(e.basic_salary ?? e.basicSalary);
  const earnings = normalizeCustomEarnings(e.custom_earnings ?? e.earnings);
  const deductions = normalizeCustomDeductions(
    e.custom_deductions ?? e.customDeductions,
  );
  const sha = num(e.sha_amount ?? e.sha);
  const nssf = num(e.nssf_amount ?? e.nssf);
  const advance = num(e.advance_amount ?? e.advance);
  const gross = r2(
    basic + earnings.reduce((s, x) => s + resolveEarningAmount(x, basic), 0),
  );
  const other = r2(
    deductions.reduce((s, d) => s + resolveDeductionAmount(d, basic), 0),
  );
  const net = calcNetPay({
    basicSalary: basic,
    advance,
    sha,
    nssf,
    customDeductions: deductions,
    earnings,
  });
  return { basic, earnings, deductions, sha, nssf, advance, gross, other, net };
}

export const totalsOf = (rows: any[]) =>
  rows.map(payOf).reduce(
    (t, p) => ({
      gross: r2(t.gross + p.gross),
      off: r2(t.off + p.sha + p.nssf + p.other),
      advance: r2(t.advance + p.advance),
      net: r2(t.net + p.net),
    }),
    { gross: 0, off: 0, advance: 0, net: 0 },
  );

export interface PayFlag {
  level: "error" | "warn";
  text: string;
}

/** What to put right, or look at, before a month is closed. */
export function payrollFlags(src: {
  rows: any[];
  month: number;
  year: number;
  today: string;
  isKenya: boolean;
  /** Advances from the sales that nobody has placed. */
  waiting: Array<{ amount: number; text: string }>;
}): PayFlag[] {
  const flags: PayFlag[] = [];
  const error = (text: string) => flags.push({ level: "error", text });
  const warn = (text: string) => flags.push({ level: "warn", text });
  const some = (names: string[]) =>
    names.length > 3
      ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
      : names.join(", ");
  const rows = src.rows.filter(Boolean);
  const idOf = (r: any) =>
    String(r.id_number ?? r.idNo ?? "")
      .replace(/\W/g, "")
      .toUpperCase();
  rows.forEach((a, i) => {
    const twin = rows
      .slice(0, i)
      .find((b) =>
        idOf(a) && idOf(b)
          ? idOf(a) === idOf(b)
          : sameName("staff", payrollName(a), payrollName(b)),
      );
    if (twin)
      error(
        `${payrollName(a)} is in this payroll twice. Delete one, or give each an ID number.`,
      );
  });
  const pays = rows.map((r) => ({ r, name: payrollName(r), p: payOf(r) }));
  for (const { name, p } of pays)
    if (p.net < 0)
      error(
        `${name} would get ${money(p.net)}. Take less off this month, or check the pay.`,
      );
  if (src.waiting.length)
    warn(
      `${src.waiting.length} ${src.waiting.length === 1 ? "advance" : "advances"} from the sales, ${money(src.waiting.reduce((s, w) => s + w.amount, 0))}, ${src.waiting.length === 1 ? "is" : "are"} not approved, so not on anybody's pay. See the Advances page.`,
    );
  const none = pays.filter((x) => !x.p.gross).map((x) => x.name);
  if (none.length) warn(`No pay is written for ${some(none)}.`);
  const noAccount = pays
    .filter(
      ({ r, p }) =>
        p.net > 0 &&
        !/cash/i.test(String(r.payment_method ?? r.paymentMethod ?? "bank")) &&
        !String(r.bank_account ?? r.bankAccount ?? "").trim(),
    )
    .map((x) => x.name);
  if (noAccount.length)
    warn(`Paid by bank, but without an account number: ${some(noAccount)}.`);
  if (src.isKenya) {
    const off = pays
      .filter(({ p }) => {
        if (!p.gross) return false;
        const law = lawDeductions(p.gross);
        const now = (id: string) =>
          deductionAmountFor(p.deductions, id, p.basic);
        return (
          Math.abs(p.nssf - law.nssf) >= 1 ||
          Math.abs(p.sha - law.sha) >= 1 ||
          Math.abs(now(PAYE_TYPE.id) - law.paye) >= 1 ||
          Math.abs(now(LEVY_TYPE.id) - law.housingLevy) >= 1
        );
      })
      .map((x) => x.name);
    if (off.length)
      warn(`Deductions are not as the law has them for ${some(off)}.`);
  }
  const after = nextPeriod(src.month, src.year);
  if (src.today < `${periodId(after.month, after.year)}-01`)
    warn(`${periodName(src)} is not over yet.`);
  return flags.sort((a, b) => a.level.localeCompare(b.level));
}

/* Differences that are paid, or taken back, with a later payroll ---------- */
export const fixId = (period: string) => `fix_${period}`;
export const isFix = (x: { typeId: string }) => x.typeId.startsWith("fix_");
export const fixLabel = (c: { month: number; year: number }) =>
  `Correction ${periodName(c)}`;
/** The name of a column, also of a correction whose column is gone. */
export function columnLabel(
  id: string,
  types: Array<{ id: string; label: string }> = [],
): string {
  const named = types.find((t) => t.id === id)?.label;
  const m = /^fix_(\d{4})-(\d{2})$/.exec(id);
  return named || (m ? fixLabel({ year: +m[1], month: +m[2] }) : id);
}

/** A row for the new month: advances and corrections belong to one month. */
export function startMonth(row: any): any {
  const p = payOf(row);
  const fixed = p.deductions.some(isFix) || p.earnings.some(isFix);
  if (!p.advance && !row.advance_sales && !fixed) return row;
  const { advance_sales: _gone, ...rest } = row;
  const next = {
    ...rest,
    advance_amount: 0,
    ...(fixed && {
      custom_deductions: p.deductions.filter((d) => !isFix(d)),
      custom_earnings: p.earnings.filter((d) => !isFix(d)),
    }),
  };
  return { ...next, net_pay: payOf(next).net };
}

/** The list with this month closed, once more after it was opened again. */
export function closeWith(
  list: ClosedPayroll[],
  c: { month: number; year: number; rows: any[]; by: string; at: string },
  types?: Array<{ id: string; label: string }>,
): ClosedPayroll[] {
  const id = periodId(c.month, c.year);
  const old = list.find((x) => x.id === id);
  if (old && !old.reopened) return list;
  const now: ClosedPayroll = {
    id,
    month: c.month,
    year: c.year,
    closedAt: c.at,
    closedBy: c.by,
    rows: c.rows,
    audit: old
      ? [
          ...old.audit,
          {
            at: c.at,
            by: c.by,
            reason: old.reopened!.reason,
            changes: ["Closed again", ...changesIn(old.rows, c.rows, types)],
          },
        ]
      : [],
  };
  return [now, ...list.filter((x) => x.id !== id)];
}

/** What is different between two versions of a month, in words. */
export function changesIn(
  before: any[],
  after: any[],
  types?: Array<{ id: string; label: string }>,
): string[] {
  const out: string[] = [];
  const old = new Map(before.map((r) => [payrollKey(r), r]));
  for (const row of after) {
    const was = old.get(payrollKey(row));
    old.delete(payrollKey(row));
    const name = payrollName(row);
    if (!was) {
      out.push(`${name}: added, ${money(payOf(row).net)}`);
      continue;
    }
    const [a, b] = [payOf(was), payOf(row)];
    const say = (what: string, x: number, y: number) =>
      Math.abs(x - y) >= 0.01 &&
      out.push(`${name}: ${what} ${money(x)} to ${money(y)}`);
    say("basic pay", a.basic, b.basic);
    for (const [x, y] of [
      [a.earnings, b.earnings],
      [a.deductions, b.deductions],
    ])
      for (const id of new Set([...x, ...y].map((d) => d.typeId)))
        say(
          columnLabel(id, types),
          deductionAmountFor(x, id, a.basic),
          deductionAmountFor(y, id, b.basic),
        );
    say("NSSF", a.nssf, b.nssf);
    say("SHA", a.sha, b.sha);
    say("advance", a.advance, b.advance);
  }
  for (const row of old.values()) out.push(`${payrollName(row)}: removed`);
  return out;
}

export interface Difference {
  key: string;
  name: string;
  /** More than 0: the person is still to get this. */
  amount: number;
}
export const differences = (before: any[], after: any[]): Difference[] =>
  after
    .map((row) => {
      const was = before.find((r) => payrollKey(r) === payrollKey(row));
      return {
        key: payrollKey(row),
        name: payrollName(row),
        amount: r2(payOf(row).net - (was ? payOf(was).net : 0)),
      };
    })
    .filter((d) => Math.abs(d.amount) >= 0.01);

/** Puts the difference of a closed month in the pay of the open one. */
export function carry(
  row: any,
  c: { id: string; month: number; year: number },
  amount: number,
): any {
  const p = payOf(row);
  const id = fixId(c.id);
  const total = r2(
    deductionAmountFor(p.earnings, id) -
      deductionAmountFor(p.deductions, id) +
      amount,
  );
  const some = (l: CustomDeduction[]) =>
    l.filter((d) => d.typeId !== id || d.amount);
  const next = {
    ...row,
    custom_earnings: some(
      setEarningAmount(p.earnings, id, Math.max(0, total), "fixed"),
    ),
    custom_deductions: some(
      setDeductionAmount(p.deductions, id, Math.max(0, -total), "fixed"),
    ),
  };
  return { ...next, net_pay: payOf(next).net };
}

/** Everybody's row again as it was before the month was closed. */
export function takeBack(live: any[], closed: ClosedPayroll): any[] {
  return live.map((row) => {
    const was = closed.rows.find((r) => payrollKey(r) === payrollKey(row));
    if (!was) return row;
    const [now, old] = [payOf(row), payOf(was)];
    const sales = { ...(row.advance_sales || {}) };
    for (const [id, v] of Object.entries(was.advance_sales || {}))
      sales[id] = r2(num(sales[id]) + num(v));
    const fixes = (a: CustomDeduction[], b: CustomDeduction[]) => [
      ...a,
      ...b.filter((x) => isFix(x) && !a.some((y) => y.typeId === x.typeId)),
    ];
    const next = {
      ...row,
      advance_amount: r2(now.advance + old.advance),
      advance_sales: sales,
      custom_earnings: fixes(now.earnings, old.earnings),
      custom_deductions: fixes(now.deductions, old.deductions),
    };
    return { ...next, net_pay: payOf(next).net };
  });
}
