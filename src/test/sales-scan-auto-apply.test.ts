import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A photographed sheet does not say which product a nozzle draws, so pump
 * placement needs the operator. The scan used to auto-apply on high confidence
 * and close the panel, which discarded those readings and then told the
 * operator to fix them in a Review screen it had already skipped. These
 * assertions keep the wiring honest.
 */
const source = readFileSync(
  "src/react-app/components/SalesTracking.tsx",
  "utf8",
);

describe("sales scan auto-apply wiring", () => {
  it("delegates pump placement to the tested merge helper", () => {
    expect(source).toContain("mergeScannedPumps({");
    expect(source).toContain("sales-scan-apply");
  });

  it("reports whether the operator still has readings to place", () => {
    expect(source).toContain("return { needsReview: pumpsNeedingReview > 0 };");
    expect(source).toContain("pumpsNeedingReview = merged.unmatched.length;");
  });

  it("does not auto-apply a scan that still needs the operator", () => {
    const handler = source.slice(
      source.indexOf("const handleScanDocument"),
      source.indexOf("const handleScanDocument") + 2200,
    );
    expect(handler).toContain("const { needsReview } = applyScannedData(");
    // The block itself must reopen Review: bounded, so a stray match later in
    // the file (e.g. the else branch) cannot make this pass vacuously.
    expect(handler).toMatch(
      /if \(needsReview\) \{\s*setShowScanPanel\(true\);\s*setScanStep\("review"\);\s*\}/,
    );
  });
});
