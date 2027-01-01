/**
 * The station's five report formats, word for word as the owner uses them on
 * WhatsApp. `_x_` is italic and `*x*` bold there.
 */
import {
  fmt,
  monthReport,
  nextShift,
  plainNumber as plain,
  shiftBefore,
  title,
  type MonthReport,
  type NozzleResult,
  type ShiftDraft,
  type ShiftResult,
} from "@/react-app/lib/shift-close";

export type FormatName = "combined" | "sales" | "pump" | "nozzle" | "month";

export const FORMAT_LABELS: Record<FormatName, string> = {
  combined: "Combined Format",
  sales: "Sales Format",
  pump: "Pump Reading Format",
  nozzle: "Nozzle Reading Format",
  month: "Monthly Fuel Sales Report",
};

const RULE = "====================";

export function ordinal(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return `${day}th`;
  return `${day}${["th", "st", "nd", "rd"][day % 10] || "th"}`;
}

const parts = (key: string) => {
  const [date, shift] = key.split("_");
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d, shift };
};

export const monthName = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  return `${new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", {
    month: "long",
    timeZone: "UTC",
  })} ${y}`;
};

/** "30th December 2026 Day" */
export function longShift(key: string): string {
  const { d, shift } = parts(key);
  return `${ordinal(d)} ${monthName(key.slice(0, 7))} ${shift}`;
}

/** "29th Night" */
const shortShift = (key: string) => {
  const { d, shift } = parts(key);
  return `${ordinal(d)} ${shift}`;
};

/** "30 Day" */
const rowShift = (key: string) => {
  const { d, shift } = parts(key);
  return `${String(d).padStart(2, "0")} ${shift}`;
};

const slashDate = (key: string) => {
  const { y, m, d } = parts(key);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
};

const signed = (n: number) => `${n > 0 ? "+" : ""}${fmt(n)}`;
const pair = (ksh: number, l: number) => `${fmt(ksh)} - ${fmt(l)}`;

const expenseLines = (draft: ShiftDraft) =>
  draft.expenses.map((e) =>
    e.quantity && e.unitPrice
      ? `- ${e.name} - ${e.quantity} x ${fmt(e.unitPrice)} = ${plain(e.amount ?? 0)}`
      : `- ${e.name} - ${plain(e.amount ?? 0)}`,
  );

const tillText = (draft: ShiftDraft, r: ShiftResult) =>
  draft.tills.length > 1
    ? `${draft.tills.map(plain).join(" + ")} = ${plain(r.till)}`
    : plain(r.till);

const dipLines = (draft: ShiftDraft, r: ShiftResult) =>
  r.dips
    .filter((d) => d.closing !== null || d.fuel in draft.dips)
    .map(
      (d) =>
        `${title(d.fuel)}: ${d.closing === null ? "not taken" : plain(d.closing)}`,
    );

/* ------------------------------------------------------------------ */

export function salesFormat(draft: ShiftDraft, r: ShiftResult): string {
  return [
    longShift(r.key),
    RULE,
    ...dipLines(draft, r),
    RULE,
    `Total sales - ${plain(r.totalSales)}`,
    `Till - ${tillText(draft, r)}`,
    RULE,
    "Expenses:",
    ...(draft.expenses.length ? expenseLines(draft) : ["- None"]),
    RULE,
    `Cash - ${plain(r.cash)}`,
  ].join("\n");
}

/** What a nozzle is called in the Pump Reading Format. */
export const nozzleTitle = (n: Pick<NozzleResult, "no" | "fuel" | "name">) => {
  const name = (n.name || "").trim();
  if (!name || /^(no\.?\s*)?\d+$/i.test(name))
    return `Pump ${n.no} ${title(n.fuel)}`;
  const base = /^pump\b/i.test(name) ? name : `Pump ${name}`;
  return base.toLowerCase().includes(n.fuel)
    ? base
    : `${base} ${title(n.fuel)}`;
};

export function pumpFormat(r: ShiftResult): string {
  return [
    `${longShift(r.key)} - Pump Reading Format`,
    ...r.nozzles.flatMap((n) => [
      "",
      `_${nozzleTitle(n)}_`,
      pair(n.topKsh, n.topL),
      pair(n.bottomKsh, n.bottomL),
      `=> ${fmt(n.ksh)} Ksh - ${fmt(n.litres)} Litres`,
    ]),
  ].join("\n");
}

export function nozzleFormat(r: ShiftResult): string {
  const totals = Object.entries(r.byFuel).map(
    ([fuel, t]) => `${title(fuel)} ${fmt(t.ksh)} Ksh - ${fmt(t.litres)} Litres`,
  );
  return [
    `${longShift(r.key)} - Nozzle Reading Format`,
    ...r.nozzles.flatMap((n) => [
      "",
      `*No.${n.no} - ${n.fuel.toUpperCase()}*`,
      `- Top - ${pair(n.topKsh, n.topL)}`,
      `- Bottom - ${pair(n.bottomKsh, n.bottomL)}`,
      `- Sales - ${fmt(n.ksh)} Ksh - ${fmt(n.litres)} Litres`,
    ]),
    "",
    `Totals - ${[...totals, `Grand ${fmt(r.ksh)} Ksh - ${fmt(r.litres)} Litres`].join(" / ")}`,
  ].join("\n");
}

const cashIcon = { ok: "✅", warn: "⚠️", bad: "❌" } as const;

function nozzleBlock(n: NozzleResult): string[] {
  const uncounted = n.status === "reading_only";
  const counted = uncounted ? " counted" : "";
  const out = [
    "",
    `_${n.no}. ${n.fuel.toUpperCase()}_`,
    `- Top - ${pair(n.topKsh, n.topL)}`,
    `- Bottom - ${pair(n.bottomKsh, n.bottomL)}`,
    `- _Ksh Sales - ${fmt(n.ksh)}${counted}_`,
    `- _Litres - ${fmt(n.litres)}${counted}_`,
  ];
  if (uncounted && n.movedKsh > 0)
    out.push(
      `- _Reading movement ${fmt(n.movedKsh)} / ${fmt(n.movedL)} L not included in total_`,
    );
  if (n.status === "carried") out.push("- _Not listed in photo, assumed 0_");
  if (n.status === "sold" && n.bottomFromPrevious)
    out.push("- _Bottom not written, previous Top used_");
  if (n.status === "error") out.push("- _⚠️ Reading needs correction_");
  if (n.testL > 0)
    out.push(`- _Pump test ${fmt(n.testL)} L returned to tank, not sold_`);
  return out;
}

export function combinedFormat(
  draft: ShiftDraft,
  r: ShiftResult,
  opts: { history?: Record<string, any>; final: boolean },
): string {
  const sold = r.nozzles.filter((n) => n.ksh !== 0);
  const accounted = r.till + r.expenses + r.cash;
  const dips = r.dips;
  const prevKey = dips.find((d) => d.previousKey)?.previousKey;
  const lines = [
    `*${longShift(r.key)} — Combined Format${opts.final ? " — FINAL" : ""}*`,
    "",
    ...dipLines(draft, r),
    "",
    `Total sales - *${fmt(r.totalSales)}*`,
    `Till - *${fmt(r.till)}*${draft.tills.length > 1 ? ` _(${draft.tills.map(plain).join(" + ")})_` : ""}`,
    "",
    "Expenses:",
    ...expenseLines(draft),
    `- Total Expenses - *${fmt(r.expenses)}* _excluding Till_`,
    "",
    `Cash - *${fmt(r.cash)}*${r.cashWritten ? "" : " _(calculated, not written)_"}`,
    "",
    "_Cash Check:_",
    `- _Till ${fmt(r.till)} + Expenses ${fmt(r.expenses)} + Cash ${fmt(r.cash)} = ${fmt(accounted)}_`,
    `- _Total sales ${fmt(r.totalSales)}_`,
    `- _Difference: *${signed(r.cashDiff)} ${cashIcon[r.cashLevel]}*_`,
    "",
    "---",
    "",
    `_${slashDate(r.key)} ${parts(r.key).shift} — ${r.nozzles.length} Nozzles — All Included Even If 0_`,
    ...r.nozzles.flatMap(nozzleBlock),
    "",
    "Totals",
    ...Object.entries(r.byFuel).map(
      ([fuel, t]) =>
        `- _${title(fuel)} Total - ${fmt(t.ksh)} Ksh - ${fmt(t.litres)} Litres_`,
    ),
    `- _Grand Total - ${fmt(r.ksh)} Ksh - ${fmt(r.litres)} Litres_`,
    "",
    `_Sales check: ${sold.length ? sold.map((n) => fmt(n.ksh)).join(" + ") : "0.00"} = ${fmt(r.ksh)}${
      draft.totalSales === null
        ? ", no total written on the page"
        : Math.abs(r.salesDiff ?? 0) <= 1
          ? " ✅"
          : `, page says ${fmt(draft.totalSales)} ⚠️ difference ${signed(r.salesDiff!)}`
    }_`,
  ];

  if (dips.length) {
    const known = dips.filter((d) => d.sold !== null);
    const list = (value: (d: (typeof dips)[number]) => string) =>
      dips.map((d) => `${title(d.fuel)} *${value(d)}*`).join(", ");
    lines.push(
      "",
      "_DEEPSTICK VERIFICATION_",
      `- Previous ${shortShift(prevKey ?? shiftBefore(r.key))}: ${list((d) => (d.previous === null ? "not recorded" : plain(d.previous)))}`,
    );
    if (dips.some((d) => d.delivered > 0))
      lines.push(
        `- Delivered: ${dips
          .filter((d) => d.delivered > 0)
          .map((d) => `${title(d.fuel)} *+${plain(d.delivered)}*`)
          .join(", ")}`,
      );
    lines.push(
      `- Current ${shortShift(r.key)}: ${list((d) => (d.closing === null ? "not taken" : plain(d.closing)))}`,
    );
    if (known.length)
      lines.push(
        `- _Dipstick Sold: ${known.map((d) => `${title(d.fuel)} *${fmt(d.sold!)} L*`).join(", ")}_`,
        `- _Pump vs Dip: ${known
          .map(
            (d) =>
              `${title(d.fuel)} ${fmt(d.pump)} - ${fmt(d.sold!)} = *${signed(d.variance!)} ${Math.abs(d.variance!) <= 5 ? "✅" : "⚠️"}*`,
          )
          .join(", ")}_`,
      );
  }

  lines.push(
    "",
    `_Continuity Forward, ${shortShift(nextShift(r.key))} Bottom should equal these ${shortShift(r.key)} Tops:_`,
    ...r.nozzles.map((n) => `- No.${n.no}: ${pair(n.topKsh, n.topL)}`),
  );

  if (opts.history)
    lines.push(
      "",
      "---",
      "",
      ...monthlyTable(
        monthReport(opts.history, r.key.slice(0, 7), r.key),
        r.key,
      ),
    );
  lines.push(
    "",
    opts.final
      ? `${rowShift(r.key)} closed ✅`
      : `${rowShift(r.key)} not closed yet`,
  );
  return lines.join("\n");
}

/** The month so far, as it closes the Combined Format. */
function monthlyTable(m: MonthReport, key: string): string[] {
  const t = m.total;
  const other = t.otherKsh > 0;
  const next = nextShift(key);
  const row = (name: string, x: MonthReport["total"], b = "") =>
    [
      name,
      fmt(x.petrolKsh),
      fmt(x.dieselKsh),
      ...(other ? [fmt(x.otherKsh)] : []),
      fmt(x.ksh),
      fmt(x.petrolL),
      fmt(x.dieselL),
    ]
      .map((c) => `${b}${c}${b}`)
      .join(" | ");
  const { d, shift } = parts(key);
  const name = monthName(m.month).split(" ")[0];
  return [
    `*${monthName(m.month)} — Monthly Fuel Sales Report*`,
    `_01 to ${String(d).padStart(2, "0")} ${name} ${shift}, ${name} only_`,
    `Shift | Petrol Ksh | Diesel Ksh | ${other ? "Other Ksh | " : ""}Total Ksh | Petrol L | Diesel L`,
    ...m.rows.map((r) => row(rowShift(r.key), r)),
    row(`Total 01-${rowShift(key)}`, t, "*"),
    `- *Grand Total: ${fmt(t.ksh)} Ksh - ${fmt(t.petrolL + t.dieselL + t.otherL)} L*`,
    `- *Missing shifts up to ${rowShift(key)}: ${m.missing.length ? listShifts(m.missing) : "None"}*`,
    ...(next.startsWith(m.month) ? [`- *Pending: ${rowShift(next)}*`] : []),
  ];
}

/** "01 Day to 06 Night, 07 Night" */
export function listShifts(keys: string[]): string {
  const runs: string[][] = [];
  for (const k of keys) {
    const run = runs[runs.length - 1];
    if (run && nextShift(run[run.length - 1]) === k) run.push(k);
    else runs.push([k]);
  }
  return runs
    .map((r) =>
      r.length > 2
        ? `${rowShift(r[0])} to ${rowShift(r[r.length - 1])}`
        : r.map(rowShift).join(", "),
    )
    .join(", ");
}

const share = (part: number, whole: number) =>
  whole ? `${((part / whole) * 100).toFixed(2)}% of Total Revenue` : "0.00%";

export function monthHead(m: MonthReport, station: string): string[] {
  const { y, m: mo } = parts(`${m.month}-01_Day`);
  const last = m.through ?? `${m.month}-01_Day`;
  const lastShift = parts(last);
  return [
    station.toUpperCase(),
    "Fuel Sales & Shift Reconciliation Ledger",
    `Period Covered: 01 ${monthName(m.month)} (Day) – ${String(lastShift.d).padStart(2, "0")} ${monthName(`${y}-${String(mo).padStart(2, "0")}`)} (${lastShift.shift}) | ${m.rows.length} Shift${m.rows.length === 1 ? "" : "s"} | Status: ${
      m.missing.length
        ? `${m.missing.length} shift${m.missing.length === 1 ? "" : "s"} missing`
        : m.complete
          ? "Verified ✓"
          : "Month in progress"
    }`,
  ];
}

export function monthFormat(m: MonthReport, station: string): string {
  const t = m.total;
  const other = t.otherKsh > 0;
  const cells = (a: Array<string | null>) =>
    a.filter((x): x is string => x !== null).join("\t");
  const money = (x: MonthReport["total"]) =>
    cells([
      fmt(x.petrolKsh),
      fmt(x.dieselKsh),
      other ? fmt(x.otherKsh) : null,
      fmt(x.ksh),
      fmt(x.petrolL),
      fmt(x.dieselL),
    ]);
  return [
    ...monthHead(m, station),
    "",
    "*TOTAL PETROL SALES*",
    `${fmt(t.petrolKsh)} Ksh - ${fmt(t.petrolL)} Litres`,
    share(t.petrolKsh, t.ksh),
    "",
    "*TOTAL DIESEL SALES*",
    `${fmt(t.dieselKsh)} Ksh - ${fmt(t.dieselL)} Litres`,
    share(t.dieselKsh, t.ksh),
    "",
    "*GRAND TOTAL REVENUE*",
    `${fmt(t.ksh)} Ksh`,
    `${m.rows.length} Shift${m.rows.length === 1 ? "" : "s"} Reconciled`,
    "",
    cells([
      "Shift",
      "Petrol Ksh",
      "Diesel Ksh",
      other ? "Other Ksh" : null,
      "Total Ksh",
      "Petrol L",
      "Diesel L",
    ]),
    ...m.rows.map((r) => `${rowShift(r.key)}\t${money(r)}`),
    `Total\t${money(t)}`,
    ...(m.missing.length
      ? ["", `Missing shifts in record: ${listShifts(m.missing)}`]
      : []),
  ].join("\n");
}

export { rowShift, slashDate };
