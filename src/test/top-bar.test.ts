import { describe, expect, it } from "vitest";
import {
  sortAlerts,
  withMarks,
  withoutMark,
} from "@/react-app/lib/alert-prefs";
import { fit, searchSite, type SearchHit } from "@/react-app/lib/site-search";

const DAY = 86_400_000;

describe("notifications", () => {
  const list = [
    { id: "permit-1", type: "danger" },
    { id: "tank-diesel", type: "warning" },
  ];
  it("stay read until they get worse", () => {
    const marks = withMarks(undefined, "read", list, 1000);
    expect(sortAlerts(list, marks, 2000).unread).toEqual([]);
    expect(sortAlerts(list, marks, 2000).shown).toHaveLength(2);
    const worse = [list[0], { id: "tank-diesel", type: "danger" }];
    expect(sortAlerts(worse, marks, 2000).unread).toEqual([worse[1]]);
  });
  it("can be hidden and brought back, and come back by themselves", () => {
    const marks = withMarks(undefined, "hidden", [list[0]], 0);
    expect(sortAlerts(list, marks, DAY)).toMatchObject({
      shown: [list[1]],
      hidden: [list[0]],
    });
    expect(sortAlerts(list, marks, 31 * DAY).hidden).toEqual([]);
    expect(
      sortAlerts(list, withoutMark(marks, "permit-1"), DAY).shown,
    ).toHaveLength(2);
  });
  it("old marks are dropped", () => {
    const old = withMarks(undefined, "read", [list[0]], 0);
    const now = withMarks(old, "read", [list[1]], 100 * DAY);
    expect(Object.keys(now.read!)).toEqual(["tank-diesel"]);
  });
});

describe("search", () => {
  const tabs = [
    { id: "credit", label: "Credit", description: "Customers who pay later" },
    { id: "invoice", label: "Invoice" },
    { id: "livetransaction", label: "Live Transaction" },
  ];
  const record: SearchHit = {
    id: "r1",
    group: "Your records",
    label: "Lokiru Transport",
    note: "Credit customer, 0700 111 222",
    tab: "credit",
    subTab: "accounts",
    find: "Lokiru Transport",
  };
  it("finds pages, their parts and records, the best first", () => {
    expect(searchSite("lokiru", tabs, [record])[0]).toEqual(record);
    expect(searchSite("0700", tabs, [record])[0]).toEqual(record);
    const aging = searchSite("aging", tabs, [])[0];
    expect(aging).toMatchObject({ tab: "credit", subTab: "aging" });
    expect(searchSite("live", tabs, [])[0].label).toBe("Live Transaction");
  });
  it("needs every word, in any order, and forgives one wrong letter", () => {
    expect(fit("transport lokiru", "Lokiru Transport")).toBeGreaterThan(0);
    expect(fit("lokiru bakery", "Lokiru Transport")).toBe(0);
    expect(fit("invioce", "Invoice")).toBeGreaterThan(0);
    expect(fit("xyz", "Invoice")).toBe(0);
  });
  it("shows nothing of a page the person may not open", () => {
    const own = [tabs[1]];
    const hits = searchSite("credit", own, [record]);
    expect(hits.every((h) => h.tab === "invoice")).toBe(true);
  });
});
