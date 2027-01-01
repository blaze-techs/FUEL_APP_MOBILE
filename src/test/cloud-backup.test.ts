import { beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "11111111-1111-4111-8111-111111111111";
const STATION = "22222222-2222-4222-8222-222222222222";

const store = new Map<string, unknown>();
let failOn = "";
let unread = false;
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
    hasOfflineWritesPending: () => false,
    getAll: vi.fn(async (prefix?: string) => {
      if (unread) throw new Error("offline");
      return Object.fromEntries(
        [...store].filter(([k]) => !prefix || k.startsWith(prefix)),
      );
    }),
  },
}));

import {
  compareBackup,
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
  unread = false;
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

  it("leaves passwords out of the file and keeps the saved ones", async () => {
    store.set(`mpesa_config__${STATION}`, {
      shortcode: "123",
      consumerSecret: "hidden",
      list: [{ id: "a", apiKey: "hidden too", name: "x" }],
    });
    store.set(`data_lock__${STATION}`, { hash: "h" });
    const file = await createCloudBackup();
    expect(JSON.stringify(file)).not.toContain("hidden");
    expect(Object.keys(file.data)).toEqual([`mpesa_config__${STATION}`]);
    await restoreCloudBackup(file.data);
    expect(store.get(`mpesa_config__${STATION}`)).toEqual({
      shortcode: "123",
      consumerSecret: "hidden",
      list: [{ id: "a", apiKey: "hidden too", name: "x" }],
    });
  });

  it("says what is different before anything is put back", async () => {
    store.set(`a__${STATION}`, [1, 2]);
    store.set(`b__${STATION}`, [1]);
    const { data } = await createCloudBackup();
    store.set(`a__${STATION}`, [1, 2, 3]);
    store.delete(`b__${STATION}`);
    const d = await compareBackup(data);
    expect(d.map((x) => [x.key, x.state, x.inFile, x.now])).toEqual([
      ["a", "different", 2, 3],
      ["b", "missing", 1, 0],
    ]);
  });

  it("never takes a failed reading for an empty account", async () => {
    store.set("a", 1);
    unread = true;
    await expect(createCloudBackup()).rejects.toThrow();
    await expect(eraseCloudData()).rejects.toThrow();
    expect(store.size).toBe(1);
  });

  it("erases one station only", async () => {
    store.set("account", 1);
    store.set(`a__${STATION}`, 1);
    expect(await eraseCloudData(STATION)).toBe(1);
    expect([...store.keys()]).toEqual(["account"]);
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
