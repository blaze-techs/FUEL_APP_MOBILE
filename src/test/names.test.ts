// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  alike,
  byName,
  checkTyped,
  findGroups,
  nameKey,
  pairKey,
  rightName,
  sameName,
  takeLinks,
  type SeenName,
} from "@/react-app/lib/names";
import {
  joinedAccounts,
  joinedSheets,
  moved,
  renamedRows,
  restoredRows,
  seenNames,
  splitSheets,
} from "@/react-app/lib/name-places";
import { linkedNames } from "@/react-app/lib/customer-records";
import { kindOfField } from "@/react-app/components/NameCare";
import { statementSheets } from "@/react-app/lib/delivery-ledger";

afterEach(() => void takeLinks([]));
const seen = (
  kind: SeenName["kind"],
  name: string,
  times = 1,
  own = false,
): SeenName => ({
  kind,
  name,
  times,
  places: { sales: times, ...(own && { own: 1 }) },
});

describe("the same name", () => {
  it("does not depend on capitals, spaces, points or Ltd", () => {
    for (const other of [
      "ACME",
      " acme ",
      "Acme Ltd.",
      "ACME LIMITED",
      "A.C.M.E",
    ])
      expect(sameName("customer", "Acme", other)).toBe(true);
    expect(sameName("customer", "Blue & Sons", "Blue and Sons")).toBe(true);
    expect(sameName("customer", "", "")).toBe(false);
    // Nothing but the legal form: compared as it is.
    expect(sameName("customer", "Co", "Ltd")).toBe(false);
  });
  it("reads an O in a number plate as a 0", () => {
    expect(nameKey("vehicle", "KAA OO1A")).toBe(nameKey("vehicle", "kaa-001a"));
    expect(nameKey("vehicle", "KOA 001A")).not.toBe(
      nameKey("vehicle", "K0A 001A"),
    );
  });
  it("leaves names alone that only look alike", () => {
    expect(sameName("customer", "Ekai", "Ekal")).toBe(false);
    expect(alike("customer", "Ekai", "Ekal")).toBeNull();
    expect(alike("customer", "Green Farm", "Blue Hotel")).toBeNull();
  });
  it("counts linked names as one, over a chain of links too", () => {
    takeLinks([
      { id: "1", kind: "customer", name: "Acme", others: ["Akme"], at: "" },
      {
        id: "2",
        kind: "customer",
        name: "Acme Group",
        others: ["Acme"],
        at: "",
      },
    ]);
    expect(sameName("customer", "AKME", "acme group")).toBe(true);
    expect(sameName("supplier", "Akme", "Acme")).toBe(false);
    expect(rightName("customer", "akme")).toBe("Acme Group");
    expect(
      byName("customer", ["Akme", "Acme", "Other"], (x) => x).map((g) => [
        g.name,
        g.rows.length,
      ]),
    ).toEqual([
      ["Acme Group", 2],
      ["Other", 1],
    ]);
  });
});

describe("spelling mistakes", () => {
  it("sees a missing, an extra, a wrong and a swapped letter", () => {
    for (const other of [
      "Transprt Hub",
      "Transsport Hub",
      "Transpart Hub",
      "Trasnport Hub",
    ])
      expect(alike("customer", "Transport Hub", other)).toBe("letters");
    expect(alike("staff", "John Ekal", "Ekal John")).toBe("order");
    expect(alike("customer", "Lokiru", "Lokiru Transport")).toBe("part");
    // A first name is not the whole person.
    expect(alike("staff", "Peter", "Peter Ekal")).toBeNull();
  });
  it("never joins different sizes or numbers", () => {
    expect(alike("product", "Engine oil 1L", "Engine oil 4L")).toBeNull();
    expect(alike("supplier", "Depot Number 1", "Depot Number 2")).toBeNull();
  });
  it("sorts sure ones from doubtful ones, and remembers a no", () => {
    const list = [
      seen("customer", "AMBER", 2),
      seen("customer", "Amber", 5),
      seen("customer", "Transport Hub", 3, true),
      seen("customer", "Transpot Hub", 9),
    ];
    const g = findGroups(list, { links: [], apart: [] });
    expect(g.map((x) => [x.sure, x.right])).toEqual([
      [true, "Amber"],
      [false, "Transport Hub"],
    ]);
    const no = pairKey("customer", "Transport Hub", "Transpot Hub");
    expect(findGroups(list, { links: [], apart: [no] })).toHaveLength(1);
  });
  it("corrects while typing only what is sure, and asks otherwise", () => {
    const known = ["Transport Hub", "Amber"];
    expect(checkTyped("customer", "amber ltd", known, [])).toEqual({
      same: "Amber",
    });
    expect(checkTyped("customer", "Transprot Hub", known, [])).toEqual({
      maybe: "Transport Hub",
    });
    expect(checkTyped("customer", "Somebody New", known, [])).toEqual({});
    expect(checkTyped("customer", "Amber", known, [])).toEqual({});
  });
});

describe("one name in all records", () => {
  const row = (id: string, date: string, amount: number, reg = "KAA 001A") => ({
    _id: id,
    date,
    reg,
    fuel: "Diesel",
    litres: amount > 0 ? 10 : 0,
    amount,
  });
  const books = {
    clients: {
      AMBER: {
        deliveredTo: "AMBER",
        phone: "0700",
        columns: [],
        rows: [row("a", "2027-01-03", 300)],
      },
      Amber: {
        deliveredTo: "Amber",
        columns: [],
        rows: [
          row("b", "2027-01-01", 100),
          row("c", "2027-01-05", -50, "PAYMENT"),
        ],
      },
      Other: {
        deliveredTo: "Other",
        columns: [],
        rows: [row("d", "2027-01-01", 7)],
      },
    },
  };
  it("finds every way of writing, with the places", () => {
    const s = seenNames(
      {
        pos_transactions: [
          { customerName: "amber" },
          { customerName: "amber" },
        ],
      },
      books,
    );
    expect(s.find((x) => x.name === "amber")).toMatchObject({
      times: 2,
      places: { "till sales": 2 },
    });
    expect(s.filter((x) => x.kind === "vehicle").map((x) => x.name)).toEqual([
      "KAA 001A",
    ]);
  });
  it("joins two sheets in order of the days, and takes them apart again", () => {
    const j = joinedSheets(books, ["AMBER", "Amber"], "Amber")!;
    expect(Object.keys(j.clients).sort()).toEqual(["Amber", "Other"]);
    expect(j.clients.Amber.rows.map((r: any) => r._id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(j.clients.Amber.totals.balanceDue).toBe(350);
    expect(j.clients.Amber.phone).toBe("0700");
    const later = {
      ...j.clients,
      Amber: {
        ...j.clients.Amber,
        rows: [...j.clients.Amber.rows, row("e", "2027-01-09", 5)],
      },
    };
    const back = splitSheets(later, "Amber", j.removed);
    expect(back.AMBER.rows).toHaveLength(1);
    expect(back.Amber.rows.map((r: any) => r._id)).toEqual(["b", "c", "e"]);
  });
  it("takes the open sheet, which is newer than its saved copy", () => {
    const j = joinedSheets(
      {
        ...books,
        deliveredTo: "AMBER",
        deliveryData: {
          columns: [],
          rows: [row("a", "2027-01-03", 300), row("x", "2027-01-04", 1)],
        },
      },
      ["AMBER", "Amber"],
      "Amber",
    )!;
    expect(j.clients.Amber.rows).toHaveLength(4);
  });
  it("adds two accounts up and moves their entries", () => {
    const a = [
      {
        id: "1",
        customerName: "AMBER",
        balanceUsed: 100,
        totalPurchases: 100,
        phone: "0700",
      },
      {
        id: "2",
        customerName: "Amber",
        balanceUsed: 50,
        totalPurchases: 70,
        totalPayments: 20,
      },
    ];
    const j = joinedAccounts(a, ["AMBER", "Amber"], "Amber");
    expect(j.rows).toHaveLength(1);
    expect(j.rows[0]).toMatchObject({
      id: "2",
      balanceUsed: 150,
      totalPurchases: 170,
      totalPayments: 20,
      phone: "0700",
    });
    const m = moved(
      "credit_transactions",
      [{ id: "t", accountId: "1" }],
      "accountId",
      ["1"],
      "2",
    );
    expect(m.rows[0].accountId).toBe("2");
    expect(restoredRows(m.rows, m.changes, "Amber")[0].accountId).toBe("1");
  });
  it("changes only the chosen spelling, and puts it back", () => {
    const rows = [
      { id: "1", customerName: "AMBER" },
      { id: "2", customerName: "Ambers" },
    ];
    const r = renamedRows("x", rows, ["customerName"], ["AMBER"], "Amber");
    expect(r.rows.map((x) => x.customerName)).toEqual(["Amber", "Ambers"]);
    expect(restoredRows(r.rows, r.changes, "Amber")).toEqual(rows);
    // Somebody gave it another name since.
    expect(
      restoredRows([{ id: "1", customerName: "New" }], r.changes, "Amber")[0]
        .customerName,
    ).toBe("New");
  });
  it("does not let one spelling's open sheet replace the other's", () => {
    const s = statementSheets({
      ...books,
      deliveredTo: "Amber",
      deliveryData: { rows: [row("b", "2027-01-01", 100)] },
    });
    expect(s.find((x) => x.name === "AMBER")!.sheet.totals.balanceDue).toBe(
      300,
    );
    expect(s.find((x) => x.name === "Amber")!.sheet.totals.balanceDue).toBe(
      100,
    );
  });
});

describe("which field holds a name", () => {
  const field = (label: string, attrs = "") => {
    document.body.innerHTML = `<label><span>${label}</span><input ${attrs}></label>`;
    return kindOfField(document.querySelector("input")!);
  };
  it("is read from the label", () => {
    expect(field("Customer")).toBe("customer");
    expect(field("Supplier")).toBe("supplier");
    expect(field("Truck registration")).toBe("vehicle");
    expect(field("Driver")).toBe("driver");
  });
  it("stays out of everything else", () => {
    for (const l of [
      "Customer phone",
      "Search a customer",
      "Amount",
      "Supplier email",
      "Note",
    ])
      expect(field(l)).toBeNull();
    expect(field("Customer", 'data-names="off"')).toBeNull();
    expect(field("Customer", 'type="number"')).toBeNull();
    expect(field("Name", 'data-names="staff"')).toBe("staff");
  });
});

it("keeps the names linked to an account when another is added", () => {
  takeLinks([
    {
      id: "1",
      kind: "customer",
      name: "Acme Haulers",
      others: ["Beta Hauliers"],
      at: "",
    },
  ]);
  const a = { customerName: "Acme Haulers", otherNames: ["Beta Hauliers"] };
  expect(
    linkedNames(a, "Acme Haulers", "Gamma", "gamma ", "ACME HAULERS"),
  ).toEqual(["Beta Hauliers", "Gamma"]);
  takeLinks([]);
});
