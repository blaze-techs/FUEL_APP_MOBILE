/** Invented station and figures: no real readings belong in this repository. */
import { describe, expect, it } from "vitest";
import {
  figuresOf,
  planBatch,
  splitBatch,
  withSavedMoney,
} from "@/react-app/lib/shift-batch";
import {
  addNozzle,
  closeShift,
  emptyDraft,
  monthReport,
  shiftRecord,
  stationNozzles,
  totalsRecord,
  type ShiftDraft,
} from "@/react-app/lib/shift-close";
import {
  combinedFormat,
  monthFormat,
  nozzleFormat,
  pumpFormat,
  salesFormat,
} from "@/react-app/lib/shift-formats";
import { shiftFuelTotals } from "@/react-app/lib/shift-totals";

const at = "2026-03-10T08:00:00.000Z";
const opts = { by: "Tester", at };

const station = [
  { no: 1, fuel: "petrol", lastKsh: 5_000_000, lastL: 25_000 },
  { no: 2, fuel: "diesel", lastKsh: 9_000_000, lastL: 50_000 },
  { no: 3, fuel: "petrol", lastKsh: 2_000_000, lastL: 11_000 },
].map((n) => ({
  ...n,
  id: `N${n.no}`,
  name: `No.${n.no}`,
  lastKey: null,
}));

/** Close a shift in which each nozzle sold these litres (200 and 190 Ksh). */
function close(
  history: Record<string, any>,
  key: string,
  litres: number[],
  change: (d: ShiftDraft) => void = () => {},
) {
  const [date, shift] = key.split("_") as [string, "Day" | "Night"];
  const before = stationNozzles(history, key);
  const draft = (before.length ? before : station).reduce(
    addNozzle,
    emptyDraft(date, shift, []),
  );
  draft.nozzles.forEach((n, i) => {
    const price = n.fuel === "petrol" ? 200 : 190;
    n.bottomKsh = n.lastKsh;
    n.bottomL = n.lastL;
    n.topKsh = n.lastKsh! + litres[i] * price;
    n.topL = n.lastL! + litres[i];
  });
  draft.tills = [10_000, 2_500];
  draft.expenses = [
    { name: "Lunch", amount: 300 },
    { name: "Lunch", amount: 250 },
    { name: "Van", quantity: 20, unitPrice: 200.5, amount: 4_010 },
  ];
  draft.dips = {
    petrol: { closing: 8_000, delivered: 0 },
    diesel: { closing: 7_000, delivered: 0 },
  };
  change(draft);
  const result = closeShift(draft, { history });
  const record = shiftRecord(draft, result, { ...opts, prices: {} });
  return { draft, result, record, history: { ...history, [key]: record } };
}

const A = "2026-03-01_Day";
const B = "2026-03-01_Night";
const a = close({}, A, [100, 200, 50]);
const b = close(a.history, B, [80.5, 120, 0]);
const text = {
  combinedA: combinedFormat(a.draft, a.result, { final: true }),
  combinedB: combinedFormat(b.draft, b.result, {
    final: true,
    history: b.history,
  }),
  salesA: salesFormat(a.draft, a.result),
  pumpA: pumpFormat(a.result),
  nozzleA: nozzleFormat(a.result),
  nozzleB: nozzleFormat(b.result),
  month: monthFormat(monthReport(b.history, "2026-03"), "Demo Station"),
};
const plan = (
  input: string,
  history: Record<string, any> = {},
  more: Partial<Parameters<typeof planBatch>[1]> = {},
) => planBatch(splitBatch(input), { history, ...opts, ...more });
const readings = (r: any) =>
  Object.fromEntries(
    [...figuresOf(r)].filter(([k]) => /No\.|Ksh|litres|sales/.test(k)),
  );

describe("batch of reports", () => {
  it("reads back every figure of a Combined Format", () => {
    const { items } = plan(text.combinedA);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: A, status: "new", errors: [] });
    expect(figuresOf(items[0].record)).toEqual(figuresOf(a.record));
    expect(items[0].record.expenses).toEqual(a.record.expenses);
    expect(items[0].record.tillBreakdown).toEqual([10_000, 2_500]);
  });

  it("reads back the Pump and the Nozzle Reading Format", () => {
    for (const t of [text.pumpA, text.nozzleA]) {
      const { items } = plan(t);
      expect(items[0].errors).toEqual([]);
      expect(readings(items[0].record)).toEqual(readings(a.record));
    }
  });

  it("puts the formats of one shift together", () => {
    const { items } = plan([text.pumpA, text.salesA].join("\n\n"));
    expect(items).toHaveLength(1);
    expect(items[0].from).toEqual(["Pump Reading Format", "Sales Format"]);
    expect(figuresOf(items[0].record)).toEqual(figuresOf(a.record));
    expect(items[0].warnings).toEqual([]);
  });

  it("takes all five formats in any order, oldest shift first", () => {
    const { items, problems } = plan(
      [
        text.month,
        text.combinedB,
        text.salesA,
        text.nozzleA,
        text.nozzleB,
        text.pumpA,
        text.combinedA,
      ].join("\n\n"),
    );
    expect(problems).toEqual([]);
    expect(items.map((i) => i.key)).toEqual([A, B]);
    expect(items.map((i) => i.status)).toEqual(["new", "new"]);
    expect(items.flatMap((i) => i.warnings)).toEqual([]);
    expect(readings(items[0].record)).toEqual(readings(a.record));
    expect(readings(items[1].record)).toEqual(readings(b.record));
    expect(items[1].record.date).toBe("2026-03-01");
  });

  it("reads a WhatsApp export and ignores the chat in it", () => {
    const chat = [
      "[01/03/2026, 21:14:03] Demo Name: " + text.combinedA,
      "[01/03/2026, 21:15:00] Demo Name: good",
      "01/03/2026, 21:16 - Other Name: " + text.nozzleB,
      "01/03/2026, 21:17 - Other Name: <Media omitted>",
      "01/03/2026, 21:18 - Other Name: call me on 0700 000 000",
    ].join("\n");
    const { items, problems } = plan(chat);
    expect(problems).toEqual([]);
    expect(items.map((i) => i.key)).toEqual([A, B]);
    expect(readings(items[1].record)).toEqual(readings(b.record));
  });

  it("fills shifts from a monthly report", () => {
    const { items } = plan(text.month);
    expect(items.map((i) => [i.key, i.kind, i.total])).toEqual([
      [A, "totals", a.result.ksh],
      [B, "totals", b.result.ksh],
    ]);
    expect(shiftFuelTotals(items[0].record).petrol).toMatchObject({
      amount: 30_000,
      litres: 150,
    });
  });

  it("asks for the month of a table that does not say it", () => {
    const table =
      "01 Day, 100.00, 200.00, 300.00, 0.50, 1.00\n01 Night, 200.00, 200.00, 400.00, 1.00, 1.00";
    expect(plan(table)).toMatchObject({ items: [], needsMonth: true });
    expect(plan(table, {}, { month: "2026-02" }).items[0].key).toBe(
      "2026-02-01_Day",
    );
  });

  it("recognises what is already saved", () => {
    const all = Object.values(text).join("\n\n");
    const { items } = plan(all, b.history);
    expect(items.map((i) => [i.status, i.choice])).toEqual([
      ["same", "saved"],
      ["same", "saved"],
    ]);
  });

  it("keeps the saved shift unless the new one is chosen", () => {
    const other = close({}, A, [100, 200, 70], (d) => {
      d.tills = [9_000];
    });
    const report = combinedFormat(other.draft, other.result, { final: true });
    const saved = {
      ...b.history,
      [A]: { ...a.record, posSales: { byTypeAmount: { Diesel: 5 } } },
    };
    const first = plan(report, saved).items[0];
    expect(first).toMatchObject({ status: "different", choice: "saved" });
    expect(first.differences).toContainEqual({
      label: "Till",
      saved: 12_500,
      next: 9_000,
    });
    const next = plan(report, saved, { choices: { [A]: "new" } }).items[0];
    expect(next.choice).toBe("new");
    expect(next.record.posSales).toEqual({ byTypeAmount: { Diesel: 5 } });
    expect(next.record.shiftClose.audit[0].reason).toBe("Batch entry");
  });

  it("replaces only what a format contains", () => {
    const { items } = plan(
      text.salesA.replace("10,000 + 2,500 = 12,500", "11,000"),
      b.history,
      { choices: { [A]: "new" } },
    );
    expect(items[0].differences.map((d) => d.label)).toEqual(["Till"]);
    expect(readings(items[0].record)).toEqual(readings(a.record));
  });

  it("never saves a Sales Format alone as a shift that sold nothing", () => {
    const { items } = plan(text.salesA);
    expect(items[0]).toMatchObject({
      kind: "sales",
      status: "new",
      total: a.result.totalSales,
    });
    const record = items[0].record;
    expect(record).toMatchObject({ totalsOnly: true, tillPayment: 12_500 });
    // Its readings come later: the till and the expenses are still there.
    const later = plan(
      text.pumpA,
      { [A]: record },
      { choices: { [A]: "new" } },
    );
    expect(later.items[0].record.tillPayment).toBe(12_500);
    expect(later.items[0].record.expenses).toEqual(a.record.expenses);
    expect(readings(later.items[0].record)).toEqual(readings(a.record));
    expect(later.items[0].record.totalsOnly).toBeUndefined();
    expect(
      withSavedMoney(emptyDraft("2026-03-01", "Day", []), record).totalSales,
    ).toBe(a.result.totalSales);
  });

  it("splits a Sales Format by fuel with the monthly table", () => {
    const { items } = plan(`${text.salesA}\n\n${text.month}`);
    expect(items[0].kind).toBe("sales");
    expect(shiftFuelTotals(items[0].record)).toMatchObject({
      petrol: { amount: 30_000 },
      diesel: { amount: 38_000 },
    });
    expect(items[0].warnings).toEqual([]);
  });

  it("warns before totals replace saved readings", () => {
    const row = {
      key: A,
      petrolKsh: 31_000,
      dieselKsh: 38_000,
      petrolL: 155,
      dieselL: 200,
    };
    const month = monthFormat(
      monthReport({ [A]: totalsRecord(row, at) }, "2026-03"),
      "Demo",
    );
    const { items } = plan(month, a.history);
    expect(items[0]).toMatchObject({ status: "different", choice: "saved" });
    expect(items[0].warnings[0]).toMatch(/removes the saved readings/);
  });

  it("keeps pump tests, deliveries and uncounted movement", () => {
    const t = close(a.history, B, [80, 120, 30], (d) => {
      d.nozzles[0].testL = 20;
      d.nozzles[2].countMovement = false;
      d.dips.petrol.delivered = 5_000;
    });
    for (const report of [
      combinedFormat(t.draft, t.result, { final: true }),
      nozzleFormat(t.result),
      pumpFormat(t.result),
    ]) {
      const item = plan(report, a.history).items[0];
      expect(item.errors).toEqual([]);
      expect(readings(item.record)).toEqual(readings(t.record));
    }
    const combined = plan(
      combinedFormat(t.draft, t.result, { final: true }),
      a.history,
    ).items[0];
    expect(combined.record.shiftClose.dips.petrol.delivered).toBe(5_000);
  });

  it("says when two versions or two formats disagree", () => {
    const wrong = text.combinedA.replace("Till - *12,500.00*", "Till - *1.00*");
    expect(plan(`${wrong}\n\n${text.combinedA}`).items[0].warnings).toEqual([
      expect.stringMatching(/two different versions/),
    ]);
    const sales = text.salesA.replace("10,000 + 2,500 = 12,500", "11,000");
    expect(plan(`${sales}\n\n${text.combinedA}`).items[0].warnings).toEqual([
      expect.stringMatching(/^Till is 11,000.00 in Sales Format/),
    ]);
  });

  it("checks the readings against the report's own total", () => {
    const broken = text.nozzleA.replace(/Grand [\d,.]+/, "Grand 99,999.00");
    expect(plan(broken).items[0].warnings.join()).toMatch(/Grand Total is/);
  });

  it("does not save a shift with a mistake in it", () => {
    const broken = text.pumpA.replace("5,020,000.00", "4,020,000.00");
    const item = plan(broken, {
      "2026-02-28_Night": close({}, "2026-02-28_Night", [0, 0, 0]).record,
    }).items[0];
    expect(item.status).toBe("blocked");
    expect(item.choice).toBe("saved");
  });

  it("names a report without a date instead of guessing", () => {
    const { items, problems } = plan(
      text.nozzleA.split("\n").slice(1).join("\n"),
    );
    expect(items).toEqual([]);
    expect(problems[0]).toMatch(/has no date/);
  });

  it("takes a till sale on the same shift as not logged yet", () => {
    const pos = {
      date: "2026-03-01",
      shift: "Day",
      pmsPumps: [],
      agoPumps: [],
      posSales: { byTypeAmount: { Diesel: 100 }, byTypeLitres: { Diesel: 1 } },
      expenses: [],
    };
    const item = plan(text.combinedA, { [A]: pos }).items[0];
    expect(item.status).toBe("new");
    expect(item.record.posSales).toEqual(pos.posSales);
  });

  it("handles a year of reports quickly", () => {
    const many: string[] = [];
    let history: Record<string, any> = {};
    for (let d = 1; d <= 28; d++)
      for (const s of ["Day", "Night"]) {
        const x = close(history, `2026-04-${String(d).padStart(2, "0")}_${s}`, [
          10 + d,
          20,
          5,
        ]);
        history = x.history;
        many.push(combinedFormat(x.draft, x.result, { final: true, history }));
      }
    const start = performance.now();
    const { items } = plan(many.join("\n\n"));
    expect(items).toHaveLength(56);
    expect(items.flatMap((i) => [...i.errors, ...i.warnings])).toEqual([]);
    for (const i of items)
      expect(readings(i.record)).toEqual(readings(history[i.key]));
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});
