import { describe, expect, it } from "vitest";
import {
  activeNotices,
  cleanPlatform,
  couponFor,
  DEFAULT_PLATFORM,
  paidUntil,
  priceOf,
  toPay,
} from "@/react-app/lib/plans";

describe("what the founder sets", () => {
  it("is whole, whatever was saved", () => {
    expect(cleanPlatform(null)).toEqual(DEFAULT_PLATFORM);
    const s = cleanPlatform({
      plans: [
        {
          id: "A b!",
          name: "A",
          prices: {
            KES: { monthly: "1500", yearly: "" },
            USD: { monthly: -4 },
          },
        },
        { id: "x" },
      ],
      coupons: [
        { code: "ten", percent: 10 },
        { code: "no", percent: 0 },
      ],
      hidden: ["news", "dashboard", "sales"],
      trialDays: "abc",
    });
    expect(s.plans).toHaveLength(1);
    expect(s.plans[0]).toMatchObject({
      id: "a-b-",
      prices: { KES: { monthly: 1500, yearly: null } },
    });
    expect(s.plans[0].prices.USD).toBeUndefined();
    expect(s.coupons.map((c) => c.code)).toEqual(["TEN"]);
    expect(s.hidden).toEqual(["news"]);
    expect(s.trialDays).toBe(14);
  });

  it("never invents a price in another money", () => {
    const p = DEFAULT_PLATFORM.plans[1];
    expect(priceOf(p, "monthly", "USD")).toBe(19);
    expect(priceOf(p, "monthly", "KES")).toBeNull();
  });

  it("coupons end, and run out", () => {
    const s = cleanPlatform({
      coupons: [{ code: "TEN", percent: 10, until: "2027-01-02", maxUses: 2 }],
    });
    const on = Date.parse("2027-01-02T20:00:00Z");
    expect(couponFor("ten", s, 1, on)).toMatchObject({ percent: 10 });
    expect(couponFor("ten", s, 2, on)).toHaveProperty("error");
    expect(couponFor("ten", s, 0, on + 864e5)).toHaveProperty("error");
    expect(couponFor("zzz", s, 0, on)).toHaveProperty("error");
    expect(toPay(999, 33, "KES")).toBe(669);
    expect(toPay(19, 33, "USD")).toBe(12.73);
  });

  it("messages show on their days only", () => {
    const s = cleanPlatform({
      notices: [
        { title: "now" },
        { title: "later", from: "2027-02-01" },
        { title: "past", until: "2027-01-01" },
        { title: "off", on: false },
      ],
    });
    expect(
      activeNotices(s, Date.parse("2027-01-02T09:00:00Z")).map((n) => n.title),
    ).toEqual(["now"]);
  });
});

describe("a paid period", () => {
  const now = new Date("2027-01-31T10:00:00Z");
  it("ends with the month, not after it", () => {
    expect(paidUntil(null, "monthly", now).until.slice(0, 10)).toBe(
      "2027-02-28",
    );
    expect(paidUntil(null, "yearly", now).until.slice(0, 10)).toBe(
      "2028-01-31",
    );
  });
  it("is added to what is still paid", () => {
    expect(
      paidUntil("2027-03-10T00:00:00Z", "monthly", now).until.slice(0, 10),
    ).toBe("2027-04-10");
    expect(
      paidUntil("2026-12-10T00:00:00Z", "monthly", now).until.slice(0, 10),
    ).toBe("2027-02-28");
  });
});
