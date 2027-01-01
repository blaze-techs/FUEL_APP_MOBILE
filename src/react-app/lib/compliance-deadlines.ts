/**
 * What a station has to send in or pay, and by when.
 *
 * Kenya's days were checked on 1 January 2027: payroll taxes and NSSF and SHA
 * by the 9th, VAT by the 20th, the housing levy by the ninth working day,
 * instalment tax on the 20th of April, June, September and December, a
 * company's return six months after its year, and a person's return by 30 April
 * (from 2027). A station can change, add and hide its own.
 */
import { localDateISO } from "@/react-app/lib/dates";

export interface Deadline {
  id: string;
  name: string;
  /** Who it goes to. */
  to: string;
  every: "month" | "quarter" | "year";
  /** Day of the month, or "9w": the ninth working day. */
  day: number | "9w";
  /** For "year": the month, 1 to 12. For "quarter": all months it falls in. */
  months?: number[];
  /** Tab with the figures for it. */
  tab?: string;
  note?: string;
  custom?: boolean;
}

const KENYA: Deadline[] = [
  {
    id: "paye",
    name: "PAYE",
    to: "KRA",
    every: "month",
    day: 9,
    tab: "payroll",
    note: "For the pay of the month before",
  },
  {
    id: "nssf",
    name: "NSSF",
    to: "NSSF",
    every: "month",
    day: 9,
    tab: "payroll",
  },
  {
    id: "sha",
    name: "SHA",
    to: "Social Health Authority",
    every: "month",
    day: 9,
    tab: "payroll",
  },
  {
    id: "ahl",
    name: "Housing levy",
    to: "KRA",
    every: "month",
    day: "9w",
    tab: "payroll",
  },
  {
    id: "nita",
    name: "NITA levy",
    to: "KRA",
    every: "month",
    day: 9,
    tab: "payroll",
  },
  {
    id: "vat",
    name: "VAT return",
    to: "KRA",
    every: "month",
    day: 20,
    tab: "reports",
    note: "For the sales of the month before",
  },
  {
    id: "instalment",
    name: "Instalment tax",
    to: "KRA",
    every: "quarter",
    day: 20,
    months: [4, 6, 9, 12],
    note: "For a year that ends in December",
  },
  {
    id: "return_company",
    name: "Income tax return, company",
    to: "KRA",
    every: "year",
    day: 30,
    months: [6],
    note: "For a year that ends in December",
  },
  {
    id: "return_person",
    name: "Income tax return, own name",
    to: "KRA",
    every: "year",
    day: 30,
    months: [4],
  },
  {
    id: "county",
    name: "Single business permit",
    to: "County government",
    every: "year",
    day: 31,
    months: [3],
    tab: "regional",
  },
  {
    id: "calibration",
    name: "Pumps checked and sealed",
    to: "Weights and Measures",
    every: "year",
    day: 31,
    months: [12],
    tab: "regional",
    note: "Within a year of the last check",
  },
  {
    id: "nema",
    name: "Environmental audit",
    to: "NEMA",
    every: "year",
    day: 31,
    months: [12],
    tab: "regional",
  },
];
export const standardDeadlines = (country: string): Deadline[] =>
  country === "KE" ? KENYA : [];

const date = (y: number, m: number, d: number) => {
  // The 31st of a shorter month is its last day.
  const last = new Date(y, m, 0).getDate();
  return localDateISO(new Date(y, m - 1, Math.min(d, last), 12));
};
/** The ninth day of a month that is not a Saturday or Sunday. */
function ninthWorkingDay(y: number, m: number): string {
  const d = new Date(y, m - 1, 1, 12);
  for (let n = 0; ; d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0 && d.getDay() !== 6) n++;
    if (n === 9) return localDateISO(d);
  }
}

/** Every date it falls on between two days. */
export function datesOf(d: Deadline, from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const months = d.every === "month" ? null : new Set(d.months || [12]);
  for (let i = 0; i < 40; i++) {
    if (!months || months.has(m)) {
      const at = d.day === "9w" ? ninthWorkingDay(y, m) : date(y, m, d.day);
      if (at > to) break;
      if (at >= from) out.push(at);
    }
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** "paye@2027-01-09": done for that date. */
export const doneKey = (id: string, at: string) => `${id}@${at}`;
export interface Done {
  on: string;
  by: string;
  /** Receipt or payment number. */
  ref?: string;
}
export interface Due {
  deadline: Deadline;
  at: string;
  /** Days from today; negative when late. */
  days: number;
  done?: Done;
}
export function dueList(
  deadlines: Deadline[],
  done: Record<string, Done>,
  today: string,
  back = 35,
  ahead = 62,
): Due[] {
  const shift = (n: number) => {
    const d = new Date(`${today}T12:00:00`);
    d.setDate(d.getDate() + n);
    return localDateISO(d);
  };
  const noon = (s: string) => new Date(`${s}T12:00:00`).getTime();
  return deadlines
    .flatMap((deadline) =>
      datesOf(
        deadline,
        shift(-back),
        shift(deadline.every === "year" ? 365 : ahead),
      ).map((at) => ({
        deadline,
        at,
        days: Math.round((noon(at) - noon(today)) / 86_400_000),
        done: done[doneKey(deadline.id, at)],
      })),
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}
