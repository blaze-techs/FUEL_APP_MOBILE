/**
 * The short messages an owner types about a shift:
 *
 *   Generate "Combined Format" for ( 30th December 2026 Day )
 *   Deepstick. Petrol-8,100. Diesel-7,150.
 *   Till: 50,000
 *   4 petrol / Top: 61,262,410.25
 *   KCN - 20 x 234.10 = 4,682
 *
 * Understood by rules, not by AI, so a typed correction always means the same.
 */
import {
  LESS,
  fmt,
  nozzleNumber,
  placeBlocks,
  plainNumber,
  r2,
  readFuel,
  settleLess,
  tidyExpense,
  title,
  type DraftExpense,
  type Nozzle,
  type NozzleLine,
  type PastedRow,
  type ReadBlock,
  type ShiftDraft,
} from "@/react-app/lib/shift-close";

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december".split(
    "|",
  );

const NUMBER = /-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/g;
const value = (s: string): number | null => {
  const m = s.replace(/^[\s:=\-–—]+/, "").match(NUMBER);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};
const all = (s: string): number[] =>
  (s.match(NUMBER) || [])
    .map((x) => Number(x.replace(/,/g, "")))
    .filter(Number.isFinite);

/** "30th December 2026 Day", "30/12/2026 Night", "2026-12-30 day" */
export function parseShiftName(
  text: string,
): { date: string; shift: "Day" | "Night" } | null {
  const iso = (y: number, m: number, d: number) => {
    const at = new Date(Date.UTC(y, m - 1, d));
    return at.getUTCMonth() === m - 1 && at.getUTCDate() === d
      ? at.toISOString().slice(0, 10)
      : null;
  };
  const word = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.map((m) => `${m}|${m.slice(0, 3)}`).join("|")})\\.?,?\\s+(\\d{4})\\W*(day|night)`,
    "i",
  ).exec(text);
  if (word) {
    const m = MONTHS.findIndex((x) =>
      x.startsWith(word[2].toLowerCase().slice(0, 3)),
    );
    const date = iso(Number(word[3]), m + 1, Number(word[1]));
    if (date) return { date, shift: /day/i.test(word[4]) ? "Day" : "Night" };
  }
  const dmy = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\W*(day|night)/i.exec(text);
  if (dmy) {
    const date = iso(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
    if (date) return { date, shift: /day/i.test(dmy[4]) ? "Day" : "Night" };
  }
  const ymd = /(\d{4})-(\d{2})-(\d{2})\W*(day|night)/i.exec(text);
  if (ymd) {
    const date = iso(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    if (date) return { date, shift: /day/i.test(ymd[4]) ? "Day" : "Night" };
  }
  return null;
}

/** "December 2026" at the head of a report gives its month. */
export function monthOf(text: string): string | null {
  const m = new RegExp(`\\b(${MONTHS.join("|")})\\s+(\\d{4})\\b`, "i").exec(
    text,
  );
  if (!m) return null;
  const n = MONTHS.indexOf(m[1].toLowerCase()) + 1;
  return `${m[2]}-${String(n).padStart(2, "0")}`;
}

/**
 * The rows of a pasted Monthly Fuel Sales Report. Both layouts are read:
 * "01 Day, petrol, diesel, total, petrol L, diesel L" and
 * "01/11/2026 (DAY), petrol, diesel, total".
 */
export function parseMonthTable(
  text: string,
  fallbackMonth: string,
): { rows: PastedRow[]; problems: string[] } {
  const month = monthOf(text) ?? fallbackMonth;
  const rows = new Map<string, PastedRow>();
  const problems: string[] = [];
  const other = /petrol ksh.*diesel ksh.*other ksh/i.test(text);
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[*_|]/g, " ");
    const m =
      /^\s*(\d{1,2})(?:\/(\d{1,2})\/(\d{4}))?\s*\(?\s*(day|night)\b\)?(.*)$/i.exec(
        line,
      );
    if (!m) continue;
    const v = all(m[5]);
    if (v.length < 3) continue;
    const of = m[2] ? `${m[3]}-${m[2].padStart(2, "0")}` : month;
    const shift = /day/i.test(m[4]) ? "Day" : "Night";
    const name = `${m[1].padStart(2, "0")} ${shift}`;
    if (!parseShiftName(`${of}-${m[1].padStart(2, "0")} ${shift}`)) {
      problems.push(`${name}: that date does not exist, left out.`);
      continue;
    }
    // A station with more fuels has an "Other Ksh" column before the total.
    const otherKsh = other && v.length > 3 ? v.splice(2, 1)[0] : 0;
    const [petrolKsh, dieselKsh, total, petrolL = 0, dieselL = 0] = v;
    const right = r2(petrolKsh + dieselKsh + otherKsh);
    if (Math.abs(right - total) > 0.02)
      problems.push(
        `${name}: ${otherKsh ? "the fuels" : "petrol and diesel"} make ${fmt(right)}, the table says ${fmt(total)}.`,
      );
    for (const [fuel, ksh, l] of [
      ["petrol", petrolKsh, petrolL],
      ["diesel", dieselKsh, dieselL],
    ] as const)
      if (l > 0 && (ksh / l < 100 || ksh / l > 400))
        problems.push(
          `${name}: ${fuel} ${fmt(ksh)} for ${fmt(l)} L is ${fmt(ksh / l)} per litre.`,
        );
    rows.set(`${of}-${m[1].padStart(2, "0")}_${shift}`, {
      key: `${of}-${m[1].padStart(2, "0")}_${shift}`,
      petrolKsh,
      dieselKsh,
      petrolL,
      dieselL,
      ...(otherKsh ? { otherKsh } : {}),
    });
  }
  const list = [...rows.values()];
  // Nozzles of one fuel sell at one price, so an odd one out is a mistake.
  for (const fuel of ["petrol", "diesel"] as const) {
    const price = (x: PastedRow) => x[`${fuel}Ksh`] / x[`${fuel}L`];
    const known = list.filter((x) => x[`${fuel}L`] > 1);
    const middle = known.map(price).sort((a, b) => a - b)[
      Math.floor(known.length / 2)
    ];
    for (const x of known) {
      const p = price(x);
      if (p >= 100 && p <= 400 && Math.abs(p - middle) / middle > 0.03)
        problems.push(
          `${x.key.slice(8).replace("_", " ")}: ${fuel} ${fmt(x[`${fuel}Ksh`])} for ${fmt(x[`${fuel}L`])} L is ${fmt(p)} per litre, the others are about ${fmt(middle)}.`,
        );
    }
  }
  return { rows: list, problems };
}

export interface MessageResult {
  draft: ShiftDraft;
  /** What was understood, to show the operator. */
  applied: string[];
  /** Lines that were not understood. */
  ignored: string[];
}

const NOT_EXPENSE =
  /^(correction|generate|good|note|regenerate|like this|undo|next|expenses?|total expenses?|totals?|deep ?stick|dip ?stick|closing|price|ksh sales|litres|sales|difference|cash check|fuel was|print|send|share|please|for)\b/i;

/**
 * The station's nozzles from a pasted Combined or Nozzle Reading Format, to
 * start the app from the last shift that was closed on WhatsApp.
 */
export function nozzlesFromText(text: string): Nozzle[] {
  const shift = parseShiftName(text);
  const out: Nozzle[] = [];
  let current: Nozzle | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[*_`]/g, " ").replace(/\s+/g, " ").trim();
    const head =
      /^(?:no\.?|nozzle|pump)?\s*(\d{1,2})\s*[.):-]*\s*(petrol|diesel|kerosene|pms|ago)\b/i.exec(
        line,
      );
    if (head) {
      const no = Number(head[1]);
      const fuel = readFuel(head[2])!;
      current = out.some((n) => n.no === no)
        ? null
        : {
            id: `N${no}-${fuel}`,
            no,
            fuel,
            name: `No.${no}`,
            lastKsh: null,
            lastL: null,
            lastKey: shift ? `${shift.date}_${shift.shift}` : null,
          };
      if (current) out.push(current);
      continue;
    }
    if (current && /\btop\b/i.test(line) && current.lastKsh === null) {
      const [a, b] = all(line.replace(/\d+(?:st|nd|rd|th)\b.*$/i, ""))
        .map(Math.abs)
        .filter((x) => x >= 1);
      if (a && b) {
        current.lastKsh = Math.max(a, b);
        current.lastL = Math.min(a, b);
      }
    }
  }
  return out.filter((n) => n.lastKsh !== null).sort((a, b) => a.no - b.no);
}

/**
 * The nozzles of a pasted report, to begin `target` with. When the report IS
 * that shift, its Bottoms are the previous Tops.
 */
export function nozzlesToStart(text: string, target: string): Nozzle[] {
  const list = nozzlesFromText(text);
  if (list[0]?.lastKey !== target) return list;
  const bottoms = nozzlesFromText(
    text.replace(/\btop\b/gi, "-").replace(/\bbottom\b/gi, "Top"),
  );
  return list.map((n) => {
    const b = bottoms.find((x) => x.id === n.id);
    return {
      ...n,
      lastKsh: b?.lastKsh ?? null,
      lastL: b?.lastL ?? null,
      lastKey: null,
    };
  });
}

/** "133 069 700.40" is one number, the way it is written by hand. */
const joinGroups = (line: string) =>
  line.replace(
    /(?<![\d.,])\d{1,3}(?: \d{3})+\.\d+|(?<![\d.,])\d{1,3}(?: \d{3}){2,}(?![\d.])/g,
    (m) => m.replace(/ /g, ""),
  );

/**
 * The sales a reading report states for a nozzle. Less than the meter moved
 * means the movement was not counted, or part of it was a pump test.
 */
export function writtenSales(n: NozzleLine, ksh: number, litres: number) {
  const movedKsh = r2((n.topKsh ?? 0) - (n.bottomKsh ?? n.lastKsh ?? 0));
  const movedL = r2((n.topL ?? 0) - (n.bottomL ?? n.lastL ?? 0));
  n.writtenKsh = null;
  n.writtenL = null;
  if (ksh === 0 && litres === 0) {
    if (movedKsh > 0 || movedL > 0) n.countMovement = false;
    return;
  }
  const testL = r2(movedL - litres);
  const testKsh = r2(movedKsh - ksh);
  const price = ksh / litres;
  if (
    testL > 0.05 &&
    testL <= 100 &&
    Math.abs(testKsh - testL * price) <= Math.max(1, testL * price * 0.01)
  ) {
    n.testL = testL;
    return;
  }
  n.writtenKsh = ksh;
  n.writtenL = litres;
}

/** Apply a typed message to a draft. Everything is recalculated afterwards. */
export function applyMessage(input: ShiftDraft, text: string): MessageResult {
  const draft: ShiftDraft = {
    ...input,
    nozzles: input.nozzles.map((n) => ({ ...n })),
    expenses: input.expenses.map((e) => ({ ...e })),
    dips: Object.fromEntries(
      Object.entries(input.dips).map(([k, v]) => [k, { ...v }]),
    ),
  };
  const applied: string[] = [];
  const ignored: string[] = [];
  let nozzle: NozzleLine | null = null;
  // A pasted report repeats its figures further down in sums and checks. From
  // its nozzle list on, only the readings are taken.
  let report = false;
  let summary = false;
  // The page typed as it stands: "33 069 700.40 - 870199.62", without saying
  // which nozzle it is.
  const typed: ReadBlock[] = [];

  const setDip = (fuel: string, litres: number, delivered: boolean) => {
    const d = (draft.dips[fuel] ??= { closing: null, delivered: 0 });
    if (delivered) d.delivered = litres;
    else d.closing = litres;
    applied.push(
      `${title(fuel)} ${delivered ? "delivered" : "dipstick"} ${plainNumber(litres)}`,
    );
  };

  /** A meter reading says itself which counter it is: it is close to it. */
  const setReading = (
    n: NozzleLine,
    v: number,
    side: "top" | "bottom",
    counter?: "Ksh" | "L",
  ) => {
    const ksh = n.topKsh ?? n.bottomKsh ?? n.lastKsh;
    const litres = n.topL ?? n.bottomL ?? n.lastL;
    // How many times bigger or smaller, so an old misread does not hide a
    // correct figure.
    const off = (ref: number | null) =>
      ref && v > 0 ? Math.abs(Math.log(v / ref)) : Number.POSITIVE_INFINITY;
    const isL =
      counter === undefined
        ? ksh === null && litres === null
          ? n.topKsh !== null
          : off(litres) < off(ksh)
        : counter === "L";
    const field = `${side}${isL ? "L" : "Ksh"}` as
      "topKsh" | "topL" | "bottomKsh" | "bottomL";
    n[field] = v;
    n.uncertain = n.uncertain.filter((f) => f !== field);
    applied.push(
      `No.${n.no} ${side === "top" ? "Top" : "Bottom"}${isL ? " litres" : ""} ${fmt(v)}`,
    );
  };

  /** "61,262,410.25 - 402,370.40 - 16th Night Top": shillings and litres. */
  const setReadings = (
    n: NozzleLine,
    values: number[],
    side: "top" | "bottom",
  ) => {
    const real = values.map(Math.abs).filter((x) => x >= 100);
    if (real.length < 2) for (const x of real) setReading(n, x, side);
    else {
      setReading(n, Math.max(real[0], real[1]), side, "Ksh");
      setReading(n, Math.min(real[0], real[1]), side, "L");
    }
  };

  let lessTyped = false;
  let cashTyped = false;
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .flatMap((l) =>
      // "Petrol-8,100. Diesel-7,150." and "Petrol 8,100 / Diesel 7,150"
      l.split(/(?<=[\d,.]{2}\d)\s*(?:\/|\.(?=\s|$)|;)\s*(?=[A-Za-z]|$)/),
    )
    .map((l) =>
      l
        .replace(/[*_`"“”()]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .map((l) => joinGroups(l.replace(/^[-•]\s*/, "")))
    .filter(Boolean);
  const priced = /\bprice/i.test(text);

  for (const line of lines) {
    if (/^totals$/i.test(line)) summary = true;
    if (summary) {
      // "Previous 30th Night: Petrol 8,400, Diesel 7,300", "Delivered: ..."
      if (/^(previous|delivered)\b/i.test(line))
        for (const m of line.matchAll(
          /(petrol|diesel)\W*([\d,]+(?:\.\d+)?)/gi,
        )) {
          const litres = Number(m[2].replace(/,/g, ""));
          if (litres > 0) {
            const dip = (draft.dips[m[1].toLowerCase()] ??= {
              closing: null,
              delivered: 0,
            });
            if (/^d/i.test(line)) dip.delivered = litres;
            else dip.opening = litres;
          }
        }
      continue;
    }
    if (/^-{3,}$|^cash check|\bnozzles\b/i.test(line)) report = true;
    if (parseShiftName(line) || !/[a-z0-9]/i.test(line)) continue;
    const label = line.replace(/[:=].*$/, "");
    const v = value(line.replace(/^\D*/, ""));

    // "4 petrol: 1,217,461.87" or "No.2 Diesel" with the reading below.
    const named =
      /^(?:no\.?|nozzle|pump)?\s*#?\s*(\d{1,2})\s*[.):-]?\s*(petrol|diesel|pms|ago|kerosene)?\b(.*)$/i.exec(
        line,
      );
    if (named && (named[2] || /^(no|nozzle|pump)/i.test(line))) {
      const n = draft.nozzles.find(
        (x) =>
          x.no === nozzleNumber(named[1]) &&
          (!named[2] || x.fuel === readFuel(named[2])),
      );
      if (n) {
        nozzle = n;
        const rest = all(named[3]);
        const side = /bottom|opening/i.test(named[3]) ? "bottom" : "top";
        if (/test|return/i.test(named[3]) && rest.length) {
          n.testL = rest[0];
          applied.push(`No.${n.no} pump test ${fmt(rest[0])} L`);
        } else if (/not? count|don'?t count/i.test(named[3])) {
          n.countMovement = false;
          applied.push(`No.${n.no} movement not counted`);
        } else if (/count/i.test(named[3])) {
          n.countMovement = true;
          applied.push(`No.${n.no} movement counted`);
        } else setReadings(n, rest, side);
        continue;
      }
    }
    if (nozzle && /^(top|bottom|closing|opening)\b/i.test(line)) {
      const side = /^(bottom|opening)/i.test(line) ? "bottom" : "top";
      const values = all(line);
      if (values.length) {
        setReadings(nozzle, values, side);
        continue;
      }
    }

    if (nozzle && /^not listed in photo/i.test(line)) {
      if (nozzle.topKsh !== null && nozzle.topKsh === nozzle.lastKsh)
        Object.assign(nozzle, {
          topKsh: null,
          topL: null,
          bottomKsh: null,
          bottomL: null,
        });
      continue;
    }
    if (nozzle && /not included in|\bnot counted\b/i.test(line)) {
      nozzle.countMovement = false;
      continue;
    }
    // Poured back into the tank. The sales above it are without the test.
    const test = /^pump test\b\D*([\d,]+(?:\.\d+)?)/i.exec(line);
    if (nozzle && test) {
      nozzle.testL = Number(test[1].replace(/,/g, ""));
      nozzle.writtenKsh = null;
      nozzle.writtenL = null;
      continue;
    }
    // "Sales - 7,023.00 Ksh - 30.00 Litres" in the Nozzle Reading Format.
    if (nozzle && /^sales\b.*\bksh\b.*\blit/i.test(line)) {
      const [ksh, litres] = all(line.replace(/\s-\s/g, "  ")).map(Math.abs);
      if (ksh !== undefined && litres !== undefined)
        writtenSales(nozzle, ksh, litres);
      continue;
    }
    // The report's own sales check its readings.
    const sold = /^(ksh sales|litres)\b[^\d]*([\d,]+(?:\.\d+)?)$/i.exec(line);
    if (nozzle && sold) {
      const x = Number(sold[2].replace(/,/g, ""));
      if (x > 0) nozzle[/^k/i.test(sold[1]) ? "writtenKsh" : "writtenL"] = x;
      continue;
    }
    if (report) continue;

    const two = /^([\d,.]+)\s*[-–—]\s*([\d,.]+)$/.exec(line);
    if (two && all(line).length === 2) {
      const [a, b] = all(line).map(Math.abs);
      const open = typed[typed.length - 1];
      // The second line of a pair is the same meter a little earlier.
      if (
        open &&
        open.bottomKsh === null &&
        open.writtenKsh === null &&
        Math.abs(open.topL! - b) / open.topL! < 0.02
      ) {
        open.bottomKsh = a;
        open.bottomL = b;
      } else
        typed.push({
          number: null,
          fuel: null,
          topKsh: a,
          topL: b,
          bottomKsh: null,
          bottomL: null,
          writtenKsh: null,
          writtenL: null,
        });
      continue;
    }
    const waiting = typed[typed.length - 1];
    if (
      waiting &&
      waiting.writtenKsh === null &&
      v !== null &&
      /^=?>?\s*[\d,.]+$/.test(line)
    ) {
      waiting.writtenKsh = v;
      continue;
    }

    if (v === null) {
      if (!NOT_EXPENSE.test(line) && !/^(petrol|diesel)\b/i.test(line))
        ignored.push(line);
      continue;
    }

    const delivered = /offload|deliver|received/i.test(line);
    const fuelWord =
      /^(?:deep ?stick\W*|dip ?stick\W*|closing\W*|offload\w*\W*|deliver\w*\W*|received\W*)?(petrol|diesel|kerosene|p|d)\b/i.exec(
        label,
      );
    if (fuelWord) {
      const fuel = readFuel(fuelWord[1]);
      // A price list in the same message is not a dipstick.
      if (fuel && !(priced && v < 1000 && !Number.isInteger(v))) {
        setDip(fuel, v, delivered);
        continue;
      }
      if (fuel) continue;
    }

    if (/^total sales?\b|^sales?\s*total/i.test(line)) {
      draft.totalSales = v;
      applied.push(`Total sales ${fmt(v)}`);
      continue;
    }
    if (/^till\b/i.test(line)) {
      let values = all(line.split("=")[0].replace(/^till\W*/i, ""));
      // "62,000.00 (58,500 + 3,500)": the sum, then its parts.
      const partsSum = values.slice(1).reduce((x, y) => x + y, 0);
      if (values.length > 2 && Math.abs(values[0] - partsSum) < 0.01)
        values = values.slice(1);
      draft.tills = values.length > 1 && line.includes("+") ? values : [v];
      applied.push(`Till ${draft.tills.map(plainNumber).join(" + ")}`);
      continue;
    }
    if (/^cash\b/i.test(line) && !/^cash check/i.test(line)) {
      draft.cash = v;
      cashTyped = true;
      applied.push(`Cash ${fmt(v)}`);
      continue;
    }

    // A reading on its own: the nozzle is the one it is closest to.
    if (/^[\d,.\s]+$/.test(line) && v >= 10_000) {
      const near = draft.nozzles
        .map((n) => {
          const d = (ref: number | null) => (ref ? Math.abs(v - ref) / ref : 9);
          return {
            n,
            d: Math.min(d(n.topKsh ?? n.lastKsh), d(n.topL ?? n.lastL)),
          };
        })
        .sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 0.005) {
        setReading(near.n, v, "top");
        continue;
      }
      ignored.push(line);
      continue;
    }

    if (/^less\b/i.test(line)) {
      const old = draft.expenses.find((e) => key(e.name) === "less");
      // A corrected Less changes what is left of the same cash.
      if (old && draft.cash !== null && !cashTyped)
        draft.cash = r2(draft.cash + (old.amount ?? 0) - v);
      else lessTyped = true;
      if (old) old.amount = v;
      else draft.expenses.push({ name: LESS, amount: v });
      applied.push(`Less ${plainNumber(v)}`);
      continue;
    }
    if (NOT_EXPENSE.test(line)) continue;
    const expense = parseExpense(line);
    if (!expense) {
      ignored.push(line);
      continue;
    }
    const same = draft.expenses.findIndex(
      (e) => key(e.name) === key(expense.name),
    );
    if (/\b(remove|delete)\b/i.test(line) && same >= 0) {
      draft.expenses.splice(same, 1);
      applied.push(`Removed ${expense.name}`);
      continue;
    }
    if (same >= 0) draft.expenses[same] = expense;
    else draft.expenses.push(expense);
    applied.push(`${expense.name} ${plainNumber(expense.amount ?? 0)}`);
  }
  if (typed.length) {
    const { lines: placed, unplaced } = placeBlocks(draft.nozzles, typed);
    for (const n of placed) {
      if (n.topKsh === null && n.topL === null) continue;
      const i = draft.nozzles.findIndex((x) => x.id === n.id);
      draft.nozzles[i] = {
        ...n,
        testL: draft.nozzles[i].testL,
        countMovement: draft.nozzles[i].countMovement,
      };
      applied.push(`No.${n.no} ${fmt(n.topKsh ?? 0)}`);
    }
    draft.unplaced = [...draft.unplaced, ...unplaced];
  }
  if (lessTyped) {
    const settled = settleLess(draft);
    if (settled.note) applied.push(settled.note.replace(/\.$/, ""));
    return { draft: settled.draft, applied, ignored };
  }
  return { draft, applied, ignored };
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "V8 - 60 x 231.10 = 13,866", "Lunch - 200", "Boss: 1,745.5 is expense" */
export function parseExpense(line: string): DraftExpense | null {
  const times =
    /^(.*?)[\s:=–—-]*\(?\s*([\d,.]+)\s*(?:l|litres?)?\s*[x×*]\s*([\d,.]+)\)?\s*(?:[:=–—-]+\s*([\d,.]+))?/i.exec(
      line,
    );
  const n = (s: string | undefined) => {
    const x = Number((s || "").replace(/,/g, "").replace(/\.$/, ""));
    return s && Number.isFinite(x) ? x : null;
  };
  if (times && /[a-z]/i.test(times[1])) {
    const quantity = n(times[2]);
    const unitPrice = n(times[3]);
    if (quantity !== null && unitPrice !== null)
      return tidyExpense({
        name: times[1].trim(),
        amount: n(times[4]),
        quantity,
        unitPrice,
      });
  }
  const single =
    /^(.*?[a-z].*?)[\s:=–—-]+([\d,]+(?:\.\d+)?)\s*(?:\/=|ksh\.?|is\b.*|=.*)?$/i.exec(
      line,
    );
  if (!single) return null;
  const amount = n(single[2]);
  const name = single[1].replace(/[\s:=–—-]+$/, "").trim();
  return amount === null || !name ? null : { name, amount };
}
