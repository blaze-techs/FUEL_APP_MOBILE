import { beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "11111111-1111-4111-8111-111111111111";
const STATION = "22222222-2222-4222-8222-222222222222";

const store = new Map<string, unknown>();
let failOn = "";
vi.mock("@/react-app/lib/cloud-storage-service", () => ({
  default: {
    get: vi.fn(
      async (k: string, s?: string) => store.get(s ? `${k}__${s}` : k) ?? null,
    ),
    set: vi.fn(async (k: string, v: unknown, s?: string) => {
      if (k === failOn) throw new Error("offline");
      store.set(s ? `${k}__${s}` : k, v);
    }),
    delete: vi.fn(async (k: string, s?: string) => {
      store.delete(s ? `${k}__${s}` : k);
    }),
    getAll: vi.fn(async (prefix?: string) =>
      Object.fromEntries(
        [...store].filter(([k]) => !prefix || k.startsWith(prefix)),
      ),
    ),
  },
}));

import {
  createCloudBackup,
  eraseCloudData,
  readCloudBackup,
  restoreCloudBackup,
} from "@/react-app/lib/cloud-backup";
import {
  joinStoredKey,
  parseBackupKey,
  parseRowId,
} from "@/react-app/lib/stored-key";

beforeEach(() => {
  store.clear();
  failOn = "";
});

describe("stored keys", () => {
  it("splits station rows, account rows and foreign ids", () => {
    expect(parseRowId(`expenses_data__${OWNER}__${STATION}`, OWNER)).toEqual({
      key: "expenses_data",
      stationId: STATION,
    });
    expect(parseRowId(`app_theme__${OWNER}`, OWNER)).toEqual({
      key: "app_theme",
    });
    expect(parseRowId("something", OWNER)).toEqual({ key: "something" });
  });

  it("handles a key that itself contains the owner", () => {
    expect(
      parseRowId(
        `user_${OWNER}_${STATION}_compact__${OWNER}__${STATION}`,
        OWNER,
      ),
    ).toEqual({
      key: `user_${OWNER}_${STATION}_compact`,
      stationId: STATION,
    });
  });

  it("round-trips, and reads names written by older backups", () => {
    const k = { key: "customer_portal_ABC", stationId: STATION };
    expect(parseBackupKey(joinStoredKey(k))).toEqual(k);
    expect(parseBackupKey(`customer_portal_ABC__${OWNER}__${STATION}`)).toEqual(
      k,
    );
    expect(parseBackupKey("app_theme")).toEqual({ key: "app_theme" });
  });
});

describe("backup and restore", () => {
  it("brings back exactly what was erased, including plain values", async () => {
    store.set(`expenses_data__${STATION}`, [{ id: 1 }]);
    store.set(`punch_card_goal__${STATION}`, 100);
    store.set("app_theme", "dark");
    const before = new Map(store);
    const file = JSON.parse(JSON.stringify(await createCloudBackup()));

    expect(await eraseCloudData()).toBe(3);
    expect(store.size).toBe(0);

    expect(await restoreCloudBackup(readCloudBackup(file)!)).toEqual({
      restored: 3,
      failed: [],
    });
    expect(store).toEqual(before);
  });

  it("restores an old backup to the right station", async () => {
    const old = {
      source: "cloud",
      cloudData: { [`credit_accounts__${OWNER}__${STATION}`]: [{ id: "a" }] },
    };
    await restoreCloudBackup(readCloudBackup(old)!);
    expect([...store.keys()]).toEqual([`credit_accounts__${STATION}`]);
  });

  it("says what failed instead of claiming success", async () => {
    failOn = "b";
    expect(await restoreCloudBackup({ a: 1, b: 2 })).toEqual({
      restored: 1,
      failed: ["b"],
    });
  });

  it("does not mistake other files for a cloud backup", () => {
    expect(readCloudBackup({ appData: { clients: {} } })).toBeNull();
    expect(readCloudBackup([1])).toBeNull();
    expect(readCloudBackup("x")).toBeNull();
  });
});
