/**
 * The EPRA price table that applies today, for every town EPRA lists.
 *
 * 1. The table stored in the app, while its cycle is running.
 * 2. EPRA's own page. It keeps every past cycle, so only rows whose dates
 *    include today are used.
 * 3. A dated copy of EPRA's notice (main towns only).
 *
 * Returns null when none of them covers today. An old cycle is never returned.
 */
import {
  EPRA_CYCLE,
  EPRA_TOWNS,
  cycleIsCurrent,
  findEpraTown,
} from "../../../react-app/config/epra-prices.js";

export interface EpraRow {
  town: string;
  petrol: number;
  diesel: number;
  kerosene: number;
}
export interface EpraTable {
  from: string;
  to: string;
  source: string;
  towns: EpraRow[];
}

const EPRA_URL = "https://www.epra.go.ke/pump-prices";
const COPY_URL = "https://kenyacalculators.co.ke/data/fuel-prices.json";
const UA = "FuelPro/1.0 (contact@fuelpro.com)";
const KEEP_MS = 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;

const isoDay = (dmy: string): string => {
  const m = dmy.trim().match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};
const usable = (r: EpraRow) =>
  Boolean(r.town) &&
  [r.petrol, r.diesel, r.kerosene].every((v) => Number.isFinite(v) && v > 0);

/** Columns on EPRA's page: From, To, Town, Super, Diesel, Kerosene. */
export function parseEpraPage(
  html: string,
  now = new Date(),
): EpraTable | null {
  const towns: EpraRow[] = [];
  let from = "";
  let to = "";
  for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(
      (m) =>
        m[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/&#0?39;|&rsquo;/gi, "'")
          .replace(/\s+/g, " ")
          .trim(),
    );
    if (cells.length < 6) continue;
    const cycle = { from: isoDay(cells[0]), to: isoDay(cells[1]) };
    if (!cycle.from || !cycle.to || !cycleIsCurrent(cycle, now)) continue;
    const num = (v: string) => Number(v.replace(/,/g, ""));
    const r: EpraRow = {
      town: cells[2],
      petrol: num(cells[3]),
      diesel: num(cells[4]),
      kerosene: num(cells[5]),
    };
    if (!usable(r)) continue;
    ({ from, to } = cycle);
    towns.push(r);
  }
  return towns.length ? { from, to, source: "EPRA", towns } : null;
}

export function parseEpraCopy(
  body: unknown,
  now = new Date(),
): EpraTable | null {
  const b = (body ?? {}) as {
    cycleStart?: string;
    cycleEnd?: string;
    towns?: EpraRow[];
  };
  const cycle = { from: String(b.cycleStart), to: String(b.cycleEnd) };
  if (
    ![cycle.from, cycle.to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) ||
    !cycleIsCurrent(cycle, now) ||
    !Array.isArray(b.towns)
  )
    return null;
  const towns = b.towns.filter((t) => t && usable(t));
  return towns.length
    ? { ...cycle, source: "EPRA notice, copied by KenyaCalc", towns }
    : null;
}

async function get(url: string): Promise<Response | null> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(9000),
    });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}

let kept: { at: number; table: EpraTable | null } | null = null;

export async function currentEpraTable(
  now: Date = new Date(),
): Promise<EpraTable | null> {
  if (cycleIsCurrent(EPRA_CYCLE, now))
    return { ...EPRA_CYCLE, source: "EPRA", towns: EPRA_TOWNS };
  if (
    kept &&
    now.getTime() - kept.at < (kept.table ? KEEP_MS : RETRY_MS) &&
    (!kept.table || cycleIsCurrent(kept.table, now))
  )
    return kept.table;
  let table: EpraTable | null = null;
  const page = await get(EPRA_URL);
  if (page) table = parseEpraPage(await page.text(), now);
  if (!table) {
    const copy = await get(COPY_URL);
    if (copy) table = parseEpraCopy(await copy.json().catch(() => null), now);
  }
  kept = { at: now.getTime(), table };
  return table;
}

export function townPrice(table: EpraTable, town: string): EpraRow | undefined {
  return findEpraTown(town, table.towns);
}
