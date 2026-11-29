import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const stamp = resolve(root, "scripts/stamp-version.mjs");
const out = resolve(root, ".build-version");

const CI_VARS = [
  "GITHUB_SHA",
  "VERCEL_GIT_COMMIT_SHA",
  "CF_PAGES_COMMIT_SHA",
  "WORKERS_CI_COMMIT_SHA",
  "CI_COMMIT_SHA",
  "COMMIT_SHA",
];

const SHA = "deadbeefcafe1234567890abcdef1234567890ab";

/** Run the real script with a clean environment plus the vars under test. */
function stampWith(env: Record<string, string>): string {
  const clean: Record<string, string> = { PATH: process.env.PATH ?? "" };
  for (const name of CI_VARS) delete clean[name];
  try {
    execFileSync("node", [stamp], {
      cwd: root,
      env: { ...clean, ...env },
      stdio: "ignore",
    });
    return readFileSync(out, "utf8").trim();
  } finally {
    if (existsSync(out)) rmSync(out);
  }
}

describe("build version stamp", () => {
  /**
   * Cloudflare's "Workers Builds" pipeline deploys the same `fuelappmobile`
   * Worker as our `wrangler deploy`. It sets WORKERS_CI_COMMIT_SHA, not
   * GITHUB_SHA, so ignoring it made that pipeline stamp a timestamp and race
   * ours — "Verify Cloudflare Worker exact commit" then failed intermittently.
   */
  it("honours the commit variable Cloudflare Workers Builds provides", () => {
    expect(stampWith({ WORKERS_CI_COMMIT_SHA: SHA })).toBe(SHA);
  });

  it.each(CI_VARS)("honours %s", (name) => {
    expect(stampWith({ [name]: SHA })).toBe(SHA);
  });

  it("prefers GITHUB_SHA over the other providers", () => {
    const version = stampWith({
      GITHUB_SHA: SHA,
      WORKERS_CI_COMMIT_SHA: "1111111111111111111111111111111111111111",
    });
    expect(version).toBe(SHA);
  });

  it("falls back to the checked-out commit, never a timestamp", () => {
    // A timestamp cannot be verified against a commit, which is the whole point
    // of /version.json.
    expect(stampWith({})).toMatch(/^[0-9a-f]{40}$/);
  });

  it("ignores a blank or malformed commit variable", () => {
    expect(stampWith({ GITHUB_SHA: "  " })).toMatch(/^[0-9a-f]{40}$/);
    expect(stampWith({ GITHUB_SHA: "not-a-sha" })).toMatch(/^[0-9a-f]{40}$/);
  });
});
