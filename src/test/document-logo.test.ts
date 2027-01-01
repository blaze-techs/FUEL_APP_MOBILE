import { describe, expect, it } from "vitest";
import { clearBackground, fitInside } from "@/react-app/lib/document-logo";
import {
  isFiscal,
  realNumber,
  saleReceiptSums,
} from "@/react-app/lib/pos-receipt";

type Rgb = [number, number, number];
/** A picture of one colour with boxes of other colours on it. */
function picture(
  w: number,
  h: number,
  back: Rgb,
  boxes: Array<[number, number, number, number, Rgb]>,
  noise = 0,
) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let c = back;
      for (const [bx, by, bw, bh, col] of boxes)
        if (x >= bx && x < bx + bw && y >= by && y < by + bh) c = col;
      const n = noise ? ((x * 7 + y * 13) % (2 * noise + 1)) - noise : 0;
      px.set([c[0] + n, c[1] + n, c[2] + n, 255], (y * w + x) * 4);
    }
  return px;
}
const alpha = (px: Uint8ClampedArray, w: number, x: number, y: number) =>
  px[(y * w + x) * 4 + 3];

describe("the logo on documents", () => {
  it("loses a grey box, also with the noise of a JPEG, and the empty edge", () => {
    const px = picture(
      80,
      60,
      [225, 229, 236],
      [
        [20, 15, 40, 30, [20, 40, 140]],
        // The hole of a letter, in the colour of the box.
        [30, 20, 8, 8, [225, 229, 236]],
      ],
      4,
    );
    const box = clearBackground(px, 80, 60)!;
    expect(alpha(px, 80, 2, 2)).toBe(0);
    expect(alpha(px, 80, 33, 23)).toBe(0);
    expect(alpha(px, 80, 50, 40)).toBe(255);
    expect(box).toEqual({ x: 20, y: 15, w: 40, h: 30 });
  });

  it("keeps white parts inside the drawing", () => {
    const px = picture(
      80,
      60,
      [255, 255, 255],
      [
        [10, 10, 60, 40, [200, 20, 20]],
        [30, 20, 10, 10, [255, 255, 255]],
      ],
    );
    clearBackground(px, 80, 60);
    expect(alpha(px, 80, 0, 0)).toBe(0);
    expect(alpha(px, 80, 34, 24)).toBe(255);
  });

  it("leaves a pale logo on its dark background, and a photo as it is", () => {
    const pale = picture(
      40,
      40,
      [10, 20, 60],
      [[10, 10, 20, 20, [250, 250, 250]]],
    );
    const was = pale.slice();
    expect(clearBackground(pale, 40, 40)).toBeNull();
    expect(pale).toEqual(was);
    const photo = new Uint8ClampedArray(40 * 40 * 4).map((_, i) =>
      i % 4 === 3 ? 255 : (i * 37) % 251,
    );
    expect(clearBackground(photo, 40, 40)).toBeNull();
  });

  it("is never stretched", () => {
    expect(fitInside(300, 100, 50, 20)).toEqual({
      w: 50,
      h: expect.closeTo(16.67, 2),
    });
    expect(fitInside(100, 300, 50, 30)).toEqual({ w: 10, h: 30 });
    expect(fitInside(0, 0, 50, 30)).toEqual({ w: 0, h: 0 });
  });
});

describe("the receipt of a sale", () => {
  it("adds up: before VAT and VAT make the total", () => {
    expect(
      saleReceiptSums({
        total: 220.08,
        totalVat: 30.3559,
        items: [{ total: 220.08, vatCategory: "A" }],
      }),
    ).toEqual({ net: 189.72, vat: 30.36, taxed: 189.72 });
    expect(
      saleReceiptSums({
        total: 336,
        totalVat: 32,
        items: [
          { total: 232, vatCategory: "A" },
          { total: 104, vatCategory: "E" },
        ],
      }),
    ).toEqual({ net: 304, vat: 32, taxed: 200 });
  });

  it("is a tax invoice only when KRA signed it", () => {
    expect(isFiscal({ cuSignature: "0000000032FC2767" })).toBe(false);
    expect(isFiscal({ fiscal: false })).toBe(false);
    expect(isFiscal({ fiscal: true, cuSignature: "V249J39CFJ48HE2W" })).toBe(
      true,
    );
    expect(isFiscal({ cuSignature: "V249J39CFJ48HE2W" })).toBe(true);
  });

  it("prints no made-up numbers", () => {
    expect(realNumber("P000000000X")).toBe("");
    expect(realNumber("ETR-00000000")).toBe("");
    expect(realNumber("P012345678Z")).toBe("P012345678Z");
  });
});
