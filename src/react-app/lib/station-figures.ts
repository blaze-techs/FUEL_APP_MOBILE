/**
 * What is going on at each station, from its own books. Station Manager used
 * to read a copy inside the station record that nothing filled in any more, so
 * every station showed 0 and "No pumps configured".
 */
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { soldShifts } from "@/react-app/lib/fuel-sales";
import { creditBalance } from "@/react-app/lib/record-fields";
import { statementDebt } from "@/react-app/lib/delivery-ledger";
import { shiftPumpsByFuel } from "@/react-app/lib/shift-totals";
import { localDateISO } from "@/react-app/lib/dates";

type Row = Record<string, any>;
export interface StationTask {
  /** What is missing or late, in a few words. */
  text: string;
  tab: string;
  subTab?: string;
  urgent?: boolean;
}
export interface StationFigures {
  today: number;
  /** The last seven days, and the seven before. */
  week: number;
  weekBefore: number;
  month: number;
  litresMonth: number;
  /** Sold on each of the last 14 days, oldest first. */
  days: Array<{ day: string; amount: number }>;
  lastShift: string;
  owed: number;
  hereNow: number;
  tasks: StationTask[];
  /** The books could not be read. */
  failed?: boolean;
}

const dayBack = (now: Date, n: number) =>
  localDateISO(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12),
  );

export function figuresFrom(
  books: {
    compact?: Row | null;
    fuels?: unknown;
    credit?: unknown;
    permits?: unknown;
    shifts?: unknown;
  },
  station: { phone?: string; kraPin?: string; country?: string },
  now = new Date(),
): StationFigures {
  const list = (v: unknown): Row[] =>
    Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];
  const c = books.compact || {};
  const today = dayBack(now, 0);
  const sold = soldShifts(c.salesHistory);
  const sum = (from: string, to: string) =>
    Math.round(
      sold
        .filter((s) => s.date >= from && s.date <= to)
        .reduce((n, s) => n + s.amount, 0),
    );
  const month = today.slice(0, 7);
  const lastShift = sold[sold.length - 1]?.date || "";
  const fuels = list(books.fuels).filter((f) => f.active !== false);
  const company = (c.companyData || {}) as Row;
  const tasks: StationTask[] = [];
  const expired = list(books.permits).filter(
    (p) => p.expiryDate && !p.renewedBy && String(p.expiryDate) < today,
  );
  if (expired.length)
    tasks.push({
      text:
        expired.length === 1
          ? `${expired[0].name || "A permit"} has run out`
          : `${expired.length} permits have run out`,
      tab: "regional",
      subTab: "documents",
      urgent: true,
    });
  if (lastShift && lastShift < dayBack(now, 2))
    tasks.push({
      text: `No shift was closed since ${lastShift}`,
      tab: "sales",
      urgent: true,
    });
  if (!lastShift) tasks.push({ text: "No shift was closed yet", tab: "sales" });
  if (!fuels.length)
    tasks.push({ text: "No fuels are set up", tab: "fueltypes" });
  else if (fuels.some((f) => !(Number(f.price) > 0)))
    tasks.push({
      text: `${fuels
        .filter((f) => !(Number(f.price) > 0))
        .map((f) => f.name)
        .join(", ")}: no price`,
      tab: "fueltypes",
    });
  if (!Object.values(shiftPumpsByFuel(c)).some((p) => p?.length))
    tasks.push({ text: "No pumps are set up", tab: "sales" });
  if (!(station.phone || company.contacts))
    tasks.push({
      text: "No phone number",
      tab: "settings",
      subTab: "company",
    });
  if (
    (station.country || "").toUpperCase() === "KE" &&
    !(station.kraPin || company.kraPin)
  )
    tasks.push({ text: "No KRA PIN", tab: "settings", subTab: "company" });
  return {
    today: sum(today, today),
    week: sum(dayBack(now, 6), today),
    weekBefore: sum(dayBack(now, 13), dayBack(now, 7)),
    month: sum(`${month}-01`, today),
    litresMonth: Math.round(
      sold
        .filter((s) => s.date.startsWith(month))
        .reduce((n, s) => n + s.litres, 0),
    ),
    days: Array.from({ length: 14 }, (_, i) => {
      const day = dayBack(now, 13 - i);
      return { day, amount: sum(day, day) };
    }),
    lastShift,
    owed: Math.round(
      list(books.credit).reduce(
        (n, a) => n + Math.max(0, creditBalance(a)),
        0,
      ) + statementDebt(c),
    ),
    hereNow: list(books.shifts).filter((s) => s.status === "active").length,
    tasks: tasks.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent)),
  };
}

export async function stationFigures(
  station: { id: string; phone?: string; kraPin?: string; country?: string },
  userId: string | undefined,
): Promise<StationFigures> {
  const get = (key: string) =>
    cloudStorageService.get<unknown>(key, station.id);
  try {
    const [compact, fuels, credit, permits, shifts] = await Promise.all([
      get(
        userId
          ? `user_${userId}_${station.id}_compact`
          : `guest_${station.id}_compact`,
      ),
      get("fuel_types_config"),
      get("credit_accounts"),
      get("compliance_documents"),
      get("shift_data"),
    ]);
    return figuresFrom(
      { compact: compact as Row | null, fuels, credit, permits, shifts },
      station,
    );
  } catch {
    return { ...figuresFrom({}, station), tasks: [], failed: true };
  }
}

/** What a second station can take over from the first. Never sales or people. */
export const SETUP_KEYS: Array<[key: string, what: string]> = [
  ["fuel_types_config", "fuels and prices"],
  ["documents_config", "invoice settings"],
  ["payment_details", "ways to pay"],
  ["leave_types_data", "kinds of leave"],
  ["expense_budget", "monthly budget"],
  ["alert_prefs", "alerts"],
];
export async function copySetup(from: string, to: string): Promise<string[]> {
  const done: string[] = [];
  for (const [key, what] of SETUP_KEYS) {
    const value = await cloudStorageService.get<never>(key, from);
    if (value == null) continue;
    await cloudStorageService.set(key, value, to);
    done.push(what);
  }
  return done;
}
