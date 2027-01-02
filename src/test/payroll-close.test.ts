import { describe, expect, it } from "vitest";
import { findCopy, sameWords, unclear } from "@/react-app/lib/expense-check";
import {
  carry,
  changesIn,
  closeWith,
  differences,
  isClosed,
  openPeriod,
  payOf,
  payrollFlags,
  startMonth,
  takeBack,
} from "@/react-app/lib/payroll-close";
import {
  findAdvances,
  firstDay,
  isAdvance,
  placeAdvances,
  whoIs,
  type AdvanceBook,
} from "@/react-app/lib/sales-advances";
import { allSpending, byKind, doubtful } from "@/react-app/lib/spending";
import { checkChange } from "@/react-app/lib/change-kinds";
import {
  fromAi,
  missingIn,
  sameItem,
  worthSaving,
} from "@/react-app/lib/document-intake";
import {
  putBack,
  tidyDeliveries,
  tidyExpenses,
} from "@/react-app/lib/tidy-records";

const person = (id: string, name: string, d: object = {}) => ({
  id,
  employee_id: id,
  full_name: name,
  basic_salary: 20000,
  sha_amount: 550,
  nssf_amount: 1200,
  payment_method: "cash",
  ...d,
});
const staff = [
  person("E1", "John Ekal"),
  person("E2", "Mary Akiru"),
  person("E3", "John Lokwang"),
];
const people = staff.map((s) => ({ key: s.employee_id, name: s.full_name }));
const book = (d: Partial<AdvanceBook> = {}): AdvanceBook => ({
  since: "2026-12-01",
  people: {},
  choices: {},
  ...d,
});
const shift = (...e: Array<[string, number]>) => ({
  expenses: e.map(([desc, amount]) => ({ desc, amount })),
});
/** As `look`, after everything with a person was approved. */
const place = (history: Record<string, any>, more: any = {}) => {
  const given: AdvanceBook = more.book || book();
  const choices = { ...given.choices };
  for (const a of look(history, more).placed)
    if (a.state === "wait" && a.sure && !a.hint)
      choices[a.id] = { to: a.person!, by: "", at: "" };
  return look(history, { ...more, book: { ...given, choices } });
};
const look = (history: Record<string, any>, more: any = {}) =>
  placeAdvances({
    advances: findAdvances({ history, expenses: more.expenses }),
    rows: staff,
    book: book(),
    month: "2026-12",
    history,
    ...more,
  });
const advance = (rows: any[], id: string) =>
  payOf(rows.find((r) => r.employee_id === id)).advance;

describe("advances in the sales", () => {
  it("knows an advance from other money", () => {
    for (const t of ["Advance John", "John adv", "salary advance Mary"])
      expect(isAdvance(t)).toBe(true);
    for (const t of ["Advert", "Advance to supplier", "Advice", "Lunch"])
      expect(isAdvance(t)).toBe(false);
  });
  it("knows who is meant, and asks when it is not sure", () => {
    expect(whoIs("Mary", people)).toEqual({ key: "E2", sure: true });
    expect(whoIs("mary akirru", people)).toEqual({ key: "E2", sure: false });
    expect(whoIs("john ekal", people)).toEqual({ key: "E1", sure: true });
    expect(whoIs("John", people)).toBeNull();
    expect(whoIs("Mary Nakiru", people)).toMatchObject({ sure: false });
    expect(whoIs("", people)).toBeNull();
    expect(whoIs("John", people, { john: "E1" })).toBeNull();
    expect(whoIs("Jonte", people, { jonte: "E1" })).toEqual({
      key: "E1",
      sure: true,
    });
  });
  it("goes on the pay of that person once", () => {
    const history = {
      "2026-12-30_Day": shift(["Advance Mary", 3000], ["Lunch", 200]),
      "2026-12-30_Night": shift(["Advance John", 500]),
    };
    const first = place(history);
    expect(advance(first.rows, "E2")).toBe(3000);
    expect(first.placed.map((a) => a.state).sort()).toEqual(["on", "wait"]);
    expect(look(history).changed).toBe(false);
    const again = place(history, { rows: first.rows });
    expect(again.changed).toBe(false);
  });
  it("follows a corrected shift, and leaves one that has not arrived", () => {
    const on = place({ "2026-12-30_Day": shift(["Advance Mary", 3000]) });
    const less = place(
      { "2026-12-30_Day": shift(["Advance Mary", 2000]) },
      { rows: on.rows },
    );
    expect(advance(less.rows, "E2")).toBe(2000);
    const gone = place({ "2026-12-30_Day": shift() }, { rows: less.rows });
    expect(advance(gone.rows, "E2")).toBe(0);
    expect(place({ x: {} }, { rows: on.rows }).changed).toBe(false);
  });
  it("keeps two advances on one shift, and one that is in Expenses too", () => {
    const history = {
      "2026-12-30_Day": shift(["Advance Mary", 1000], ["Advance Mary", 1000]),
    };
    const r = place(history, {
      expenses: [
        {
          id: "e1",
          date: "2026-12-30",
          amount: 1000,
          description: "Advance to Mary",
        },
        {
          id: "e2",
          date: "2026-12-31",
          amount: 700,
          description: "Advance to Mary",
        },
        {
          id: "e3",
          date: "2026-12-31",
          amount: 900,
          description: "Advance to Mary",
          reference: "ln_1",
        },
      ],
    });
    expect(advance(r.rows, "E2")).toBe(2700);
  });
  it("asks when an advance was typed already", () => {
    const rows = staff.map((s) =>
      s.employee_id === "E2" ? { ...s, advance_amount: 3000 } : s,
    );
    const history = { "2026-12-30_Day": shift(["Advance Mary", 3000]) };
    const r = place(history, { rows });
    expect(r.changed).toBe(false);
    expect(r.placed[0]).toMatchObject({
      state: "wait",
      hint: "typed",
      person: "E2",
    });
    const yes = place(history, {
      rows,
      book: book({
        choices: { [r.placed[0].id]: { to: "E2", by: "", at: "" } },
      }),
    });
    expect(advance(yes.rows, "E2")).toBe(6000);
  });
  it("does not take the advances of years at once", () => {
    expect(firstDay("2026-12", "2027-01-02")).toBe("2026-12-01");
    expect(firstDay("2027-01", "2027-01-02")).toBe("2027-01-01");
    expect(firstDay("2026-08", "2027-01-02")).toBe("2027-01-01");
    const r = place({ "2026-11-30_Day": shift(["Advance Mary", 3000]) });
    expect(r.placed[0].state).toBe("other");
    expect(r.changed).toBe(false);
  });
});

describe("approving", () => {
  const day = (d: string, ...e: Array<[string, number]>) => ({
    [`${d}_Day`]: shift(...e),
  });
  const none = { to: "none", by: "", at: "" };
  it("takes an advance off the pay when it is removed", () => {
    const h = day("2026-12-30", ["Advance Mary", 3000]);
    const on = place(h);
    const id = on.placed[0].id;
    const off = look(h, {
      rows: on.rows,
      book: book({ choices: { [id]: none } }),
    });
    expect(off.placed[0].state).toBe("none");
    expect(advance(off.rows, "E2")).toBe(0);
    expect(look(h, { rows: off.rows }).placed[0].state).toBe("wait");
  });
  it("keeps each advance to its own month", () => {
    const h = {
      ...day("2026-12-30", ["Advance Mary", 3000]),
      ...day("2027-01-02", ["Advance Mary", 400]),
    };
    expect(look(h).placed.map((a) => a.state)).toEqual(["other", "wait"]);
    const closed = [{ id: "2026-12", rows: staff }];
    expect(
      look(h, { month: "2027-01", closed }).placed.map((a) => a.state),
    ).toEqual(["wait", "late"]);
    // One of January that an earlier version put on December goes back.
    const rows = staff.map((s) =>
      s.employee_id === "E2"
        ? {
            ...s,
            advance_amount: 400,
            advance_sales: { [look(h).placed[0].id]: 400 },
          }
        : s,
    );
    expect(advance(look(h, { rows }).rows, "E2")).toBe(0);
  });
  it("comes off when its expense was deleted, but not before they arrive", () => {
    const e = {
      id: "e1",
      date: "2026-12-30",
      amount: 900,
      description: "Advance to Mary",
    };
    const on = place({}, { expenses: [e] });
    expect(advance(on.rows, "E2")).toBe(900);
    expect(look({}, { rows: on.rows, expenses: [] }).changed).toBe(false);
    const other = { ...e, id: "e2", description: "Soap" };
    expect(
      advance(look({}, { rows: on.rows, expenses: [other] }).rows, "E2"),
    ).toBe(0);
  });
});

describe("a closed payroll", () => {
  const at = "2027-01-02T10:00:00Z";
  const december = { month: 12, year: 2026 };
  const history = { "2026-12-30_Day": shift(["Advance Mary", 3000]) };
  const on = place(history);
  const closed = closeWith([], { ...december, rows: on.rows, by: "Asha", at });
  const january = on.rows.map(startMonth);

  it("moves on, and is not closed twice", () => {
    expect(isClosed(closed, 12, 2026)).toBe(true);
    expect(openPeriod(closed, 12, 2026)).toEqual({ month: 1, year: 2027 });
    expect(closeWith(closed, { ...december, rows: [], by: "Brian", at })).toBe(
      closed,
    );
    expect(advance(january, "E2")).toBe(0);
    expect(payOf(january[1]).net).toBe(18250);
  });
  it("keeps its advances; only a difference comes to the open month", () => {
    const go = (h: object, rows = january) =>
      place(h as any, { rows, closed, month: "2027-01" });
    expect(go(history).changed).toBe(false);
    expect(go(history).placed[0].state).toBe("closed");
    const more = go({ "2026-12-30_Day": shift(["Advance Mary", 3500]) });
    expect(advance(more.rows, "E2")).toBe(500);
    expect(
      go({ "2026-12-30_Day": shift(["Advance Mary", 3500]) }, more.rows)
        .changed,
    ).toBe(false);
    const none = go({ "2026-12-30_Day": shift() });
    expect(advance(none.rows, "E2")).toBe(-3000);
  });
  it("is corrected with its difference in the next pay, once", () => {
    const rows = closed[0].rows.map((r) =>
      r.employee_id === "E1" ? { ...r, basic_salary: 22000 } : r,
    );
    expect(changesIn(closed[0].rows, rows)).toEqual([
      "John Ekal: basic pay 20,000.00 to 22,000.00",
    ]);
    expect(differences(closed[0].rows, rows)).toEqual([
      { key: "E1", name: "John Ekal", amount: 2000 },
    ]);
    const plus = carry(january[0], closed[0], 2000);
    expect(payOf(plus).net).toBe(20250);
    const back = carry(plus, closed[0], -2500);
    expect(payOf(back).net).toBe(17750);
    expect(payOf(carry(back, closed[0], 500)).deductions).toEqual([]);
    expect(payOf(startMonth(back)).net).toBe(18250);
  });
  it("opens again with what was on it", () => {
    const more = place(
      { ...history, "2027-01-01_Day": shift(["Advance Mary", 400]) },
      { rows: january, closed, month: "2027-01" },
    );
    const open = [
      { ...closed[0], reopened: { at, by: "Asha", reason: "Too early" } },
    ];
    const rows = takeBack(more.rows, closed[0]);
    expect(advance(rows, "E2")).toBe(3400);
    expect(openPeriod(open, 12, 2026)).toEqual(december);
    const again = closeWith(open, { ...december, rows, by: "Asha", at });
    expect(again[0].reopened).toBeUndefined();
    expect(again[0].audit[0].changes).toContain(
      "Mary Akiru: advance 3,000.00 to 3,400.00",
    );
  });
  it("is checked before it is closed", () => {
    const flags = payrollFlags({
      rows: [
        ...staff,
        person("E4", "mary akiru"),
        person("E5", "Peter Lomuria", { advance_amount: 30000 }),
      ],
      ...december,
      today: "2026-12-30",
      isKenya: false,
      waiting: [{ amount: 500, text: "Advance John" }],
    });
    const errors = flags.filter((f) => f.level === "error").map((f) => f.text);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toMatch(/twice/);
    expect(errors[1]).toMatch(/Peter Lomuria would get/);
    expect(flags.some((f) => /anybody's pay/.test(f.text))).toBe(true);
    expect(flags.some((f) => /not over yet/.test(f.text))).toBe(true);
  });
});

describe("what can be an expense", () => {
  it("must say what it was for", () => {
    for (const t of ["3", "5.00", "", "Other", "cash", "N/A", "Total sales"])
      expect(unclear(t), t).toBeTruthy();
    for (const t of ["Lunch", "Tea", "KPLC tokens", "Cash box repair", "Water"])
      expect(unclear(t), t).toBeNull();
  });
  it("sees the same money in other words", () => {
    expect(sameWords("Lunch", "lunch for staff")).toBe(true);
    expect(sameWords("Lunch", "Transport")).toBe(false);
    const e = { date: "2026-12-30", amount: 200, description: "Lunch" };
    const list = [{ ...e, id: "a", description: "Staff lunch" }];
    expect(findCopy(e, list)?.id).toBe("a");
    expect(findCopy(e, list, "a")).toBeUndefined();
    expect(findCopy({ ...e, amount: 201 }, list)).toBeUndefined();
    expect(
      findCopy({ ...e, reference: "R1" }, [{ ...list[0], reference: "R2" }]),
    ).toBeUndefined();
  });
  it("lists those that say nothing and those written twice", () => {
    const e = (id: string, description: string, amount: number, d = {}) => ({
      id,
      date: "2026-12-30",
      description,
      amount,
      category: "other",
      ...d,
    });
    const found = doubtful(
      allSpending({
        expenses: [
          e("a", "3", 40),
          e("b", "3", 90),
          e("c", "Lunch", 200),
          e("d", "Soap", 150),
          e("f", "Soap", 150),
          e("g", "Airtime", 100, { checked: true }),
          e("h", "Airtime", 100, { checked: true }),
        ],
        history: {
          "2026-12-30_Day": shift(["Lunch", 200]),
          "2026-12-30_Night": shift(["Lunch", 200]),
        },
      }),
    );
    expect(found.map((d) => d.spending.id).sort()).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(found.find((d) => d.spending.id === "c")?.copy?.source).toBe(
      "shift",
    );
  });
  it("is not taken from a paper, or from a request, as a bare figure", () => {
    const { items } = fromAi(
      {
        expenses: [
          { date: "2026-12-30", description: "3", amount: 450 },
          { date: "2026-12-30", description: "Soap", amount: 150 },
          { date: "2026-12-30", description: "Soap", amount: 150 },
        ],
      },
      "2026-12-31",
    );
    expect(missingIn(items[0])).toEqual(["Description"]);
    expect(items[0].note).toMatch(/"3" does not say/);
    expect(sameItem(items[1], items[2])).toBe(true);
    expect(
      checkChange("expense", {
        date: "2026-12-30",
        description: "3",
        amount: 450,
        category: "Other",
        method: "Cash",
      }),
    ).toHaveProperty("error");
  });
});

describe("the clean-up", () => {
  const at = "2027-01-02T10:00:00Z";
  const e = (id: string, description: string, amount: number, d = {}) => ({
    id,
    date: "2026-12-30",
    description,
    amount,
    category: "other",
    status: "pending",
    ...d,
  });
  it("takes out what says nothing, and the lesser of two", () => {
    const rows = [
      e("a", "3", 40),
      e("b", "5", 50, { receiptUrl: "x" }),
      e("c", "3", 60, { vendor: "Kasuku Shop" }),
      e("d", "Soap", 150),
      e("e", "Soap", 150, { status: "approved", vendor: "Kasuku Shop" }),
      e("f", "Lunch", 200),
      e("g", "7", 70, { checked: true }),
      e("h", "Airtime", 100, { checked: true }),
      e("i", "Airtime", 100),
    ];
    const r = tidyExpenses(
      rows,
      { "2026-12-30_Day": shift(["Lunch", 200]) },
      at,
    );
    expect(r.removed.map((x) => x.id).sort()).toEqual(["a", "d", "f"]);
    expect(r.expenses.map((x) => x.id)).toEqual(["b", "c", "e", "g", "h", "i"]);
    expect(r.expenses[1].description).toBe("Paid to Kasuku Shop");
    const again = tidyExpenses(
      r.expenses,
      { "2026-12-30_Day": shift(["Lunch", 200]) },
      at,
    );
    expect(again.expenses).toBe(r.expenses);
    const back = [...r.expenses, putBack(r.removed[0])];
    expect(tidyExpenses(back, {}, at).removed).toEqual([]);
  });
  it("keeps one of a delivery that was saved twice", () => {
    const d = (id: string, x = {}) => ({
      id,
      date: "2026-12-30",
      time: "10:00",
      fuelType: "Diesel",
      quantity: 9000,
      truckReg: "KBB 001B",
      invoiceNo: "V1",
      ...x,
    });
    expect(
      tidyDeliveries(
        [d("a"), d("b", { supplier: "Vivo" }), d("c", { invoiceNo: "V2" })],
        at,
      ).deliveries.map((x) => x.id),
    ).toEqual(["b", "c"]);
    const two = [
      d("a", { invoiceNo: "" }),
      d("b", { invoiceNo: "", time: "16:00" }),
    ];
    expect(tidyDeliveries(two, at).deliveries).toBe(two);
  });
  it("offers a paper without them", () => {
    const line = (description: string | null, amount: number, x = {}) => ({
      date: "2026-12-30",
      description,
      amount,
      ...x,
    });
    const { items } = fromAi(
      {
        expenses: [
          line("3", 450),
          line("Soap", 150),
          line("Soap", 150, { paid_to: "Kasuku Shop" }),
        ],
      },
      "2026-12-31",
    );
    const r = worthSaving(items);
    expect(r.left).toBe(2);
    expect(r.items[0].fields.vendor).toBe("Kasuku Shop");
  });
});

describe("spending by kind", () => {
  const e = (id: string, category: string, date: string, d = {}) => ({
    id,
    category,
    date,
    description: "Soap",
    amount: 100,
    ...d,
  });
  it("counts the days that are asked for, in the kinds of Expenses", () => {
    const all = allSpending({
      expenses: [
        e("a", "other", "2026-11-02", { amount: 9_000_000 }),
        e("b", "salaries", "2027-01-02"),
        e("c", "no such kind", "2027-01-02", { amount: 5 }),
        e("d", "taxes", "2027-01-02", { status: "rejected" }),
      ],
      history: {
        "2027-01-01_Day": shift(["KCN (60 x 231.10)", 13866], ["Lunch", 50]),
      },
    });
    expect(byKind(all, "2027-01-01", "2027-01-31")).toEqual([
      { id: "fuel_purchase", label: "Fuel Purchase", total: 13866 },
      { id: "salaries", label: "Salaries & Wages", total: 150 },
      { id: "other", label: "Other", total: 5 },
    ]);
    expect(byKind(all, "2000-01-01", "2027-01-31")[0].id).toBe("other");
  });
});
