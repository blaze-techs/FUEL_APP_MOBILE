import { describe, expect, it } from "vitest";
import {
  mergeScannedPumps,
  type PumpRow,
} from "@/react-app/lib/sales-scan-apply";

describe("numbered OCR meter identity", () => {
  it("matches nozzle 2 to an existing legacy AGO-2 row and retains its locked opening", () => {
    const row: PumpRow = {
      id: "AGO-2",
      name: "Diesel Nozzle 2",
      openingKsh: 233211934.83,
      closingKsh: 233211934.83,
      openingL: 1650455.78,
      closingL: 1650455.78,
      salesKsh: 0,
      salesL: 0,
    };
    const result = mergeScannedPumps({
      pumps: [
        {
          name: "2",
          fuelType: "diesel",
          openingReading: 233211954.83,
          closingReading: 233316718.16,
          openingLitres: 1650455.78,
          closingLitres: 1650903.23,
        },
      ],
      working: { petrol: [], diesel: [row] },
      fuelTypes: ["petrol", "diesel"],
      continuityLocked: true,
      makeId: (code, index) => code + "-" + index,
    });
    expect(result.matched).toBe(1);
    expect(result.created).toBe(0);
    expect(result.unmatched).toEqual([]);
    expect(result.working.diesel).toHaveLength(1);
    expect(result.working.diesel[0]).toMatchObject({
      id: "AGO-2",
      openingKsh: 233211954.83,
      closingKsh: 233316718.16,
      salesKsh: 104763.33,
      salesL: 447.45,
    });
  });
});
