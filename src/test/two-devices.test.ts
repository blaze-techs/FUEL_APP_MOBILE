import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeEdits,
  rulesFor,
  sameValue,
} from "@/react-app/lib/three-way-merge";

const db = vi.hoisted(() => ({
  row: null as null | { id: string; version: number; data: any },
  saves: 0,
  down: false,
  handlers: [] as Array<(p: any) => void>,
}));
vi.mock("@/supabase/client", async (original) => {
  const query = () => {
    const q: any = {
      select: () => q,
      eq: () => q,
      in: () => q,
      maybeSingle: async () => {
        if (db.down) throw new Error("network");
        return { data: structuredClone(db.row) };
      },
      then: (done: (v: unknown) => void) =>
        done({ data: db.row ? [structuredClone(db.row)] : [], error: null }),
    };
    return q;
  };
  const client = {
    from: query,
    rpc: async (_n: string, p: any) => {
      if (db.down) return { error: new Error("bad request") };
      await new Promise((r) => setTimeout(r, 5));
      if (db.row && p.p_expected_version !== db.row.version)
        return { data: { ok: false, ...structuredClone(db.row) } };
      db.saves += 1;
      db.row = {
        id: p.p_id,
        version: (db.row?.version ?? 0) + 1,
        data: structuredClone(p.p_data),
      };
      return { data: { ok: true, version: db.row.version } };
    },
    channel: () => {
      const c: any = {
        on: (_e: string, _f: unknown, cb: (p: any) => void) => (
          db.handlers.push(cb),
          c
        ),
        subscribe: () => c,
      };
      return c;
    },
    removeChannel: () => {},
  };
  return { ...(await original<object>()), getSupabaseClient: () => client };
});

const OWNER = "11111111-1111-4111-8111-111111111111";
const row = (id: string, amount = 1) => ({ id, amount });
const ids = (list: any) => list.map((r: any) => r.id);

describe("joining two people's edits", () => {
  const rules = rulesFor("user_x_compact");

  it("keeps new rows of both and the deletions of both", () => {
    expect(
      ids(
        mergeEdits(
          [row("a"), row("b"), row("c")],
          [row("n"), row("a"), row("b")],
          [row("a"), row("c"), row("m")],
        ),
      ),
    ).toEqual(["n", "a", "m"]);
  });

  it("adds up two changes of a balance, and never lowers a counter", () => {
    expect(
      mergeEdits(
        [{ id: "x", balanceUsed: 100, phone: "1" }],
        [{ id: "x", balanceUsed: 150, phone: "1" }],
        [{ id: "x", balanceUsed: 120, phone: "2" }],
      ),
    ).toEqual([{ id: "x", balanceUsed: 170, phone: "2" }]);
    expect(
      mergeEdits(
        { invoiceCounter: 5 },
        { invoiceCounter: 9 },
        { invoiceCounter: 6 },
      ),
    ).toEqual({ invoiceCounter: 9 });
  });

  it("keeps both shifts, and leaves the shift open here alone", () => {
    const base = {
      salesHistory: { d1: { a: 1 } },
      salesDate: "1",
      expenses: [],
    };
    const merged: any = mergeEdits<any>(
      base,
      {
        salesHistory: { d1: { a: 1 }, d2: { a: 2 } },
        salesDate: "9",
        expenses: [row("r")],
      },
      {
        salesHistory: { d1: { a: 1 }, d3: { a: 3 } },
        salesDate: "1",
        expenses: [row("l")],
      },
      rules,
    );
    expect(Object.keys(merged.salesHistory).sort()).toEqual(["d1", "d2", "d3"]);
    expect(merged.salesDate).toBe("1");
    expect(ids(merged.expenses)).toEqual(["l"]);
  });

  it("does not mind the order of the fields", () => {
    expect(
      sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }),
    ).toBe(true);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
  });
});

describe("the storage service with a second device", () => {
  let cloud: any;
  const ROW = `suppliers_data__${OWNER}__st`;
  const other = (data: any) => {
    db.row = { id: ROW, version: (db.row?.version ?? 0) + 1, data };
    for (const h of db.handlers)
      h({ eventType: "UPDATE", new: structuredClone(db.row) });
  };
  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    Object.assign(db, { saves: 0, down: false, handlers: [] });
    db.row = { id: ROW, version: 3, data: [row("a")] };
    localStorage.setItem(
      "fuelpro_auth_identity",
      JSON.stringify({ id: OWNER }),
    );
    cloud = (await import("@/react-app/lib/cloud-storage-service")).default;
  });
  const save = (v: any) => cloud.set("suppliers_data", v, "st");
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

  it("joins a row saved elsewhere, and shows it on the open screen", async () => {
    const seen = vi.fn();
    await cloud.get("suppliers_data", "st");
    cloud.subscribe("suppliers_data", "st", seen);
    db.row = { id: ROW, version: 4, data: [row("a"), row("b")] };
    await save([row("a"), row("c")]);
    expect(ids(db.row!.data)).toEqual(["a", "c", "b"]);
    expect(ids(seen.mock.lastCall![0])).toEqual(["a", "c", "b"]);
  });

  it("does not replace a record it never read", async () => {
    await save([row("z")]);
    expect(ids(db.row!.data).sort()).toEqual(["a", "z"]);
  });

  it("tells every screen of this device, once", async () => {
    const [one, two] = [vi.fn(), vi.fn()];
    await cloud.get("suppliers_data", "st");
    cloud.subscribe("suppliers_data", "st", one);
    cloud.subscribe("suppliers_data", "st", two);
    await save([row("q")]);
    await save([row("q")]);
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledWith([row("q")]);
    expect(db.saves).toBe(1);
  });

  it("saves quick edits in order, without bringing back a deleted row", async () => {
    await cloud.get("suppliers_data", "st");
    await Promise.all([
      save([row("a"), row("t")]),
      save([row("a"), row("t", 2)]),
      save([row("a")]),
    ]);
    expect(ids(db.row!.data)).toEqual(["a"]);
  });

  it("does not take its own save for a change from elsewhere", async () => {
    await cloud.get("suppliers_data", "st");
    const seen = vi.fn();
    cloud.subscribe("suppliers_data", "st", seen);
    await tick(5);
    await save([row("k")]);
    seen.mockClear();
    for (const h of db.handlers)
      h({ eventType: "UPDATE", new: structuredClone(db.row) });
    expect(seen).not.toHaveBeenCalled();
    other([row("k"), row("new")]);
    expect(ids(seen.mock.lastCall![0])).toEqual(["k", "new"]);
  });

  it("joins later when a screen has unsaved typing", async () => {
    await cloud.get("suppliers_data", "st");
    cloud.subscribe("suppliers_data", "st", () => false);
    await tick(5);
    other([row("a"), row("remote")]);
    await save([row("a"), row("typed")]);
    expect(ids(db.row!.data).sort()).toEqual(["a", "remote", "typed"]);
  });

  it("finds its cached value, and joins offline edits when back", async () => {
    await cloud.get("suppliers_data", "st");
    expect(cloud.getCached("suppliers_data", "st")).toEqual([row("a")]);
    db.down = true;
    await save([row("offline")]);
    db.down = false;
    db.row = { id: ROW, version: 8, data: [row("a"), row("online")] };
    expect(ids(await cloud.get("suppliers_data", "st"))).toEqual([
      "offline",
      "online",
    ]);
    await cloud.flushOfflineQueue();
    expect(ids(db.row!.data)).toEqual(["offline", "online"]);
  });
});
