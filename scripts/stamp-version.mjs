// Generates a deterministic build stamp and saves it for the post-build step.
// CI/deployment environments expose the source commit; use it so the deployed
// /version.json can be verified against the exact Git commit.
//
// Order matters: an explicit CI variable always wins, because the build can run
// in a checkout whose HEAD is not the commit being deployed (Vercel builds a
// merge ref, Cloudflare builds a branch). Only when no CI variable exists do we
// fall back to the local checkout, and only then to a timestamp.
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";

const root = path.resolve(process.cwd());

// Every environment that has deployed this app. WORKERS_CI_COMMIT_SHA is the one
// Cloudflare's own "Workers Builds" pipeline sets — without it that pipeline
// stamped a timestamp, deployed the same `fuelappmobile` Worker as our
// `wrangler deploy`, and raced it, so /version.json intermittently reported a
// timestamp and "Verify Cloudflare Worker exact commit" failed.
const CI_COMMIT_VARS = [
  "GITHUB_SHA",
  "VERCEL_GIT_COMMIT_SHA",
  "CF_PAGES_COMMIT_SHA",
  "WORKERS_CI_COMMIT_SHA",
  "CI_COMMIT_SHA",
  "COMMIT_SHA",
];

const fromEnv = CI_COMMIT_VARS.map((name) => process.env[name]).find(
  (value) =>
    typeof value === "string" && /^[0-9a-f]{7,40}$/i.test(value.trim()),
);

function fromGit() {
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^[0-9a-f]{40}$/i.test(head) ? head : "";
  } catch {
    return "";
  }
}

const version =
  fromEnv || fromGit() || new Date().toISOString().replace(/[:.]/g, "-");

fs.writeFileSync(path.join(root, ".build-version"), version);
console.log(`[version-stamp] .build-version written: ${version}`);
