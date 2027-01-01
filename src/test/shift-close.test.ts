import { describe, expect, it } from "vitest";
import { normalizeNotebook } from "@/react-app/lib/gemini-vision-ocr";
import {
  closeShift,
  draftFromPages,
  draftFromRecord,
  emptyDraft,
  isFinalised,
  addNozzle,
  areDifferentShifts,
  nozzlesFromPage,
  shiftWithTops,
  completeReading,
  mergeRead,
  placeBlocks,
  monthReport,
  shiftRecord,
  skippedShifts,
  stationNozzles,
  totalsRecord,
  type PageReading,
} from "@/react-app/lib/shift-close";
import {
  combinedFormat,
  listShifts,
  monthFormat,
  nozzleFormat,
  pumpFormat,
  salesFormat,
} from "@/react-app/lib/shift-formats";
import {
  applyMessage,
  nozzlesFromText,
  nozzlesToStart,
  parseExpense,
  parseMonthTable,
  parseShiftName,
} from "@/react-app/lib/shift-message";
import { openShift } from "@/react-app/context/FuelContext";
import { shiftTotals } from "@/react-app/lib/shift-totals";
import { readFileSync } from "node:fs";

const row = (no: number, ksh: number, l: number) => ({
  id: `N-${no}`,
  name: `No.${no}`,
  nozzleNo: no,
  openingKsh: ksh,
  closingKsh: ksh,
  openingL: l,
  closingL: l,
  salesKsh: 0,
  salesL: 0,
});

/** 29 December Night, as saved. */
const HISTORY: Record<string, any> = {
  "2026-12-29_Night": {
    date: "2026-12-29",
    shift: "Night",
    pmsPumps: [
      row(1, 61204110.25, 402118.4),
      row(4, 133050200.4, 870115.3),
      row(6, 27440905.35, 188310.75),
      row(7, 190880640.9, 1240505.6),
    ],
    agoPumps: [
      row(2, 148330500.1, 911420.15),
      row(3, 45610330.7, 318220.05),
      row(5, 39720115.2, 290640.8),
    ],
    pmsTankClosing: 8400,
    agoTankClosing: 7300,
  },
};

/** What the reader returns for the notebook page of 30 December Day. */
const PAGE = {
  date: null,
  shift: null,
  nozzles: [
    [133069700.4, 870199.62, 133050200.4, 870115.3, 19500.02],
    [148376700.1, 911620.15, 148330500.1, 911420.15, 46200],
    [61262410.25, 402370.4, 61204110.25, 402118.4, 58300],
    [45610330.7, 318220.05, null, null, null],
    [39720161.4, 290641, null, null, null],
  ].map(([a, b, c, d, e]) => ({
    nozzle: null,
    fuel: null,
    top_money: a,
    top_litres: b,
    bottom_money: c,
    bottom_litres: d,
    written_sales: e,
    written_litres: null,
    uncertain: [],
  })),
  written_total_sales: 124000.02,
  till_amounts: [81400.5],
  cash: 41850.17,
  expenses: [
    { name: "Lunch", amount: 200, quantity: null, unit_price: null },
    { name: "Salon", amount: 350, quantity: null, unit_price: null },
    { name: "Bank Deposit", amount: 200, quantity: null, unit_price: null },
  ],
  dipstick_petrol: null,
  dipstick_diesel: null,
  uncertain_fields: [],
};

const KEY = "2026-12-30_Day";
const nozzles = () => stationNozzles(HISTORY, KEY);
const read = (over: object = {}): PageReading =>
  normalizeNotebook({ ...PAGE, ...over });
const page30 = () => {
  const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [read()]);
  return applyMessage(draft, "Deepstick. Petrol-8,100. Diesel-7,150.").draft;
};
const close = (d = page30(), history = HISTORY) => closeShift(d, { history });

describe("the 30 December page", () => {
  it("puts unlabelled readings on the right nozzles", () => {
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [read()]);
    expect(draft.unplaced).toEqual([]);
    expect(
      draft.nozzles.map((n) => [n.no, n.fuel, n.topKsh, n.bottomKsh]),
    ).toEqual([
      [1, "petrol", 61262410.25, 61204110.25],
      [2, "diesel", 148376700.1, 148330500.1],
      [3, "diesel", 45610330.7, null],
      [4, "petrol", 133069700.4, 133050200.4],
      [5, "diesel", 39720161.4, null],
      [6, "petrol", null, null],
      [7, "petrol", null, null],
    ]);
  });

  it("gives the totals the owner has in the book", () => {
    const r = close();
    expect(r.byFuel.petrol).toEqual({ ksh: 77800.02, litres: 336.32 });
    expect(r.byFuel.diesel).toEqual({ ksh: 46200, litres: 200 });
    expect(r.ksh).toBe(124000.02);
    expect(r.litres).toBe(536.32);
    expect([r.till, r.expenses, r.cash]).toEqual([81400.5, 750, 41850.17]);
    expect(r.cashDiff).toBe(0.65);
    expect(r.cashLevel).toBe("ok");
    expect(r.dips.map((d) => [d.fuel, d.sold, d.variance])).toEqual([
      ["petrol", 300, 36.32],
      ["diesel", 150, 50],
    ]);
    expect(r.canFinalise).toBe(true);
  });

  it("lists all seven nozzles and keeps the unlisted ones where they were", () => {
    const r = close();
    expect(r.nozzles.map((n) => n.status)).toEqual([
      "sold",
      "sold",
      "carried",
      "sold",
      "reading_only",
      "carried",
      "carried",
    ]);
    expect(r.nozzles[6]).toMatchObject({ topKsh: 190880640.9, ksh: 0 });
  });

  it("asks about the reading that moved without a sale, and counts it on yes", () => {
    const ask = close().flags.filter((f) => f.level === "ask");
    expect(ask).toHaveLength(1);
    expect(ask[0].text).toContain("46.20 Ksh / 0.20 L");
    const yes = applyMessage(page30(), "No.5 count").draft;
    expect(close(yes).byFuel.diesel.ksh).toBe(46246.2);
    const no = applyMessage(page30(), "No.5 not counted").draft;
    expect(close(no).flags.some((f) => f.level === "ask")).toBe(false);
  });

  it("writes the Combined Format", () => {
    const d = page30();
    const r = close(d);
    const saved = {
      ...HISTORY,
      [KEY]: shiftRecord(d, r, { by: "Test", at: "2026-12-30T18:35:00Z" }),
    };
    const text = combinedFormat(d, r, { history: saved, final: true });
    for (const line of [
      "*30th December 2026 Day — Combined Format — FINAL*",
      "Petrol: 8,100",
      "Diesel: 7,150",
      "Total sales - *124,000.02*",
      "Till - *81,400.50*",
      "- Bank Deposit - 200",
      "- Total Expenses - *750.00* _excluding Till_",
      "Cash - *41,850.17*",
      "- _Till 81,400.50 + Expenses 750.00 + Cash 41,850.17 = 124,000.67_",
      "- _Difference: *+0.65 ✅*_",
      "_30/12/2026 Day — 7 Nozzles — All Included Even If 0_",
      "- Top - 61,262,410.25 - 402,370.40",
      "- _Ksh Sales - 58,300.00_",
      "- _Reading movement 46.20 / 0.20 L not included in total_",
      "- _Petrol Total - 77,800.02 Ksh - 336.32 Litres_",
      "- _Grand Total - 124,000.02 Ksh - 536.32 Litres_",
      "- Previous 29th Night: Petrol *8,400*, Diesel *7,300*",
      "- Current 30th Day: Petrol *8,100*, Diesel *7,150*",
      "- _Dipstick Sold: Petrol *300.00 L*, Diesel *150.00 L*_",
      "- _Pump vs Dip: Petrol 336.32 - 300.00 = *+36.32 ⚠️*, Diesel 200.00 - 150.00 = *+50.00 ⚠️*_",
      "*December 2026 — Monthly Fuel Sales Report*",
      "30 Day | 77,800.02 | 46,200.00 | 124,000.02 | 336.32 | 200.00",
      "- *Missing shifts up to 30 Day: 01 Day to 29 Night*",
      "- *Pending: 30 Night*",
      "_Continuity Forward, 30th Night Bottom should equal these 30th Day Tops:_",
      "- No.7: 190,880,640.90 - 1,240,505.60",
      "30 Day closed ✅",
    ])
      expect(text.split("\n")).toContain(line);
    expect(text).toContain("124,000.02 ✅_");
  });

  it("writes the Sales, Pump and Nozzle formats", () => {
    const d = page30();
    const r = close(d);
    expect(salesFormat(d, r)).toBe(
      [
        "30th December 2026 Day",
        "====================",
        "Petrol: 8,100",
        "Diesel: 7,150",
        "====================",
        "Total sales - 124,000.02",
        "Till - 81,400.50",
        "====================",
        "Expenses:",
        "- Lunch - 200",
        "- Salon - 350",
        "- Bank Deposit - 200",
        "====================",
        "Cash - 41,850.17",
      ].join("\n"),
    );
    expect(pumpFormat(r)).toContain(
      "_Pump 1 Petrol_\n61,262,410.25 - 402,370.40\n61,204,110.25 - 402,118.40\n=> 58,300.00 Ksh - 252.00 Litres",
    );
    expect(nozzleFormat(r)).toContain(
      "*No.2 - DIESEL*\n- Top - 148,376,700.10 - 911,620.15",
    );
  });
});

describe("a page photographed with its edge cut off", () => {
  // First digits missing: 1|33…, 6|1… with a zero after it, 1|48….
  const cut = () =>
    read({
      nozzles: [
        [33069700.4, 870199.62, 33050200.4, 870115.3, 19500.02],
        [1262410.25, 402370.4, 1204110.25, 402118.4, 58300],
        [48376700.1, 911620.15, 48330500.1, 911420.15, 46200],
      ].map(([a, b, c, d, e]) => ({
        top_money: a,
        top_litres: b,
        bottom_money: c,
        bottom_litres: d,
        written_sales: e,
        uncertain: ["top_money"],
      })),
    });
  it("completes the readings from the last shift and says so", () => {
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [cut()]);
    expect(draft.unplaced).toEqual([]);
    const r = close(draft);
    expect(r.ksh).toBe(124000.02);
    expect(r.nozzles[0].topKsh).toBe(61262410.25);
    expect(r.nozzles[1].topKsh).toBe(148376700.1);
    expect(r.nozzles[3].bottomKsh).toBe(133050200.4);
    expect(draft.nozzles[0].uncertain).toEqual([]);
    expect(r.flags.filter((f) => /cut off/.test(f.text))).toHaveLength(3);
    expect(r.canFinalise).toBe(true);
  });
  it("is not fooled when the cut leaves less shillings than litres", () => {
    // 60,204,110.25 read as 204,110.25, below its litres.
    const n = [{ ...nozzles()[0], lastKsh: 60154110.25, lastL: 402154.2 }];
    const { lines } = placeBlocks(n, [
      {
        number: null,
        fuel: null,
        topKsh: 204110.25,
        topL: 402370.4,
        bottomKsh: 154110.25,
        bottomL: 402154.2,
        writtenKsh: 50000,
        writtenL: null,
      },
    ]);
    expect(lines[0]).toMatchObject({
      topKsh: 60204110.25,
      topL: 402370.4,
      bottomKsh: 60154110.25,
    });
  });
  it("never invents digits for a reading that fits nothing", () => {
    expect(completeReading(1012345.67, 61204110.25)).toBe(1012345.67);
    expect(completeReading(9204110.25, 61204110.25)).toBe(9204110.25);
    expect(completeReading(null, 61204110.25)).toBeNull();
  });
  it("reads the page typed as it stands, with spaces and no nozzle numbers", () => {
    const { draft, ignored } = applyMessage(
      emptyDraft("2026-12-30", "Day", nozzles()),
      [
        "33 069 700.40 - 870199.62",
        "33 050 200.40 - 870115.30",
        "19,500.02",
        "61 262 410.25 - 402370.40",
        "61 204 110.25 - 402118.40",
        "58,300",
        "48 376 700.10 - 911620.15",
        "48 330 500.10 - 911420.15",
        "46,200",
        "Total sales = 124,000.02",
        "Expenses",
        "- Lunch - 200",
        "- Till - 50,000 + 3500",
        "- Cash - 70,300",
      ].join("\n"),
    );
    expect(ignored).toEqual([]);
    const r = close(draft);
    expect(r.ksh).toBe(124000.02);
    expect(draft.tills).toEqual([50000, 3500]);
    expect(r.cashDiff).toBe(-0.02);
    expect(draft.expenses).toEqual([{ name: "Lunch", amount: 200 }]);
  });
});

describe("what real pages do", () => {
  const sheet = (over: object) =>
    draftFromPages("2026-12-30", "Day", nozzles(), [read(over)]);
  // Total 124,000.02, till 81,400.50, expenses 750: 41,849.52 in cash.
  const money = { cash: undefined, less: 9849.52 };
  it("understands Cash, Less, Cash", () => {
    const { draft } = sheet({ ...money, cash_amounts: [41849.52, 32000] });
    expect(draft.expenses.at(-1)).toEqual({ name: "Less", amount: 9849.52 });
    expect(draft.cash).toBe(32000);
    expect(close(draft).cashDiff).toBe(0);
  });
  it("takes Less off when only the cash before it is written", () => {
    const { draft, conflicts } = sheet({ ...money, cash_amounts: [41849.52] });
    expect(draft.cash).toBe(32000);
    expect(conflicts[0]).toContain("before Less");
  });
  it("leaves the cash alone when Less was already taken off", () => {
    const { draft, conflicts } = sheet({ ...money, cash_amounts: [32000] });
    expect(draft.cash).toBe(32000);
    expect(conflicts).toEqual([]);
  });
  it("changes the cash that is left when Less is corrected", () => {
    const { draft } = sheet({ ...money, cash_amounts: [32000] });
    const fixed = applyMessage(draft, "Less 10,849.52").draft;
    expect(fixed.cash).toBe(31000);
    expect(close(fixed).cashDiff).toBe(0);
  });
  it("makes the nozzles from the very first page", () => {
    const first = read();
    first.blocks[0].number = "Pump A Petrol";
    first.blocks[1].fuel = "Diesel";
    const made = nozzlesFromPage([first], "petrol");
    expect(made.nozzles.map((n) => [n.no, n.fuel])).toEqual([
      [1, "petrol"],
      [2, "diesel"],
      [3, "petrol"],
      [4, "petrol"],
      [5, "petrol"],
    ]);
    const { draft } = draftFromPages("2026-12-30", "Day", made.nozzles, [
      { ...first, blocks: made.blocks },
    ]);
    expect(draft.unplaced).toEqual([]);
    expect(closeShift(draft, { history: {} }).byFuel.diesel.ksh).toBe(46200);
  });
  it("sees that two photos are two shifts, and that two copies are not", () => {
    const later = read();
    later.blocks = later.blocks.map((b) => ({
      ...b,
      topKsh: b.topKsh! + 9000,
      topL: b.topL! + 39,
    }));
    expect(areDifferentShifts([read(), later])).toBe(true);
    expect(areDifferentShifts([read(), read()])).toBe(false);
    const misread = read();
    misread.blocks[0].topKsh! += 30;
    misread.blocks[0].topL! += 30;
    expect(areDifferentShifts([read(), misread])).toBe(false);
  });
  it("recognises a page that is already saved as another shift", () => {
    const d = page30();
    const history = {
      ...HISTORY,
      [KEY]: shiftRecord(d, close(d), { by: "x", at: "x" }),
    };
    const again = { ...d, shift: "Night" as const };
    expect(shiftWithTops(history, again)).toBe(KEY);
    expect(shiftWithTops(history, d)).toBeNull();
  });
  it("offers the figure without its extra digit", () => {
    const d = page30();
    const n = d.nozzles[3];
    Object.assign(n, { lastKsh: null, lastL: null, bottomL: 8701915.3 });
    const r = closeShift(d, { history: {}, prices: { petrol: 231 } });
    expect(r.canFinalise).toBe(false);
    expect(r.flags.find((f) => f.fix)?.fix).toMatchObject({
      field: "bottomL",
      value: 870115.3,
    });
  });
  it("starts a nozzle from a single first reading", () => {
    const d = page30();
    Object.assign(d.nozzles[4], { lastKsh: null, lastL: null, lastKey: null });
    const r = closeShift(d, { history: {} });
    expect(r.nozzles[4]).toMatchObject({ status: "reading_only", ksh: 0 });
    expect(r.nozzles[4].bottomKsh).toBe(r.nozzles[4].topKsh);
    expect(r.canFinalise).toBe(true);
  });
  it("does not offer to count the sales of a shift that was not saved", () => {
    const nextDay = stationNozzles(HISTORY, "2026-12-30_Night");
    const { draft } = draftFromPages("2026-12-30", "Night", nextDay, [read()]);
    Object.assign(draft.nozzles[0], { lastKsh: 61200000, lastL: 402100.63 });
    const r = closeShift(draft, { history: HISTORY });
    const f = r.flags.filter((x) => x.nozzleId === draft.nozzles[0].id);
    expect(f.map((x) => [x.level, x.fix])).toEqual([["info", undefined]]);
    expect(f[0].text).toContain("4,110.25 Ksh");
    expect(r.ksh).toBe(124000.02);
  });
  it("says what the litres should be when they do not fit the price", () => {
    const d = page30();
    d.nozzles[0].topL = 402170.4;
    const f = close(d).flags.find((x) => /per litre/.test(x.text))!;
    expect(f.text).toMatch(/Top would be about 402,37\d litres/);
  });
  it("warns when the page names another fuel, and when numbers repeat", () => {
    const named = read();
    named.blocks[1].fuel = "Petrol";
    const { conflicts } = draftFromPages("2026-12-30", "Day", nozzles(), [
      named,
    ]);
    expect(conflicts[0]).toContain("No.2 is saved as Diesel");
    const d = page30();
    d.nozzles[1].no = 1;
    expect(close(d).canFinalise).toBe(false);
  });
});

describe("reading faults are caught, never hidden", () => {
  it("finds the nozzle when one digit is misread, and offers the right one", () => {
    const bad = read();
    bad.blocks[2].bottomKsh = 61204160.25; // 85 read as 35
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [bad]);
    const r = close(draft);
    const f = r.flags.find((x) => x.fix?.field === "bottomKsh")!;
    expect(f.text).toContain("Only one digit differs");
    expect(f.fix!.value).toBe(61204110.25);
    const t = r.flags.find((x) => x.fix?.field === "topKsh");
    expect(t?.fix?.value).toBe(61262460.25);
  });

  it("does not confuse 200 with 2,000 in silence", () => {
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [
      read({
        expenses: [
          ...PAGE.expenses.slice(0, 2),
          { name: "Bank Deposit", amount: 2000 },
        ],
      }),
    ]);
    const r = close(draft);
    expect(r.cashLevel).toBe("bad");
    expect(r.cashDiff).toBe(1800.65);
  });

  it("refuses a meter that goes backwards and one it cannot read", () => {
    const back = read();
    back.blocks[1].topKsh = 148276700.1;
    const a = close(
      draftFromPages("2026-12-30", "Day", nozzles(), [back]).draft,
    );
    expect(a.canFinalise).toBe(false);
    const half = read();
    half.blocks[1].topL = null;
    const b = close(
      draftFromPages("2026-12-30", "Day", nozzles(), [half]).draft,
    );
    expect(b.canFinalise).toBe(false);
    expect(
      b.flags.some((f) => /Top litres could not be read/.test(f.text)),
    ).toBe(true);
  });

  it("flags litres that do not fit the price", () => {
    const d = page30();
    d.nozzles[1].topL = 911720.15;
    const r = closeShift(d, { history: HISTORY, prices: { diesel: 231.1 } });
    expect(r.flags.some((f) => /per litre/.test(f.text))).toBe(true);
    const good = closeShift(page30(), {
      history: HISTORY,
      prices: { petrol: 229.9, diesel: 231.1 },
    });
    expect(good.flags.some((f) => /per litre/.test(f.text))).toBe(false);
  });

  it("asks where a reading belongs when it matches nothing", () => {
    const odd = read();
    odd.blocks.push({
      ...odd.blocks[0],
      topKsh: 999,
      topL: 9,
      bottomKsh: 5,
      bottomL: 1,
    });
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [odd]);
    expect(draft.unplaced).toHaveLength(1);
    expect(close(draft).canFinalise).toBe(false);
  });

  it("counts a page once when it was photographed twice", () => {
    const { draft, conflicts } = draftFromPages(
      "2026-12-30",
      "Day",
      nozzles(),
      [read(), read()],
    );
    expect(conflicts).toEqual([]);
    expect(draft.expenses).toHaveLength(3);
    expect(close(draft).till).toBe(81400.5);
    const other = read({ cash: 41851.17 });
    expect(
      draftFromPages("2026-12-30", "Day", nozzles(), [read(), other]).conflicts,
    ).toHaveLength(1);
  });

  it("adds a second photo without undoing corrections", () => {
    const first = page30();
    first.nozzles[0].topKsh = 61262410.35;
    const late = draftFromPages("2026-12-30", "Day", nozzles(), [
      read({
        cash: null,
        till_amounts: [],
        expenses: [{ name: "Fuse", amount: 1000 }],
        dipstick_petrol: 8050,
      }),
    ]).draft;
    const { draft, conflicts } = mergeRead(first, late);
    expect(draft.nozzles[0].topKsh).toBe(61262410.35);
    expect(draft.expenses.map((e) => e.name)).toEqual([
      "Lunch",
      "Salon",
      "Bank Deposit",
      "Fuse",
    ]);
    expect(draft.tills).toEqual([81400.5]);
    expect(draft.dips.petrol.closing).toBe(8100);
    expect(conflicts).toHaveLength(2);
  });

  it("keeps the same expense written twice on one page", () => {
    const e = { name: "Boss", amount: 500 };
    const { draft } = draftFromPages("2026-12-30", "Day", nozzles(), [
      read({ expenses: [e, e] }),
    ]);
    expect(draft.expenses).toHaveLength(2);
  });
});

describe("fuel deliveries and pump tests", () => {
  it("adds a delivery to the dipstick sum", () => {
    const d = applyMessage(
      page30(),
      "Petrol 19,100\nOffloaded petrol 11,002",
    ).draft;
    expect(close(d).dips[0]).toMatchObject({ delivered: 11002, sold: 302 });
  });
  it("warns when the tank rose and no delivery was entered", () => {
    const d = applyMessage(page30(), "Petrol 19,100").draft;
    expect(close(d).flags.some((f) => /offloaded/.test(f.text))).toBe(true);
  });
  it("does not sell fuel that was poured back", () => {
    const d = page30();
    d.nozzles[1].testL = 50;
    const r = close(d);
    expect(r.nozzles[1].litres).toBe(150);
    expect(r.nozzles[1].ksh).toBe(34650);
  });
});

describe("nozzles never get lost", () => {
  it("carries on over shifts that were not saved, and names them", () => {
    const later = "2027-01-02_Night";
    expect(stationNozzles(HISTORY, later)).toHaveLength(7);
    expect(skippedShifts("2026-12-29_Night", "2026-12-30_Night")).toEqual([
      "2026-12-30_Day",
    ]);
    const r = closeShift(
      emptyDraft("2027-01-02", "Night", stationNozzles(HISTORY, later)),
      { history: HISTORY },
    );
    expect(r.flags.some((f) => /7 shifts/.test(f.text))).toBe(true);
  });
  it("finds a nozzle that a later shift left out", () => {
    const history = {
      ...HISTORY,
      "2026-12-30_Day": {
        date: "2026-12-30",
        shift: "Day",
        pmsPumps: [row(1, 61262410.25, 402370.4)],
        agoPumps: [],
      },
    };
    const list = stationNozzles(history, "2026-12-30_Night");
    expect(list).toHaveLength(7);
    expect(list[0].lastKsh).toBe(61262410.25);
  });
  it("numbers old pump ids without giving two nozzles one number", () => {
    const history = {
      "2026-12-29_Night": {
        pmsPumps: [
          {
            ...row(1, 100000, 500),
            nozzleNo: undefined,
            name: undefined,
            id: "PMS-1",
          },
        ],
        agoPumps: [
          {
            ...row(1, 200000, 900),
            nozzleNo: undefined,
            name: undefined,
            id: "AGO-1",
          },
        ],
      },
    };
    expect(stationNozzles(history, KEY).map((n) => n.no)).toEqual([1, 2]);
  });
});

describe("closing, correcting and the month", () => {
  const d = page30();
  const first = shiftRecord(d, close(d), {
    by: "Owner",
    at: "2026-12-30T18:35:00Z",
    existing: { posSales: { pmsAmount: 5 } },
  });
  it("saves the record every other page reads", () => {
    expect(shiftTotals(first).amount).toBeCloseTo(124000.02, 2);
    expect(shiftTotals(first).litres).toBeCloseTo(536.32, 2);
    expect(first.posSales).toEqual({ pmsAmount: 5 });
    expect(first.pmsPumps).toHaveLength(4);
    expect(first.agoTankClosing).toBe(7150);
    expect(first.tillPayment).toBe(81400.5);
    expect(isFinalised(first)).toBe(true);
  });
  it("opens again exactly as it was closed", () => {
    const again = draftFromRecord(first, HISTORY);
    expect(close(again)).toEqual(close(d));
  });
  it("keeps a trail of every correction", () => {
    const fixed = applyMessage(
      draftFromRecord(first, HISTORY),
      "Till: 81,000\nSalon - 400",
    ).draft;
    const second = shiftRecord(fixed, close(fixed), {
      existing: first,
      by: "Owner",
      at: "2026-12-30T19:00:00Z",
      reason: "Till was misread",
    });
    expect(second.shiftClose.audit).toEqual([
      {
        at: "2026-12-30T19:00:00Z",
        by: "Owner",
        reason: "Till was misread",
        changes: [
          "Till: 81,400.50 → 81,000.00",
          "Expense removed: Salon 350.00",
          "Expense added: Salon 400.00",
        ],
      },
    ]);
  });
  it("warns when the next shift was saved from the old reading", () => {
    const history = {
      ...HISTORY,
      "2026-12-30_Night": {
        date: "2026-12-30",
        shift: "Night",
        pmsPumps: [row(1, 61262300, 402370.4)],
      },
    };
    expect(
      close(d, history).flags.some((f) =>
        /already saved with Bottom/.test(f.text),
      ),
    ).toBe(true);
  });
  it("adds up the month and names the missing shifts", () => {
    const history = {
      "2026-12-01_Day": { ...first },
      "2026-12-01_Night": { ...first },
      "2026-12-02_Night": { ...first },
      "2026-11-30_Night": { ...first },
    };
    const m = monthReport(history, "2026-12");
    expect(m.missing).toEqual(["2026-12-02_Day"]);
    expect(m.total.ksh).toBe(372000.06);
    const text = monthFormat(m, "Test Station");
    expect(text).toContain(
      "Period Covered: 01 December 2026 (Day) – 02 December 2026 (Night) | 3 Shifts",
    );
    expect(text).toContain("62.74% of Total Revenue");
    expect(text).toContain("Missing shifts in record: 02 Day");
    expect(m.complete).toBe(false);
  });
  it("shortens long runs of missing shifts", () => {
    expect(
      listShifts([
        "2026-12-01_Day",
        "2026-12-01_Night",
        "2026-12-02_Day",
        "2026-12-07_Night",
      ]),
    ).toBe("01 Day to 02 Day, 07 Night");
  });
});

describe("typed messages", () => {
  it("reads the shift name in every way it is written", () => {
    const want = { date: "2026-12-30", shift: "Day" };
    for (const t of [
      'Generate "Combined Format" for ( 30th December 2026 Day )',
      "30 Dec 2026 day",
      "30/12/2026 Day",
      "2026-12-30 Day",
    ])
      expect(parseShiftName(t)).toEqual(want);
    expect(parseShiftName("31st February 2026 Day")).toBeNull();
  });
  it("understands corrections", () => {
    const { draft, ignored } = applyMessage(
      page30(),
      [
        "Correction",
        "( 30th December 2026 Day )",
        "4 petrol",
        "Top: 133,069,700.38",
        "2 Diesel: 911,620.16",
        "61,262,410.35",
        "P 8,050 / D 7,100",
        "Till - 44,870 + 8,000",
        "Cash: 52,820",
        "V8 - 60 x 231.10 = 13,866",
        "Boss: 1,745.5 is expense",
        "Night guard Advance 6,000",
        "Generator - (15 x 234.10) = 3,511.50",
      ].join("\n"),
    );
    expect(ignored).toEqual([]);
    expect(draft.nozzles[3].topKsh).toBe(133069700.38);
    expect(draft.nozzles[1].topL).toBe(911620.16);
    expect(draft.nozzles[0].topKsh).toBe(61262410.35);
    expect(draft.dips.petrol.closing).toBe(8050);
    expect(draft.dips.diesel.closing).toBe(7100);
    expect(draft.tills).toEqual([44870, 8000]);
    expect(draft.cash).toBe(52820);
    expect(draft.expenses.slice(3)).toEqual([
      { name: "V8", amount: 13866, quantity: 60, unitPrice: 231.1 },
      { name: "Boss", amount: 1745.5 },
      { name: "Night guard Advance", amount: 6000 },
      { name: "Generator", amount: 3511.5, quantity: 15, unitPrice: 234.1 },
    ]);
  });
  it("does not take a price list for a dipstick", () => {
    const { draft } = applyMessage(
      page30(),
      "Note, price changed\nPetrol= 229.90\nDiesel= 231.10",
    );
    expect(draft.dips.petrol.closing).toBe(8100);
  });
  it("multiplies when only the quantity and price are written", () => {
    expect(parseExpense("KCN - 20 x 234.10")).toEqual({
      name: "KCN",
      amount: 4682,
      quantity: 20,
      unitPrice: 234.1,
    });
  });
});

describe("a report pasted from WhatsApp", () => {
  const d = page30();
  const text = combinedFormat(d, close(d), { history: HISTORY, final: true });
  it("sets up the station's nozzles", () => {
    const list = nozzlesFromText(text);
    expect(list.map((n) => [n.no, n.fuel])).toEqual([
      [1, "petrol"],
      [2, "diesel"],
      [3, "diesel"],
      [4, "petrol"],
      [5, "diesel"],
      [6, "petrol"],
      [7, "petrol"],
    ]);
    expect(list[4]).toMatchObject({
      lastKsh: 39720161.4,
      lastL: 290641,
      lastKey: KEY,
    });
  });
  it("loads the shift it describes", () => {
    const { draft, ignored } = applyMessage(
      emptyDraft("2026-12-30", "Day", nozzles()),
      text,
    );
    expect(ignored).toEqual([]);
    const r = close(draft);
    expect(r.till).toBe(81400.5);
    expect(r.expenses).toBe(750);
    expect(r.cash).toBe(41850.17);
    expect(r.dips[0].closing).toBe(8100);
    expect(r.byFuel.diesel.ksh).toBe(46200);
    expect(r.nozzles[4].status).toBe("reading_only");
    expect(r.nozzles[3]).toMatchObject({ topKsh: 133069700.4, ksh: 19500.02 });
  });
  it("takes a correct reading after an earlier one was misread", () => {
    const list = nozzles().map((n) =>
      n.no === 4 ? { ...n, lastL: 70115.3 } : n,
    );
    const { draft } = applyMessage(
      emptyDraft("2026-12-30", "Day", list),
      "4 petrol\nTop - 133,069,700.40 - 870,199.62",
    );
    expect(draft.nozzles[3]).toMatchObject({
      topKsh: 133069700.4,
      topL: 870199.62,
    });
  });
  it("starts an empty app from the shift itself, without false warnings", () => {
    const none = nozzlesToStart(text, KEY).reduce(
      addNozzle,
      emptyDraft("2026-12-30", "Day", []),
    );
    const { draft, ignored } = applyMessage(none, text);
    expect(ignored).toEqual([]);
    const r = close(draft, {});
    expect(r.nozzles).toHaveLength(7);
    expect(r.byFuel.petrol).toEqual({ ksh: 77800.02, litres: 336.32 });
    expect(r.dips.map((d) => [d.previous, d.sold])).toEqual([
      [8400, 300],
      [7300, 150],
    ]);
    expect(
      r.flags.filter((f) => f.level === "error" || /Bottom/.test(f.text)),
    ).toEqual([]);
  });
  it("does not count a till sum and its parts twice", () => {
    const till = (line: string) => applyMessage(page30(), line).draft.tills;
    expect(till("Till - *62,000.00* _(58,500 + 3,500)_")).toEqual([
      58500, 3500,
    ]);
    expect(till("Till - 58,500 + 3,500 = 62,000")).toEqual([58500, 3500]);
  });
  it("reads the older layout with remarks after the readings", () => {
    const { draft } = applyMessage(
      emptyDraft("2026-12-30", "Day", nozzles()),
      "_1. PETROL_\n- Top - 61,262,410.25 - 402,370.40\n- Bottom - 61,204,110.25 - 402,118.40 - 16th Night Top ✅\n- _Ksh Sales - 58,300.00_\n- Price check - 40,000.00 / 205.62 = 231.39 ✅",
    );
    expect(draft.nozzles[0]).toMatchObject({
      topKsh: 61262410.25,
      topL: 402370.4,
      bottomKsh: 61204110.25,
      bottomL: 402118.4,
    });
    expect(draft.expenses).toEqual([]);
  });
});

describe("a monthly table pasted from WhatsApp", () => {
  const { rows, problems } = parseMonthTable(
    [
      "*December 2026 — Monthly Fuel Sales Report*",
      "Shift\tPetrol Ksh\tDiesel Ksh\tTotal Ksh\tPetrol L\tDiesel L",
      "01 Day\t100,000.50\t50,000.25\t150,000.75\t432.3\t216.45",
      "04 Day *\t110,000.00\t60,500.50\t170,499.07\t475.6\t261.9",
      "28 Night\t0.00\t5,200.00\t5,200.00\t0.00\t25.48",
      "**Total**\t**1**\t**2**\t**3**",
    ].join("\n"),
    "2027-01",
  );
  it("reads the shifts and finds the mistakes", () => {
    expect(rows.map((r) => r.key)).toEqual([
      "2026-12-01_Day",
      "2026-12-04_Day",
      "2026-12-28_Night",
    ]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain("170,500.50");
    expect(problems[1]).toContain("28 Night: diesel");
  });
  it("reads the layout with full dates", () => {
    const nov = parseMonthTable(
      "01/11/2026 (DAY)\t90,000.40\t20,000.10\t110,000.50",
      "2027-01",
    );
    expect(nov.rows[0]).toMatchObject({
      key: "2026-11-01_Day",
      petrolKsh: 90000.4,
    });
    expect(nov.problems).toEqual([]);
  });
  it("counts in the month, but never becomes a nozzle or an opening", () => {
    const history = {
      ...HISTORY,
      "2026-12-30_Day": totalsRecord({ ...rows[0], key: KEY }, "x"),
    };
    expect(monthReport(history, "2026-12").total.ksh).toBe(150000.75);
    expect(stationNozzles(history, "2026-12-30_Night")).toHaveLength(7);
    const s = openShift(
      { salesDate: "", shift: "", salesHistory: history } as any,
      "2026-12-30",
      "Night",
    );
    expect(s.pmsPumps).toHaveLength(4);
    const d = page30();
    const real = shiftRecord(d, close(d), {
      by: "x",
      at: "x",
      existing: history[KEY],
    });
    expect(real.totalsOnly).toBeUndefined();
    expect(shiftTotals(real).amount).toBeCloseTo(124000.02, 2);
  });
});

describe("opening a shift in the form", () => {
  const base = {
    salesDate: "2026-12-29",
    shift: "Night",
    salesHistory: HISTORY,
    pmsPumps: [],
    agoPumps: [],
    fuelPumpsByType: {},
    fuelTankValuesByType: {},
    expenses: [{ desc: "Lunch", amount: 200 }],
    tillPayment: 900,
  } as any;
  it("carries the readings over a shift that was never saved", () => {
    const s = openShift(base, "2026-12-31", "Day");
    expect(s.pmsPumps[0]).toMatchObject({
      openingKsh: 61204110.25,
      closingKsh: 61204110.25,
      salesKsh: 0,
    });
    expect(s.pmsTankOpening).toBe(8400);
  });
  it("does not carry the last shift's expenses and till into a new one", () => {
    const s = openShift(base, "2026-12-30", "Day");
    expect([s.expenses, s.tillPayment]).toEqual([[], 0]);
  });
  it("shows a saved shift, not the pumps that were open before", () => {
    const d = page30();
    const history = {
      ...HISTORY,
      [KEY]: shiftRecord(d, close(d), { by: "x", at: "2026-12-30T18:35:00Z" }),
    };
    const s = openShift(
      { ...base, salesHistory: history },
      "2026-12-30",
      "Day",
    );
    expect(s.pmsPumps[0].closingKsh).toBe(61262410.25);
    expect(s.tillPayment).toBe(81400.5);
    expect(s.expenses).toHaveLength(3);
  });
  it("keeps unsaved typing when the date is corrected", () => {
    const s = openShift(
      { ...base, salesDate: "2027-01-05" },
      "2026-12-30",
      "Day",
    );
    expect(s.tillPayment).toBe(900);
  });
});

describe("the request sent to Google", () => {
  it("never uses a list of types, which Google refuses", () => {
    const src = readFileSync("api/gemini-ocr.ts", "utf8");
    expect(src).not.toMatch(/type: \[/);
    expect(src).not.toMatch(/"gemini-2\.0-flash"/);
  });
});
