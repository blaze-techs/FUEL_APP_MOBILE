import { describe, expect, it } from "vitest";
import { contrastStretchRange } from "@/react-app/lib/ocr-service";

/** Build a histogram with `count` pixels at each listed luminance. */
const histogramOf = (bands: Array<[luminance: number, count: number]>) => {
  const hist = new Uint32Array(256);
  let total = 0;
  for (const [value, count] of bands) {
    hist[value] += count;
    total += count;
  }
  return { hist, total };
};

describe("contrastStretchRange", () => {
  it("finds the ink and paper ends of a photographed sheet", () => {
    // Grey paper ~190, ballpoint ~60, a little spread from shadows.
    const { hist, total } = histogramOf([
      [55, 400],
      [60, 2600],
      [70, 900],
      [180, 1200],
      [190, 4200],
      [200, 700],
    ]);
    const range = contrastStretchRange(hist, total);
    expect(range).not.toBeNull();
    expect(range!.lo).toBeGreaterThanOrEqual(55);
    expect(range!.lo).toBeLessThanOrEqual(70);
    expect(range!.hi).toBeGreaterThanOrEqual(190);
    expect(range!.hi).toBeLessThanOrEqual(200);
  });

  it("refuses to stretch a blank page into fake strokes", () => {
    // Everything within a few levels of white: nothing to read.
    const { hist, total } = histogramOf([
      [248, 5000],
      [250, 5000],
      [252, 5000],
    ]);
    expect(contrastStretchRange(hist, total)).toBeNull();
  });

  it("rejects a near-flat grey card", () => {
    const { hist, total } = histogramOf([
      [120, 3000],
      [130, 3000],
      [140, 3000],
    ]);
    expect(contrastStretchRange(hist, total)).toBeNull();
  });

  it("handles an empty histogram without dividing by zero", () => {
    expect(contrastStretchRange(new Uint32Array(256), 0)).toBeNull();
  });
});
