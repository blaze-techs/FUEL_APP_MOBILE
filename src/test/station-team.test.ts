// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { figuresFrom } from "@/react-app/lib/station-figures";
import {
  DEFAULT_STATION_KEY,
  stationToOpen,
} from "@/react-app/lib/default-station";
import { inviteToken } from "@/react-app/components/stations/Shared";
import {
  coverOf,
  forgotten,
  missing,
  unanswered,
  workerResults,
  type Shift,
} from "@/react-app/lib/team";

const shift = (o: Partial<Shift>): Shift => ({
  id: "s",
  employeeName: "Ann",
  role: "",
  date: "2027-01-05",
  startTime: "06:00",
  endTime: "18:00",
  shiftType: "day",
  pumpAssigned: "",
  status: "scheduled",
  notes: "",
  ...o,
});
const at = (t: string) => new Date(t).getTime();

describe("figures of a station", () => {
  const now = new Date("2027-01-10T12:00:00");
  const pumps = (amount: number) => ({
    fuelPumpsByType: {
      petrol: [
        { id: "1", name: "Pump 1", salesL: amount / 100, salesKsh: amount },
      ],
    },
  });
  it("come from its own saved shifts", () => {
    const f = figuresFrom(
      {
        compact: {
          ...pumps(0),
          salesHistory: {
            "2027-01-10_Day": pumps(1000),
            "2027-01-06_Night": pumps(500),
            "2027-01-01_Day": pumps(300),
            "2026-12-20_Day": pumps(9000),
          },
          companyData: { contacts: "0700", kraPin: "X" },
        },
        fuels: [{ name: "Petrol", price: 180 }],
        credit: [{ balanceUsed: 70 }, { balanceUsed: -5 }],
        shifts: [{ status: "active" }],
      },
      { country: "KE" },
      now,
    );
    expect(f).toMatchObject({
      today: 1000,
      week: 1500,
      weekBefore: 300,
      month: 1800,
      owed: 70,
      hereNow: 1,
      lastShift: "2027-01-10",
    });
    expect(f.days).toHaveLength(14);
    expect(f.tasks).toEqual([]);
  });
  it("say what is missing, the urgent first", () => {
    const f = figuresFrom(
      {
        compact: { salesHistory: { "2027-01-02_Day": pumps(5) } },
        fuels: [{ name: "Diesel", price: 0 }],
        permits: [{ name: "Fire", expiryDate: "2026-12-31" }],
      },
      { country: "KE" },
      now,
    );
    expect(f.tasks[0].urgent).toBe(true);
    const all = f.tasks.map((t) => t.text).join("|");
    expect(all).toMatch(/Fire has run out/);
    expect(all).toMatch(/No shift was closed since 2027-01-02/);
    expect(all).toMatch(/Diesel: no price/);
    expect(all).toMatch(/No KRA PIN/);
    expect(
      figuresFrom({}, { country: "UG", phone: "1" }, now).tasks.map(
        (t) => t.text,
      ),
    ).not.toContain("No KRA PIN");
  });
});

describe("the station that opens first", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  it("is the chosen one at the start, and then the one in use", () => {
    localStorage.setItem(DEFAULT_STATION_KEY, "b");
    expect(stationToOpen("a", ["a", "b"])).toBe("b");
    expect(stationToOpen("a", ["a", "b"])).toBe("a");
  });
  it("is not one that is gone", () => {
    localStorage.setItem(DEFAULT_STATION_KEY, "x");
    expect(stationToOpen("a", ["a"])).toBe("a");
  });
});

it("reads the token from a link or alone", () => {
  expect(inviteToken("https://x.test/?invite=abc123&y=1")).toBe("abc123");
  expect(inviteToken(" abc123 ")).toBe("abc123");
  expect(inviteToken("https://x.test/other")).toBe("");
});

describe("today in the team", () => {
  const now = at("2027-01-05T10:00:00");
  it("knows who should be here, who forgot to sign out and what has no answer", () => {
    const list = [
      shift({ id: "late" }),
      shift({ id: "soon", startTime: "09:55" }),
      shift({ id: "old", date: "2027-01-03" }),
      shift({ id: "stuck", date: "2027-01-04", status: "active" }),
      shift({ id: "here", status: "active" }),
    ];
    expect(missing(list, now).map((s) => s.id)).toEqual(["late"]);
    expect(unanswered(list, now).map((s) => s.id)).toEqual(["old"]);
    expect(forgotten(list, now).map((s) => s.id)).toEqual(["stuck"]);
  });
  it("shows days without people and pumps without a person", () => {
    const c = coverOf(
      [
        shift({ pumpAssigned: "P1" }),
        shift({
          id: "2",
          date: "2027-01-06",
          pumpAssigned: "P2",
          startTime: "18:00",
          endTime: "06:00",
          shiftType: "night",
        }),
      ],
      [],
      [],
      ["2027-01-05", "2027-01-06", "2027-01-07"],
      ["P1", "P2", "P3"],
    );
    expect(c.map((d) => [d.daytime, d.night])).toEqual([
      [1, 0],
      [0, 1],
      [0, 0],
    ]);
    // P3 is never given to anybody, so it is not missing anybody either.
    expect(c[0].openPumps).toEqual(["P2"]);
  });
  it("counts one worker once, however the name is typed", () => {
    const r = workerResults(
      [
        shift({ status: "completed" }),
        shift({
          id: "2",
          date: "2027-01-06",
          employeeName: "ANN ",
          status: "absent",
        }),
      ],
      {},
      "2027-01-01",
      "2027-01-31",
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ worked: 1, absent: 1, planned: 2 });
  });
});
