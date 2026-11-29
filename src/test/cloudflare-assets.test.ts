import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const redirects = readFileSync(resolve(root, "public/_redirects"), "utf8");
const wrangler = JSON.parse(
  readFileSync(resolve(root, "wrangler.jsonc"), "utf8"),
);

/** Rule lines only: comments and blanks are not configuration. */
const rules = redirects
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "" && !line.startsWith("#"));

describe("Cloudflare static asset config", () => {
  /**
   * `wrangler deploy` validates `_redirects` server-side and rejects a wildcard
   * rewrite whose destination is `/index.html` or `/`:
   *
   *   Invalid _redirects configuration: Infinite loop detected in this rule.
   *   This would cause a redirect to strip `.html` or `/index` ... [100324]
   *
   * That failed the Worker production deploy job on every push to main, while
   * the Pages deploy still passed, so the breakage was easy to miss.
   */
  it("has no rewrite that Cloudflare rejects as an infinite loop", () => {
    const looping = rules.filter((line) => {
      const [from, to] = line.split(/\s+/);
      if (!from || !to) return false;
      return from.includes("*") && /^\/?(index\.html)?$/.test(to);
    });
    expect(looping).toEqual([]);
  });

  it("keeps the SPA fallback that replaces the removed rewrite", () => {
    // Without a catch-all rewrite, unknown paths are only served the app shell
    // because of this setting. Removing one without the other breaks deep links.
    expect(wrangler.assets.not_found_handling).toBe("single-page-application");
    expect(wrangler.assets.directory).toBe("./dist");
  });

  it("parses every rule as source, destination, optional status", () => {
    const malformed = rules.filter((line) => {
      const parts = line.split(/\s+/);
      return parts.length < 2 || parts.length > 3;
    });
    expect(malformed).toEqual([]);
  });
});
