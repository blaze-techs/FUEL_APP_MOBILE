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

  it("decides before applying, so Review still has the parsed result", () => {
    const handler = source.slice(
      source.indexOf("const handleScanDocument"),
      source.indexOf("const handleScanDocument") + 2600,
    );
    // Applying clears the scan result (resetScan), so a Review opened
    // afterwards renders empty. The dry run must come first.
    expect(handler).toMatch(
      /const needsPlacement =[\s\S]*scannedPumpsNeedReview\(\{[\s\S]*?\);/,
    );
    expect(handler).toMatch(
      /confidence === "high" && !needsPlacement\) \{\s*applyScannedData\(/,
    );
    const applyIndex = handler.indexOf("applyScannedData(extractedData)");
    const reviewIndex = handler.indexOf('setScanStep("review")');
    expect(applyIndex).toBeGreaterThan(-1);
    expect(reviewIndex).toBeGreaterThan(-1);
    // and the else branch must open Review with the panel visible
    expect(handler).toMatch(
      /\} else \{\s*setShowScanPanel\(true\);\s*setScanStep\("review"\);\s*\}/,
    );
  });
});
