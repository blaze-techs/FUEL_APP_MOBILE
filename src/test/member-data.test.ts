import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const build = vi.fn(async (who: { allowedTabs: string[] }) => ({
  tabs: who.allowedTabs,
}));
vi.mock("../server/vercel-api/_lib/station-snapshot-for-grant.js", () => ({
  buildStationSnapshotForGrant: build,
}));
import {
  memberData,
  miniSitePut,
} from "@/server/vercel-api/_lib/integrations-core";

const S = "11111111-1111-4111-8111-111111111111";
let code: Record<string, unknown> | null;
let claim: string | null;
let calls: Array<{ url: string; method: string }>;

beforeEach(() => {
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  code = { id: "c1", owner_id: "o1", allowed_tabs: ["pump", "credit"] };
  claim = null;
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method || "GET";
      calls.push({ url, method });
      const say = (v: unknown, status = 200) =>
        new Response(JSON.stringify(v), { status });
      if (url.includes("verify_access_code")) {
        const b = JSON.parse(String(init.body));
        return say(b.p_password === "right" ? { accessCodeId: "c1" } : null);
      }
      if (url.includes("station_access_codes")) return say(code ? [code] : []);
      if (url.includes("/stations?")) return say([{ owner_id: "o1" }]);
      if (url.includes("minisite_slug_claims")) {
        if (method === "POST") claim ||= JSON.parse(String(init.body)).owner_id;
        return say(claim ? [{ owner_id: claim }] : []);
      }
      return say({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const signIn = (password: string) =>
  memberData({ stationId: S, username: "asha", password });

describe("figures for a member with a sign-in name", () => {
  it("refuses a wrong password", async () => {
    expect((await signIn("wrong")).success).toBe(false);
  });

  it("goes on with the pass, and stops when the sign-in is switched off", async () => {
    const first = (await signIn("right")) as { success: boolean; pass: string };
    expect(first.success).toBe(true);
    expect((await memberData({ pass: first.pass })).success).toBe(true);
    code = null;
    expect((await memberData({ pass: first.pass })).success).toBe(false);
  });

  it("refuses a pass that was changed", async () => {
    const { pass } = (await signIn("right")) as unknown as { pass: string };
    const [, mark] = pass.split(".");
    const other = Buffer.from(
      JSON.stringify({ c: "c2", s: S, e: Date.now() + 1e7 }),
    ).toString("base64url");
    expect((await memberData({ pass: `${other}.${mark}` })).success).toBe(
      false,
    );
    expect((await memberData({ pass: "x" })).success).toBe(false);
  });

  it("gives only the tabs that both lists allow", async () => {
    code!.scope_tabs = ["credit", "payroll"];
    expect(await signIn("right")).toMatchObject({
      snapshot: { tabs: ["credit"] },
    });
    code!.scope_tabs = ["payroll"];
    expect(await signIn("right")).toMatchObject({
      snapshot: { tabs: ["dashboard"] },
    });
  });
});

describe("putting a station page online from the server", () => {
  const put = (more: Record<string, unknown> = {}) =>
    miniSitePut({
      slug: "my-station",
      stationId: S,
      authenticatedUserId: "o1",
      doc: { name: "A" },
      ...more,
    });
  const stored = () =>
    calls.filter((c) => c.url.includes("/storage/")).map((c) => c.method);

  it("claims a free address and stores the page", async () => {
    expect((await put()).success).toBe(true);
    expect(stored()).toEqual(["POST"]);
  });
  it("leaves another station's address alone", async () => {
    claim = "o2";
    expect((await put()).success).toBe(false);
    expect((await put({ remove: true })).success).toBe(false);
    expect(stored()).toEqual([]);
  });
  it("refuses somebody who does not own the station", async () => {
    expect((await put({ authenticatedUserId: "o2" })).success).toBe(false);
    expect((await put({ slug: "../x" })).success).toBe(false);
    expect(stored()).toEqual([]);
  });
  it("takes a page offline", async () => {
    claim = "o1";
    expect((await put({ remove: true })).success).toBe(true);
    expect(stored()).toEqual(["DELETE"]);
  });
});
