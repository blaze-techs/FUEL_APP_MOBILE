import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "..", "..");
const workflowDir = resolve(root, ".github/workflows");

/** Comment lines explain the trap and must not trip the guard; only live YAML counts. */
const stripComments = (source: string) =>
  source
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

const workflows = readdirSync(workflowDir)
  .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
  .map((file) => {
    const source = readFileSync(resolve(workflowDir, file), "utf8");
    return { file, source, code: stripComments(source) };
  });

describe("deploy reliability", () => {
  /**
   * GitHub reads `[skip ci]` from the whole commit message, including the body
   * a squash merge builds from every PR commit subject. A bot commit inside a
   * PR therefore suppressed every workflow for the merge: the code landed,
   * nothing deployed, and production quietly stayed on the previous build.
   * That is exactly what happened to the Sales Tracking release.
   */
  it("never emits a GitHub skip directive from a workflow", () => {
    const offenders = workflows
      .filter(({ code }) =>
        /\[skip ci\]|\[ci skip\]|\[no ci\]|\[skip actions\]/i.test(code),
      )
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it("keeps bot commits free of skip directives specifically", () => {
    const commits = workflows.flatMap(({ file, code }) =>
      (code.match(/git commit[^\n]*/g) || []).map((line) => ({ file, line })),
    );
    expect(commits.length).toBeGreaterThan(0);
    // Any bracketed skip token is a footgun, not just GitHub's own directives.
    expect(
      commits
        .filter(({ line }) => /\[\s*(?:skip|ci|no)[^\]]*\]/i.test(line))
        .map(({ file }) => file),
    ).toEqual([]);
  });

  /**
   * The freshness check has to survive a commit message that skips other
   * workflows, so it is cron-triggered rather than push-triggered.
   */
  it("verifies production from a trigger a commit message cannot skip", () => {
    const verify = workflows.find(
      (w) => w.file === "verify-production-commit.yml",
    );
    expect(verify).toBeDefined();
    expect(verify!.code).toMatch(/schedule:/);
    expect(verify!.code).toMatch(/cron:/);
    for (const host of [
      "fuel-app-mobile.pages.dev",
      "fuel-app-mobile.vercel.app",
      "fuelappmobile.leonibuyanawose.workers.dev",
    ])
      expect(verify!.code).toContain(host);
    // It must fail the run, not merely report.
    expect(verify!.code).toContain("exit 1");
  });

  it("keeps the deploy workflow able to verify the exact commit", () => {
    const deploy = workflows.find((w) => w.file === "deploy.yml");
    expect(deploy).toBeDefined();
    expect(deploy!.code).toContain("Verify exact commit on production");
    expect(deploy!.code).toContain("workflow_dispatch");
  });
});
