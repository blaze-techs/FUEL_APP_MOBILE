// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  repairPictures,
  secondAddress,
  storedPicture,
} from "@/react-app/lib/stored-picture";
import { mayShow } from "../server/vercel-api/picture";
import { keepIn, zoomTo } from "@/react-app/components/PictureViewer";

vi.mock("@/supabase/client", () => ({
  getSupabaseClient: () => ({
    storage: {
      from: () => ({
        createSignedUrl: async (p: string) => ({
          data: { signedUrl: `https://x.test/signed/${p}` },
        }),
      }),
    },
  }),
}));
const LOGO =
  "https://x.test/storage/v1/object/public/fuelpro-files/logos/u1/a.png";

describe("uploaded pictures", () => {
  it("finds another address for a picture that does not open", async () => {
    expect(storedPicture("https://x.test/a.png")).toBeNull();
    expect(await secondAddress(LOGO)).toBe(
      "/api/picture?b=fuelpro-files&p=logos%2Fu1%2Fa.png",
    );
    expect(
      await secondAddress(LOGO.replace("logos/u1/a.png", "permits/u1/b.png")),
    ).toBe("https://x.test/signed/permits/u1/b.png");
  });

  it("gives visitors logos only, never a station's other files", () => {
    expect(mayShow("fuelpro-files", "logos/u1/a.png")).toBe(true);
    expect(mayShow("fuelpro-logos", "logos/u1/a.webp")).toBe(true);
    for (const [b, p] of [
      ["fuelpro-files", "permits/u1/a.png"],
      ["fuelpro-files", "logos/u1/../../permits/a.png"],
      ["fuelpro-files", "logos/u1/a.pdf"],
      ["fuelpro-customer-private", "logos/u1/a.png"],
      ["constructor", "logos/u1/a.png"],
    ])
      expect(mayShow(b, p)).toBe(false);
  });

  it("tries once more, and only then tells the screen", async () => {
    repairPictures();
    const img = document.createElement("img");
    const told = vi.fn();
    img.addEventListener("error", told);
    document.body.append(img);
    img.src = LOGO;
    img.dispatchEvent(new Event("error"));
    await vi.waitFor(() => expect(img.src).toContain("/api/picture"));
    expect(told).not.toHaveBeenCalled();
    img.dispatchEvent(new Event("error"));
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe("zoom", () => {
  const size = { w: 400, h: 300 };
  it("keeps the point under the finger in place", () => {
    const v = zoomTo({ zoom: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 }, size);
    expect(v).toEqual({ zoom: 2, x: -100, y: -50 });
  });
  it("stays between whole and five times, and on the screen", () => {
    expect(zoomTo({ zoom: 2, x: 9, y: 9 }, 0.5, { x: 0, y: 0 }, size)).toEqual({
      zoom: 1,
      x: 0,
      y: 0,
    });
    expect(keepIn({ zoom: 2, x: 999, y: -999 }, size)).toEqual({
      zoom: 2,
      x: 200,
      y: -150,
    });
  });
});
