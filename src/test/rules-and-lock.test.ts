import { describe, expect, it } from "vitest";
import {
  isOpen,
  isRight,
  openLock,
  waitSeconds,
  weakPassword,
  withPassword,
  wrongTry,
} from "@/react-app/lib/data-lock";
import {
  dueDay,
  fill,
  IDEAS,
  matches,
  MOST_AN_HOUR,
  tooMany,
  wrongRule,
  type Rule,
  type Run,
} from "@/react-app/lib/rules";
import {
  badAddress,
  FOLLOWABLE,
  messageOf,
  readHooks,
  wants,
} from "@/react-app/lib/web-events";
import {
  planState,
  stationOfReference,
} from "@/react-app/lib/subscription-service";
import { wrongCompany } from "@/react-app/components/GeneralSettings";

const change = {
  id: "1",
  at: "",
  by: "Asha",
  area: "Expenses",
  tab: "expenses",
  action: "added" as const,
  what: "expense Brooms",
};
const timed: Rule = {
  id: "r",
  name: "Evening",
  on: true,
  when: { kind: "time", days: [5], at: "18:30" },
  then: { kind: "show", text: "{alerts}" },
};
const run = (day?: string, at = new Date()): Run => ({
  id: "x",
  ruleId: "r",
  name: "",
  at: at.toISOString(),
  ok: true,
  text: "",
  day,
});

describe("rules", () => {
  it("follows the right changes only", () => {
    const r: Rule = {
      ...timed,
      when: {
        kind: "change",
        tab: "expenses",
        action: "added",
        word: "broom",
      },
    };
    expect(matches(r, change)).toBe(true);
    expect(matches({ ...r, on: false }, change)).toBe(false);
    expect(matches(r, { ...change, action: "deleted" })).toBe(false);
    expect(matches(r, { ...change, what: "expense Soap" })).toBe(false);
    expect(matches(r, { ...change, tab: "credit" })).toBe(false);
  });

  it("runs once on its day, also when the app opens late", () => {
    // 1 January 2027 is a Friday.
    const at = (h: number, m = 0) => new Date(2027, 0, 1, h, m);
    expect(dueDay(timed, [], at(18, 0))).toBeNull();
    expect(dueDay(timed, [], at(18, 30))).toBe("2027-01-01");
    expect(dueDay(timed, [], at(23, 50))).toBe("2027-01-01");
    expect(dueDay(timed, [], new Date(2027, 0, 2, 0, 10))).toBe("2027-01-01");
    expect(dueDay(timed, [], new Date(2027, 0, 2, 3))).toBeNull();
    expect(dueDay(timed, [run("2027-01-01")], at(19))).toBeNull();
    expect(dueDay(timed, [], new Date(2027, 0, 3, 19))).toBeNull();
  });

  it("stops a rule that runs away", () => {
    const many = Array.from({ length: MOST_AN_HOUR }, () => run());
    expect(tooMany(timed, many)).toBe(true);
    expect(tooMany(timed, many.slice(1))).toBe(false);
  });

  it("fills in the words and leaves unknown ones alone", () => {
    expect(fill("{who}: {what} {nope}", { who: "Asha", what: "x" })).toBe(
      "Asha: x {nope}",
    );
  });

  it("ships ready-made rules that are complete and can happen", () => {
    for (const i of IDEAS) {
      expect(wrongRule({ ...i, id: "x" })).toBeNull();
      if (i.when.kind === "change" && i.when.tab !== "*")
        expect(FOLLOWABLE.map(([id]) => id)).toContain(i.when.tab);
    }
  });
});

describe("webhooks", () => {
  it("accepts only addresses on the internet", () => {
    expect(badAddress("https://books.example.com/in")).toBeNull();
    for (const bad of [
      "books",
      "http://books.example.com",
      "https://localhost/x",
      "https://192.168.1.4/x",
      "https://169.254.169.254/latest",
    ])
      expect(badAddress(bad)).not.toBeNull();
  });

  it("leaves hooks of the old kind switched off", () => {
    const [old] = readHooks([
      { id: "1", url: "https://x.example", active: true, events: ["a.b"] },
    ]);
    expect(wants(old, change)).toBe(false);
    expect(wants({ ...old, active: true }, change)).toBe(true);
    expect(wants({ ...old, active: true, tabs: ["pos"] }, change)).toBe(false);
  });

  it("says what changed", () => {
    expect(messageOf("QA", [change])).toMatchObject({
      event: "expenses.added",
      summary: "expense Brooms added",
    });
    expect(messageOf("QA", [change, change])).toMatchObject({
      event: "changes",
    });
  });
});

describe("the data password", () => {
  it("is only right when it is right", async () => {
    const book = await withPassword({ tabs: ["payroll"] }, "station-77");
    expect(JSON.stringify(book)).not.toContain("station-77");
    expect(book.tabs).toEqual(["payroll"]);
    expect(await isRight(book, "station-77")).toBe(true);
    expect(await isRight(book, "station-78")).toBe(false);
    expect(await isRight({}, "")).toBe(false);
  });
  it("refuses weak ones", () => {
    expect(weakPassword("short", "short")).not.toBeNull();
    expect(weakPassword("aaaaaaaaa", "aaaaaaaaa")).not.toBeNull();
    expect(weakPassword("station-77", "station-7")).not.toBeNull();
    expect(weakPassword("station-77", "station-77")).toBeNull();
  });
  it("opens for one person and station, for a while", () => {
    openLock("a/1");
    expect(isOpen("a/1")).toBe(true);
    expect(isOpen("a/2")).toBe(false);
    expect(isOpen("a/1", Date.now() + 11 * 60_000)).toBe(false);
  });
  it("makes guessing slow", () => {
    for (let i = 0; i < 5; i++) wrongTry();
    expect(waitSeconds()).toBeGreaterThan(50);
  });
});

describe("the plan", () => {
  const s = {
    planId: "starter",
    billingPeriod: "monthly" as const,
    onTrial: true,
    trialStartedAt: null,
    trialEndsAt: "2027-01-10T00:00:00Z",
    subscriptionPaidUntil: null as string | null,
    currentPeriodStartedAt: null,
    hasActiveSubscription: false,
    subscriptionLapsed: false,
    createdAt: null,
  };
  it("goes by the dates", () => {
    const at = (d: string) => new Date(d).getTime();
    expect(planState(s, at("2027-01-01"))).toBe("trial");
    expect(planState(s, at("2027-01-11"))).toBe("ended");
    const paid = { ...s, subscriptionPaidUntil: "2027-02-01T00:00:00Z" };
    expect(planState(paid, at("2027-01-20"))).toBe("paid");
    expect(planState(paid, at("2027-02-02"))).toBe("ended");
  });
  it("reads the station out of a payment reference", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    expect(stationOfReference(`FUELPRO-${id}-${id}`)).toBe(id);
    expect(stationOfReference("FUELPRO-x")).toBeNull();
  });
});

describe("business details", () => {
  it("checks a KRA PIN only in Kenya", () => {
    expect(wrongCompany({ name: "A", kraPin: "123" }, true)).not.toBeNull();
    expect(wrongCompany({ name: "A", kraPin: "123" }, false)).toBeNull();
    expect(wrongCompany({ name: "A", kraPin: "P051234567X" }, true)).toBeNull();
    expect(wrongCompany({ name: "" }, true)).not.toBeNull();
  });
});
