import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const tracking = readFileSync(
  resolve(root, "src/react-app/components/SalesTracking.tsx"),
  "utf8",
);

/**
 * The scan review is the only place an operator can see what the OCR actually
 * recovered before it drives the Sales / Pump Reading / Combined formats.
 * Every field those formats print must be visible and editable here, or a
 * figure can be silently dropped between the photo and the report.
 */
describe("scan review covers every field the formats print", () => {
  it("shows and edits per-pump counters", () => {
    expect(tracking).toMatch(/updateEditablePump/);
    expect(tracking).toMatch(/Opening KSh/);
    expect(tracking).toMatch(/Closing KSh/);
  });

  it("shows and edits the fuel prices the formats print", () => {
    expect(tracking).toMatch(/updateEditablePrice/);
    expect(tracking).toMatch(/Fuel prices \(\{currencySymbol\}\/L\)/);
  });

  it("shows and edits the tank dips the Pump Reading format prints", () => {
    expect(tracking).toMatch(/updateEditableTank/);
    expect(tracking).toMatch(/Tank dips \(L\)/);
  });

  it("shows expenses, till and cash", () => {
    expect(tracking).toMatch(/updateEditableExpense/);
    expect(tracking).toMatch(/Till\/M-Pesa/);
    expect(tracking).toMatch(/Cash/);
  });

  it("reports what was recovered so a partial scan is obvious", () => {
    expect(tracking).toMatch(/fuel prices/);
    expect(tracking).toMatch(/tank dips/);
    expect(tracking).toMatch(/No pump rows were recognised/);
  });

  it("surfaces figures the parser parked instead of hiding them", () => {
    expect(tracking).toMatch(/Other figures read from the sheet/);
  });
});
