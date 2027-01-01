import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: [] as any[],
  saves: [] as any[],
  onRead: () => {},
}));
vi.mock("@/supabase/client", async (original) => {
  const query = () => {
    let rows = [...db.rows];
    const q: any = {
      select: () => q,
      order: () => q,
      eq: (k: string, v: unknown) => (
        (rows = rows.filter((r) => r[k] === v)),
        q
      ),
      in: (k: string, v: unknown[]) => (
        (rows = rows.filter((r) => v.includes(r[k]))),
        q
      ),
      range: () => q,
      maybeSingle: async () => ({ data: structuredClone(rows[0] ?? null) }),
      then: (done: (v: unknown) => void) => {
        const data = structuredClone(rows);
        db.onRead();
        done({ data, error: null });
      },
    };
    return q;
  };
  const client = {
    from: query,
    rpc: async (_n: string, p: any) => {
      const row = db.rows.find((r) => r.id === p.p_id);
      if (row && row.version !== p.p_expected_version)
        return { data: { ok: false, version: row.version, data: row.data } };
      db.saves.push(p.p_id);
      Object.assign(row, { data: p.p_data, version: row.version + 1 });
      return { data: { ok: true, version: row.version } };
    },
    channel: () => {
      const c: any = { on: () => c, subscribe: () => c };
      return c;
    },
    removeChannel: () => {},
  };
  return { ...(await original<object>()), getSupabaseClient: () => client };
});

const OWNER = "11111111-1111-4111-8111-111111111111";
const ROW = `fuel_types_config__${OWNER}__st`;
const big = (price: number) =>
  Array.from({ length: 8 }, (_, i) => ({
    id: `f${i}`,
    name: `Fuel number ${i}`,
    price,
    description: "the same words again and again",
  }));

describe("saved rows are never replaced by older ones", () => {
  beforeEach(() => {
    db.saves.length = 0;
    db.onRead = () => {};
    db.rows = [
      { id: ROW, owner_id: OWNER, station_id: "st", version: 1, data: big(1) },
      { id: `tiny__${OWNER}`, owner_id: OWNER, version: 1, data: [1] },
    ];
    localStorage.setItem(
      "fuelpro_auth_identity",
      JSON.stringify({ id: OWNER }),
    );
  });

  it("compresses an old row, and leaves a small one alone", async () => {
    const { cloudStorageService: cloud } =
      await import("@/react-app/lib/cloud-storage-service");
    expect(await cloud.compressAllExistingData()).toEqual({
      scanned: 2,
      compressed: 1,
      skipped: 1,
    });
    expect(db.saves).toEqual([ROW]);
  });

  it("does not undo an edit made while it was reading", async () => {
    const { cloudStorageService: cloud } =
      await import("@/react-app/lib/cloud-storage-service");
    db.onRead = () => Object.assign(db.rows[0], { version: 2, data: big(9) });
    await cloud.compressAllExistingData();
    expect(db.saves).toEqual([]);
    expect(db.rows[0].data[0].price).toBe(9);
  });

  it("hands an open screen what changed while the phone slept", async () => {
    const { cloudStorageService: cloud } =
      await import("@/react-app/lib/cloud-storage-service");
    const seen: number[] = [];
    await cloud.get("fuel_types_config", "st");
    const stop = cloud.subscribe<any[]>("fuel_types_config", "st", (v) =>
      seen.push(v?.[0]?.price),
    );
    await new Promise((r) => setTimeout(r, 20));
    await cloud.catchUp();
    expect(seen).toEqual([]);
    Object.assign(db.rows[0], { version: 7, data: big(42) });
    await cloud.catchUp();
    await cloud.catchUp();
    expect(seen).toEqual([42]);
    stop();
  });
});
