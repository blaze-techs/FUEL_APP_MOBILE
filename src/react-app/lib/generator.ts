/**
 * Generator fuel and running time, from gauge readings and refuels.
 *
 * How many litres went is certain when the gauge is right. How many HOURS the
 * engine ran is not: a standby generator stands still most of the day. So the
 * hours come from the best source there is, and each result says which:
 *   1. the engine's own hour meter, read at both ends;
 *   2. the power cuts logged as covered by the generator;
 *   3. the time between two readings marked as "running all the time".
 * Without one of these, the hours are worked out from the litres and the load
 * the generator is set to, and no burn rate is claimed.
 */
export interface LoadPreset {
  pct: number;
  rate: number;
}

export interface Fueling {
  id: string;
  /** Local time, YYYY-MM-DDTHH:mm */
  at: string;
  before: number;
  after: number;
  litres: number;
  price: number;
  note: string;
  /** The entry made for it in Expenses. */
  expenseId?: string;
}

export interface Reading {
  id: string;
  at: string;
  pct: number;
  /** What the engine's hour meter showed. */
  meter: number | null;
  /** The generator ran from the reading before until this one. */
  ran?: boolean;
  note: string;
}

export interface Generator {
  id: string;
  name: string;
  kva: number;
  fuel: string;
  tankL: number;
  presets: LoadPreset[];
  /** Litres an hour used for forecasts. */
  rate: number;
  target: number;
  fuelings: Fueling[];
  readings: Reading[];
}

/** Potise DS20X5S: 20 kVA / 16 kW. */
export const DS20X5S = {
  name: "Potise DS20X5S",
  kva: 20,
  tankL: 46.88,
  presets: [
    { pct: 25, rate: 1.6 },
    { pct: 50, rate: 2.45 },
    { pct: 75, rate: 3.4 },
    { pct: 100, rate: 4.5 },
  ],
};

const num = (v: unknown, or = 0) => {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? n : or;
};
const clamp = (v: number) => Math.min(100, Math.max(0, v));
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const time = (at: string): number => new Date(at).getTime();

/** Typical burn of a diesel generator of this size, scaled from the DS20X5S. */
export const presetsFor = (kva: number): LoadPreset[] =>
  DS20X5S.presets.map((p) => ({
    pct: p.pct,
    rate: r2(p.rate * ((kva || DS20X5S.kva) / DS20X5S.kva)),
  }));

export function newGenerator(d: Partial<Generator> = {}): Generator {
  const kva = num(d.kva, DS20X5S.kva) || DS20X5S.kva;
  const presets = d.presets?.length ? d.presets : presetsFor(kva);
  return {
    id: `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: DS20X5S.name,
    fuel: "diesel",
    tankL: DS20X5S.tankL,
    target: 20,
    fuelings: [],
    readings: [],
    ...d,
    kva,
    presets,
    rate: num(d.rate) || presets[1]?.rate || presets[0].rate,
  };
}

/** The load whose burn is closest. */
export const closestPreset = (rate: number, presets: LoadPreset[]) =>
  presets.reduce((best, p) =>
    Math.abs(p.rate - rate) < Math.abs(best.rate - rate) ? p : best,
  );

interface Level {
  id: string;
  at: string;
  pct: number;
  from: "reading" | "refuel";
}

/** The newest gauge level, from a reading or from the end of a refuel. */
export function lastLevel(g: Generator): Level | null {
  const all: Level[] = [
    ...g.fuelings.map((f) => ({
      id: f.id,
      at: f.at,
      pct: f.after,
      from: "refuel" as const,
    })),
    ...g.readings.map((r) => ({
      id: r.id,
      at: r.at,
      pct: r.pct,
      from: "reading" as const,
    })),
  ].filter((l) => Number.isFinite(time(l.at)));
  return all.length
    ? all.reduce((a, b) => (time(b.at) >= time(a.at) ? b : a))
    : null;
}

export interface Forecast {
  litres: number;
  hours: number;
  cost: number;
  stop: Date | null;
}

/** How long the fuel lasts down to the target, if it runs without stopping. */
export function forecast(src: {
  pct: number;
  target: number;
  tankL: number;
  rate: number;
  price: number;
  from: string;
}): Forecast {
  const litres =
    (Math.max(0, clamp(src.pct) - clamp(src.target)) / 100) * src.tankL;
  const hours = src.rate > 0 ? litres / src.rate : 0;
  const start = time(src.from);
  return {
    litres: r2(litres),
    hours,
    cost: r2(litres * src.price),
    stop: Number.isFinite(start)
      ? new Date(start + Math.round(hours * 60) * 60000)
      : null,
  };
}

export interface Outage {
  date: string;
  startTime: string;
  durationMin: number;
  generatorRan: boolean;
}

/** Hours the generator covered power cuts between two times. */
export function outageHours(
  outages: Outage[],
  from: number,
  to: number,
): number {
  let ms = 0;
  for (const o of outages) {
    if (!o?.generatorRan) continue;
    const start = time(`${o.date}T${o.startTime || "00:00"}`);
    const end = start + num(o.durationMin) * 60000;
    if (!Number.isFinite(start)) continue;
    ms += Math.max(0, Math.min(end, to) - Math.max(start, from));
  }
  return ms / 3600000;
}

export type HoursFrom = "meter" | "cuts" | "clock" | "load";

export interface Stretch {
  id: string;
  at: string;
  pct: number;
  from: "reading" | "refuel";
  note: string;
  meter: number | null;
  /** Litres used since the level before. Null for the first one. */
  used: number | null;
  /** Gauge went up without a refuel being logged. */
  rose: number;
  hours: number | null;
  hoursFrom: HoursFrom | null;
  /** Litres an hour. Only when the hours were measured. */
  burn: number | null;
  load: LoadPreset | null;
}

/** Every level in order, with what happened since the one before. */
export function stretches(g: Generator, outages: Outage[] = []): Stretch[] {
  const points = [
    ...g.readings.map((r) => ({
      id: r.id,
      at: r.at,
      start: r.pct,
      end: r.pct,
      from: "reading" as const,
      note: r.note,
      meter: r.meter,
      ran: Boolean(r.ran),
    })),
    ...g.fuelings.map((f) => ({
      id: f.id,
      at: f.at,
      // Fuel used up to a refuel shows in the gauge before filling.
      start: f.before,
      end: f.after,
      from: "refuel" as const,
      note: f.note,
      meter: null,
      ran: false,
    })),
  ]
    .filter((p) => Number.isFinite(time(p.at)))
    .sort((a, b) => time(a.at) - time(b.at));

  const out: Stretch[] = [];
  let metered: { value: number; used: number } | null = null;
  points.forEach((p, i) => {
    const row: Stretch = {
      id: p.id,
      at: p.at,
      pct: p.end,
      from: p.from,
      note: p.note,
      meter: p.meter,
      used: null,
      rose: 0,
      hours: null,
      hoursFrom: null,
      burn: null,
      load: null,
    };
    const before = points[i - 1];
    if (before) {
      const diff = before.end - p.start;
      const used = (Math.max(0, diff) / 100) * g.tankL;
      row.used = r2(used);
      row.rose = diff < -0.005 ? r2((-diff / 100) * g.tankL) : 0;
      if (metered) metered.used += used;

      let burned = used;
      const clock = (time(p.at) - time(before.at)) / 3600000;
      const cuts = outageHours(outages, time(before.at), time(p.at));
      if (p.meter !== null && metered && p.meter >= metered.value) {
        // Everything since the meter was last read, over refuels too.
        row.hours = p.meter - metered.value;
        row.hoursFrom = "meter";
        burned = metered.used;
      } else if (p.ran && clock > 0) {
        row.hours = clock;
        row.hoursFrom = "clock";
      } else if (cuts > 0) {
        row.hours = cuts;
        row.hoursFrom = "cuts";
      } else if (used > 0) {
        row.hours = used / g.rate;
        row.hoursFrom = "load";
      }
      if (row.hoursFrom !== "load" && row.hours && burned > 0.05) {
        row.burn = r2(burned / row.hours);
        row.load = closestPreset(row.burn, g.presets);
      }
      if (row.hours !== null) row.hours = r2(row.hours);
    }
    if (p.meter !== null) metered = { value: p.meter, used: 0 };
    out.push(row);
  });
  return out;
}

/** Litres per 100% of gauge over all refuels; bigger refuels weigh more. */
export function tankFromRefuels(
  fuelings: Fueling[],
): { litres: number; refuels: number } | null {
  let litres = 0;
  let pct = 0;
  let refuels = 0;
  for (const f of fuelings) {
    const rise = f.after - f.before;
    // Under 10% the needle's own width matters more than the fuel.
    if (rise < 10 || !(f.litres > 0)) continue;
    litres += f.litres;
    pct += rise;
    refuels += 1;
  }
  return refuels ? { litres: r2((litres / pct) * 100), refuels } : null;
}

/** A refuel whose litres do not fit the rise of the gauge, or null. */
export function refuelMismatch(f: Fueling, tankL: number): number | null {
  const shown = ((f.after - f.before) / 100) * tankL;
  const off = f.litres - shown;
  return Math.abs(off) > Math.max(2, shown * 0.15) ? r2(off) : null;
}

export interface Totals {
  litres: number;
  cost: number;
  used: number;
  hours: number;
  /** Over the stretches with measured hours. */
  burn: number | null;
}

export function totals(
  g: Generator,
  rows: Stretch[],
  from: string,
  to: string,
): Totals {
  const inside = (at: string) =>
    at.slice(0, 10) >= from && at.slice(0, 10) <= to;
  const fuelings = g.fuelings.filter((f) => inside(f.at));
  const mine = rows.filter((r) => inside(r.at));
  const measured = mine.filter((r) => r.burn !== null && r.hours);
  const hours = measured.reduce((s, r) => s + r.hours!, 0);
  return {
    litres: r2(fuelings.reduce((s, f) => s + f.litres, 0)),
    cost: r2(fuelings.reduce((s, f) => s + f.litres * f.price, 0)),
    used: r2(mine.reduce((s, r) => s + (r.used || 0), 0)),
    hours: r2(mine.reduce((s, r) => s + (r.hours || 0), 0)),
    burn: hours
      ? r2(measured.reduce((s, r) => s + r.burn! * r.hours!, 0) / hours)
      : null,
  };
}

const minute = (v: unknown): string => {
  const s = String(v || "");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * The file of the earlier runtime dashboard ("Export JSON Snapshot"), or a
 * backup made here. Entries that are already present are not added twice.
 */
export function fromFile(
  raw: any,
  into: Generator,
): { generator: Generator; added: number } {
  const fuelings: Fueling[] = (raw?.fuelings || raw?.fuelingLogs || []).flatMap(
    (f: any) => {
      const at = minute(f?.at ?? f?.fueledAt ?? f?.dateTime);
      const after = num(f?.after ?? f?.afterPct, NaN);
      if (!at || !Number.isFinite(after)) return [];
      return [
        {
          id: String(f.id || `fl_${at}_${after}`),
          at,
          before: clamp(num(f.before ?? f.beforePct)),
          after: clamp(after),
          litres: Math.max(0, num(f.litres ?? f.liters)),
          price: Math.max(0, num(f.price ?? f.pricePerLiter)),
          note: String(f.note || ""),
        },
      ];
    },
  );
  const readings: Reading[] = (
    raw?.readings ||
    raw?.timedReadings ||
    []
  ).flatMap((r: any) => {
    const at = minute(r?.at ?? r?.recordedAt);
    const pct = num(r?.pct ?? r?.gaugePct, NaN);
    if (!at || !Number.isFinite(pct)) return [];
    // That dashboard filled in engine hours by itself, from the clock.
    const own = r.autoCalculatedEngineHrs ? null : (r.meter ?? r.engineHours);
    return [
      {
        id: String(r.id || `tr_${at}_${pct}`),
        at,
        pct: clamp(pct),
        meter:
          own === null || own === undefined || own === "" ? null : num(own),
        ran: Boolean(r.ran),
        note: String(r.note || "").replace(/\s*\[Recalc:[^\]]*\]\s*$/i, ""),
      },
    ];
  });
  const fresh = <T extends { id: string; at: string }>(
    have: T[],
    more: T[],
    same: (a: T, b: T) => boolean,
  ) => [
    ...have,
    ...more.filter(
      (x, i) =>
        ![...have, ...more.slice(0, i)].some(
          (y) => y.id === x.id || (y.at === x.at && same(x, y)),
        ),
    ),
  ];
  const allFuel = fresh(
    into.fuelings,
    fuelings,
    (a, b) => a.after === b.after && a.litres === b.litres,
  );
  const allRead = fresh(into.readings, readings, (a, b) => a.pct === b.pct);
  const added =
    allFuel.length -
    into.fuelings.length +
    allRead.length -
    into.readings.length;
  const first = !into.fuelings.length && !into.readings.length;
  return {
    added,
    generator: {
      ...into,
      // Settings only for a generator that is still empty.
      ...(first
        ? {
            tankL: num(raw?.tankL ?? raw?.tankCapacityLiters) || into.tankL,
            rate: num(raw?.rate ?? raw?.activeBurnRateLhr) || into.rate,
            target: num(raw?.target ?? raw?.targetGaugePct, into.target),
          }
        : {}),
      fuelings: allFuel,
      readings: allRead,
    },
  };
}

/** What the first version of this tracker kept: a level, and no dates. */
interface OldUnit {
  id: string;
  name: string;
  capacityKva?: number;
  fuelType?: string;
  tankCapacityL?: number;
  currentLevelL?: number;
  runtimeHours?: number;
}

/** Saved generators, old ones included, each with every field. */
export function savedGenerators(list: unknown): Generator[] {
  if (!Array.isArray(list)) return [];
  return list.filter(Boolean).map((g) => {
    if (Array.isArray(g.readings) && Array.isArray(g.fuelings))
      return newGenerator(g);
    const old = g as OldUnit;
    const tankL = num(old.tankCapacityL) || DS20X5S.tankL;
    // Its id holds the moment it was added, the only date there is.
    const made = Number(/^gen_(\d{12,})/.exec(String(old.id))?.[1]);
    const at = minute(new Date(made || 0).toISOString());
    return newGenerator({
      id: old.id,
      name: old.name || "Generator",
      kva: num(old.capacityKva) || DS20X5S.kva,
      fuel: old.fuelType || "diesel",
      tankL,
      readings: made
        ? [
            {
              id: `${old.id}_first`,
              at,
              pct: r2(clamp((num(old.currentLevelL) / tankL) * 100)),
              meter: num(old.runtimeHours) || null,
              note: "From the earlier tracker",
            },
          ]
        : [],
    });
  });
}
