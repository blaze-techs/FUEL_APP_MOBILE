import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const css = readFileSync(resolve(root, "src/react-app/index.css"), "utf8");
const cropper = readFileSync(
  resolve(root, "src/react-app/components/ImageCropper.tsx"),
  "utf8",
);
const signature = readFileSync(
  resolve(root, "src/react-app/components/SignatureCanvas.tsx"),
  "utf8",
);

interface CssRule {
  selector: string;
  body: string;
}

/** Every `selector { ... }` pair, including rules nested in media queries. */
function rules(source: string): CssRule[] {
  const out: CssRule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) out.push({ selector: m[1].trim(), body: m[2] });
  return out;
}

describe("canvas sizing", () => {
  /**
   * A bare `canvas { height: 60px !important }` rule (three of them, in viewport
   * media queries) applied to EVERY canvas in the app. Measured on a 390x844
   * phone with a 1080x2400 photo the preview's bitmap was 270x601 but its
   * rendered box was 270x60, so the photo was letterboxed into a sliver. The
   * same rules flattened QR codes and signature pads. Canvases must size
   * themselves.
   */
  it("has no global canvas rule that sets a size", () => {
    const offenders = rules(css)
      .filter((rule) =>
        rule.selector
          .split(",")
          .some((sel) => sel.trim().toLowerCase() === "canvas"),
      )
      .filter((rule) =>
        /(^|[;\s])(height|max-height|max-width|width)\s*:/.test(rule.body),
      )
      .map((rule) => `canvas { ${rule.body.trim().replace(/\s+/g, " ")} }`);

    expect(offenders).toEqual([]);
  });

  it("keeps the scoped canvas rule that only sets a background", () => {
    // html.dark canvas { background-color: transparent } is intentional (chart
    // cards) and cannot affect layout.
    const scoped = rules(css).filter((r) =>
      /html\.dark\s+canvas/.test(r.selector),
    );
    expect(scoped.length).toBeGreaterThan(0);
    for (const rule of scoped) {
      expect(rule.body).not.toMatch(
        /(^|[;\s])(height|max-height|width|max-width)\s*:/,
      );
    }
  });

  it("sizes the cropper preview from its measured container", () => {
    expect(cropper).toContain("canvasContainerRef");
    expect(cropper).toContain("ResizeObserver");
  });

  it("does not letterbox the cropper preview with object-fit caps", () => {
    // A max-height/object-fit cap on a canvas whose height is clamped turns the
    // photo into a small centred sliver instead of letting the box keep its
    // aspect ratio.
    expect(cropper).not.toContain("objectFit");
    expect(cropper).not.toContain("object-contain");
    expect(cropper).not.toContain("max-h-full");
  });

  it("leaves the signature pad styling with its own component", () => {
    // The removed global skin used to provide its border/background.
    expect(signature).toContain("border");
    expect(signature).toContain("rounded-lg");
    expect(signature).toContain("bg-white");
  });
});
