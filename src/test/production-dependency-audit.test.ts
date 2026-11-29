import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const lock = JSON.parse(
  readFileSync(resolve(root, "package-lock.json"), "utf8"),
);
const lockRoot = lock.packages[""];

/** Resolved version recorded in the lockfile for a direct dependency. */
function resolvedVersion(name: string): string | undefined {
  return lock.packages[`node_modules/${name}`]?.version;
}

/**
 * `npm ci` refuses to install when package.json and package-lock.json disagree,
 * and every CI job installs with `npm ci`. That is what blocked the release: the
 * audit remediation edited package.json but the lockfile was never regenerated,
 * so the whole pipeline stopped at install and the audit could never be checked.
 */
describe("dependency lockfile is in sync with package.json", () => {
  it("declares the same production dependencies", () => {
    expect(lockRoot.dependencies ?? {}).toEqual(pkg.dependencies ?? {});
  });

  it("declares the same development dependencies", () => {
    expect(lockRoot.devDependencies ?? {}).toEqual(pkg.devDependencies ?? {});
  });

  it("resolves every declared dependency to a concrete version", () => {
    const declared = Object.keys(pkg.dependencies ?? {});
    const missing = declared.filter((name) => !resolvedVersion(name));
    expect(missing).toEqual([]);
  });
});

/**
 * The production audit gate is `npm audit --omit=dev --audit-level=high`, so a
 * build-time or server-only package sitting in `dependencies` puts advisories
 * that never reach a user's browser in front of the release gate.
 */
describe("production dependency tree carries no build-only tooling", () => {
  const buildOnly = [
    "vite-plugin-pwa",
    "firebase-admin",
    "@capacitor/cli",
    "@playwright/test",
  ];

  it("keeps build-time and test-only packages out of dependencies", () => {
    const misplaced = buildOnly.filter(
      (name) => name in (pkg.dependencies ?? {}),
    );
    expect(misplaced).toEqual([]);
  });

  it("keeps packages with no references in the codebase removed", () => {
    const unused = [
      "hono",
      "@hono/node-server",
      "@hono/vite-dev-server",
      "swagger-ui-react",
      "workbox-window",
    ];
    const present = unused.filter((name) => name in (pkg.dependencies ?? {}));
    expect(present).toEqual([]);
  });
});

/**
 * The remediated versions are what clears the high-severity advisories, so pin
 * them. A downgrade here silently reintroduces the release blocker.
 */
describe("remediated dependency versions stay patched", () => {
  const minimums: Record<string, string> = {
    "pdfjs-dist": "6.0.0",
    "@grpc/grpc-js": "1.13.6",
    protobufjs: "7.6.3",
    sharp: "0.35.5",
  };

  it("resolves each remediated package at or above the patched version", () => {
    for (const [name, floor] of Object.entries(minimums)) {
      const actual = resolvedVersion(name);
      expect(actual, `${name} is not installed`).toBeTruthy();
      const asNumbers = (v: string) => v.split("-")[0].split(".").map(Number);
      const [aMaj, aMin, aPat] = asNumbers(actual as string);
      const [fMaj, fMin, fPat] = asNumbers(floor);
      const atOrAbove =
        aMaj > fMaj ||
        (aMaj === fMaj && aMin > fMin) ||
        (aMaj === fMaj && aMin === fMin && aPat >= fPat);
      expect(atOrAbove, `${name}@${actual} is below the patched ${floor}`).toBe(
        true,
      );
    }
  });

  it("keeps the patched override floors declared", () => {
    expect(pkg.overrides["@grpc/grpc-js"]).toBeDefined();
    expect(pkg.overrides.protobufjs).toBeDefined();
    expect(pkg.overrides.sharp).toBeDefined();
  });
});
