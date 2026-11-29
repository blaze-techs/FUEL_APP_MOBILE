import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  firstBackwardCounter,
  hasBackwardCounters,
  isBackwardCounter,
  meterDelta,
} from "@/react-app/lib/meter-delta";

const root = resolve(__dirname, "..", "..");
const tracking = readFileSync(
  resolve(root, "src/react-app/components/SalesTracking.tsx"),
  "utf8",
);

describe("meter delta", () => {
  it("is positive when the counter advances", () => {
    expect(meterDelta(62000, 62480)).toBe(480);
    expect(meterDelta(8500, 9020)).toBe(520);
  });

  it("is zero, not backward, for a shift that has not sold yet", () => {
    // FuelContext.inheritPumps seeds a new shift with opening === closing.
    // If equal readings counted as backward, no shift could ever be saved.
    const fresh = {
      openingKsh: 62480,
      closingKsh: 62480,
      openingL: 9020,
      closingL: 9020,
    };
    expect(meterDelta(fresh.openingKsh, fresh.closingKsh)).toBe(0);
    expect(isBackwardCounter(fresh)).toBe(false);
  });

  it("keeps the sign when the counter goes backwards", () => {
    // The defect this replaces: Math.abs() reported +480 sales from a
    // 62,480 -> 62,000 typo, so the error looked like a healthy shift.
    expect(meterDelta(62480, 62000)).toBe(-480);
    expect(isBackwardCounter({ openingKsh: 62480, closingKsh: 62000 })).toBe(
      true,
    );
  });

  it("treats a blanked closing reading as backward", () => {
    // Clearing an input yields "" -> Number("") is 0, which must not be read
    // as "sold nothing" and silently saved.
    expect(isBackwardCounter({ openingKsh: 62000, closingKsh: "" })).toBe(true);
    expect(isBackwardCounter({ openingL: 8500, closingL: null })).toBe(true);
  });

  it("handles the string values that come from number inputs", () => {
    expect(meterDelta("62000", "62480")).toBe(480);
    expect(
      isBackwardCounter({ openingKsh: "62480", closingKsh: "62000" }),
    ).toBe(true);
  });

  it("ignores unparseable values instead of producing NaN", () => {
    expect(meterDelta(undefined, undefined)).toBe(0);
    expect(meterDelta("abc", "def")).toBe(0);
    expect(isBackwardCounter({ openingKsh: "abc", closingKsh: 10 })).toBe(
      false,
    );
  });

  it("flags a shift when any single pump is backward", () => {
    const pumps = [
      { openingKsh: 100, closingKsh: 150 },
      { openingKsh: 200, closingKsh: 260 },
      { openingKsh: 300, closingKsh: 250 },
    ];
    expect(hasBackwardCounters(pumps)).toBe(true);
    expect(firstBackwardCounter(pumps)).toBe(2);
    expect(hasBackwardCounters([{ openingKsh: 100, closingKsh: 150 }])).toBe(
      false,
    );
    expect(hasBackwardCounters([])).toBe(false);
    expect(hasBackwardCounters(null)).toBe(false);
  });
});

describe("SalesTracking wiring", () => {
  it("uses the shared rule rather than an inline comparison", () => {
    expect(tracking).toContain("hasBackwardCounters");
    expect(tracking).toContain("meterDelta");
    // A re-inlined predicate would drift from the tested rule.
    expect(tracking).not.toMatch(/closingKsh\)\s*<\s*Number\(pump\.openingKsh/);
  });

  it("blocks save, print, export and share, not just one path", () => {
    // Saving is the dangerous one, but a report that prints or exports a
    // backward counter still publishes wrong money.
    const guards = tracking.match(/if \(hasBackwardPumpCounters\(\)\)/g) || [];
    expect(guards.length).toBeGreaterThanOrEqual(6);
  });

  it("never flattens a meter delta with Math.abs", () => {
    expect(tracking).not.toMatch(/salesL:\s*Math\.abs\(/);
    expect(tracking).not.toMatch(/salesKsh:\s*Math\.abs\(/);
  });
});
