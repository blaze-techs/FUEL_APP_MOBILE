/**
 * Data Management Center: what is stored, backups, this device, and the
 * password for the parts that can do harm.
 *
 * What was taken out, and why: the "standalone website" (a web page with the
 * whole business in it that anybody could open), the "complete" backup of the
 * screen's memory (it left most records out), loading raw browser storage from
 * a file, and a sync button that only marked changes as sent.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Database,
  Download,
  Eye,
  HardDrive,
  KeyRound,
  RefreshCw,
  Save,
  Smartphone,
  Table,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from "lucide-react";
import BackupStatus from "@/react-app/components/BackupStatus";
import DataLock, { useDataLock } from "@/react-app/components/DataLock";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { KINDS } from "@/react-app/lib/activity-log";
import { triggerSoftReload } from "@/react-app/lib/app-reloader";
import {
  compareBackup,
  downloadCloudBackup,
  entries,
  eraseCloudData,
  readCloudBackup,
  restoreCloudBackup,
  withoutSecrets,
  type Difference,
} from "@/react-app/lib/cloud-backup";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import {
  closeLock,
  isAccountPassword,
  isRight,
  LOCKABLE,
  weakPassword,
  withPassword,
} from "@/react-app/lib/data-lock";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { parseBackupKey } from "@/react-app/lib/stored-key";
import { toastError, toastInfo, toastSuccess } from "@/react-app/lib/toast";

type View = "overview" | "backup" | "records" | "device" | "password";
const TABS = [
  { id: "overview", label: "What is stored", icon: HardDrive },
  { id: "backup", label: "Backup and restore", icon: Save },
  { id: "records", label: "Records", icon: Table },
  { id: "device", label: "This device", icon: Smartphone },
  { id: "password", label: "Password", icon: KeyRound },
];
/** Names that older links use. */
const OLD: Record<string, string> = {
  recovery: "backup",
  sync: "device",
  cloud: "device",
  storage: "device",
  diagnostics: "device",
};

interface Row {
  name: string;
  key: string;
  stationId?: string;
  area: string;
  title: string;
  count: number;
  size: number;
  value: unknown;
}
const words = (key: string) =>
  key
    .replace(/^fuelpro_/, "")
    .replace(/_(data|v\d+)$/, "")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
const sizeText = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;
function describe(name: string, value: unknown): Row {
  const { key, stationId } = parseBackupKey(name);
  const kind = /^user_.*_compact$/.test(key)
    ? { area: "Sales and station", one: "Main records" }
    : key.startsWith("activity_log_")
      ? { area: "Audit Trail", one: `changes in ${key.slice(13)}` }
      : KINDS[key];
  return {
    name,
    key,
    stationId,
    area: kind?.area || "Other",
    title: kind ? kind.one.replace(/^./, (c) => c.toUpperCase()) : words(key),
    count: entries(value),
    size: JSON.stringify(value ?? null).length,
    value,
  };
}

function useRecords() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false);
    try {
      const all = await cloudStorageService.getAll<unknown>(undefined, {
        throwOnFailure: true,
      });
      setRows(Object.entries(all).map(([n, v]) => describe(n, v)));
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void load(), [load]);
  return { rows, failed, load };
}

export default function DataManager() {
  const { hasPermission } = usePermissions();
  const [view, setView] = useState<View>("overview");
  useSubTabDeepLink("data", (v: string) => setView((OLD[v] || v) as View));
  const may = hasPermission("canManageCloud");
  const no = (
    <Empty>
      Your role does not include backups and records. Ask the owner if you need
      them.
    </Empty>
  );
  return (
    <div className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
          <Database size={22} /> Data Management Center
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          What the app keeps for you, and how to keep it safe.
        </p>
      </div>
      <BackupStatus />
      <SubTabBar
        host="data"
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
      />
      {view === "overview" && <Overview />}
      {view === "backup" &&
        (may ? (
          <DataLock title="Backup and restore">
            <Backup />
          </DataLock>
        ) : (
          no
        ))}
      {view === "records" &&
        (may ? (
          <DataLock title="Records">
            <Records />
          </DataLock>
        ) : (
          no
        ))}
      {view === "device" && <Device />}
      {view === "password" && <Password />}
    </div>
  );
}

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const h3 = "mb-1 font-semibold text-gray-900 dark:text-white";
const text = "text-sm text-gray-700 dark:text-gray-200";

function Loading({
  failed,
  again,
}: {
  failed: boolean;
  again: () => Promise<void>;
}) {
  return failed ? (
    <div className={`${box} flex flex-wrap items-center gap-3`}>
      <p className={`${text} flex-1`}>
        The records could not be read. Check your connection.
      </p>
      <button
        type="button"
        className="btn btn-outline"
        onClick={() => void again()}
      >
        <RefreshCw size={16} /> Try again
      </button>
    </div>
  ) : (
    <p className={text}>Reading your records…</p>
  );
}

function Overview() {
  const { stations } = useStations();
  const { rows, failed, load } = useRecords();
  const areas = useMemo(() => {
    const m = new Map<string, { sets: number; count: number; size: number }>();
    for (const r of rows || []) {
      const a = m.get(r.area) || { sets: 0, count: 0, size: 0 };
      a.sets += 1;
      a.count += r.count;
      a.size += r.size;
      m.set(r.area, a);
    }
    return [...m].sort((a, b) => b[1].size - a[1].size);
  }, [rows]);
  if (!rows) return <Loading failed={failed} again={load} />;
  const size = rows.reduce((n, r) => n + r.size, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Sets of records" value={rows.length} />
        <Stat label="Size" value={sizeText(size)} note="before packing" />
        <Stat
          label="Stations"
          value={
            new Set(rows.map((r) => r.stationId).filter(Boolean)).size || 1
          }
        />
        <Stat
          label="Waiting to be sent"
          value={cloudStorageService.pendingOfflineOps()}
          tone={cloudStorageService.pendingOfflineOps() ? "warn" : "good"}
        />
      </div>
      {!rows.length && <Empty>Nothing is stored yet.</Empty>}
      <ul className={`${box} divide-y divide-gray-100 dark:divide-gray-700`}>
        {areas.map(([area, a]) => (
          <li
            key={area}
            className="flex flex-wrap justify-between gap-x-4 py-2 text-sm"
          >
            <span className="font-medium text-gray-900 dark:text-white">
              {area}
            </span>
            <span className="tabular-nums text-gray-600 dark:text-gray-300">
              {a.count.toLocaleString()} entries · {sizeText(a.size)}
            </span>
          </li>
        ))}
      </ul>
      {(stations || []).length > 1 && (
        <p className="text-xs text-gray-600 dark:text-gray-300">
          This counts all your stations together.
        </p>
      )}
    </div>
  );
}

function Backup() {
  const { currentStation } = useStations();
  const { isOwner } = usePermissions();
  const [busy, setBusy] = useState("");
  const [found, setFound] = useState<{
    file: string;
    at?: string;
    records: Record<string, unknown>;
    diff: Difference[];
  } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState(false);
  const [erase, setErase] = useState<"" | "station" | "all">("");
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);

  const save = async (stationId?: string) => {
    setBusy("save");
    try {
      const n = await downloadCloudBackup(
        stationId
          ? `fuelpro-${(currentStation?.name || "station").replace(/[^\p{L}\d]+/gu, "-")}-${todayLocalISO()}.json`
          : `fuelpro-cloud-backup-${todayLocalISO()}.json`,
        stationId,
      );
      if (n) toastSuccess(`Saved ${n} sets of records.`);
      else toastInfo("There is nothing to save yet.");
      return true;
    } catch {
      toastError("The backup failed. Check your connection and try again.");
      return false;
    } finally {
      setBusy("");
    }
  };
  const read = async (file?: File) => {
    if (!file) return;
    setBusy("read");
    setFound(null);
    try {
      const json = JSON.parse(await file.text());
      const records = readCloudBackup(json);
      if (!records)
        return toastError(
          "This is not a FuelPro backup file, or it was made by a very old version.",
        );
      const diff = await compareBackup(records);
      setFound({ file: file.name, at: json.exportedAt, records, diff });
      // What is the same needs nothing. What is missing is the usual reason.
      setChosen(
        new Set(diff.filter((d) => d.state === "missing").map((d) => d.name)),
      );
    } catch (e) {
      toastError(
        e instanceof SyntaxError
          ? "This file is damaged or is not a backup."
          : "The file could not be compared. Check your connection.",
      );
    } finally {
      setBusy("");
      if (input.current) input.current.value = "";
    }
  };
  const restore = async () => {
    if (!found) return;
    setAsk(false);
    // A copy of what is there now comes first: this can then be undone.
    if (!(await save())) return;
    setBusy("restore");
    const { restored, failed } = await restoreCloudBackup(
      Object.fromEntries(
        Object.entries(found.records).filter(([n]) => chosen.has(n)),
      ),
    );
    setBusy("");
    if (failed.length)
      return toastError(
        `${restored} sets were restored, ${failed.length} were not: ${failed
          .slice(0, 4)
          .map(words)
          .join(", ")}. Check your connection and restore again.`,
      );
    toastSuccess(`${restored} sets were restored. Loading them…`);
    triggerSoftReload(1500);
  };
  const wipe = async () => {
    if (!(await save())) return;
    setBusy("erase");
    try {
      const n = await eraseCloudData(
        erase === "station" ? currentStation?.id : undefined,
      );
      for (const key of Object.keys(localStorage))
        if (
          !["fuelpro_auth_identity", "fuelpro_token"].includes(key) &&
          (key.startsWith("fuelpro_") || /^user_.*_compact$/.test(key)) &&
          (erase === "all" || key.includes(currentStation?.id || "\u0000"))
        )
          localStorage.removeItem(key);
      toastSuccess(`${n} sets of records were deleted.`);
      triggerSoftReload(1200);
    } catch (e) {
      toastError(
        e instanceof Error ? e.message : "The records could not be deleted.",
      );
    } finally {
      setBusy("");
      setErase("");
    }
  };
  const label: Record<Difference["state"], string> = {
    missing: "Not in the app now",
    different: "Different now",
    same: "The same",
  };
  const list = found
    ? [...found.diff].sort(
        (a, b) =>
          ["missing", "different", "same"].indexOf(a.state) -
          ["missing", "different", "same"].indexOf(b.state),
      )
    : [];
  return (
    <div className="space-y-4">
      <section className={box}>
        <h3 className={h3}>Save a copy</h3>
        <p className={`${text} mb-3`}>
          A file with the records of every part of the app. Passwords and keys
          of your payment and other services are left out. Keep the file where
          only you can open it.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy}
            onClick={() => void save()}
          >
            <Download size={16} /> {busy === "save" ? "Saving…" : "Everything"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!!busy || !currentStation}
            onClick={() => void save(currentStation?.id)}
          >
            <Download size={16} /> Only {currentStation?.name || "this station"}
          </button>
        </div>
      </section>

      <section className={box}>
        <h3 className={h3}>Restore from a file</h3>
        <p className={`${text} mb-3`}>
          You see what is different first, and choose what to put back.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!!busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={16} />
          {busy === "read" ? "Comparing…" : "Choose a backup file"}
        </button>
        <input
          ref={input}
          type="file"
          data-intake="off"
          accept=".json,application/json"
          aria-label="Backup file"
          className="hidden"
          onChange={(e) => void read(e.target.files?.[0])}
        />
        {found && (
          <div className="mt-3 space-y-2">
            <p className={text}>
              {found.file}
              {found.at && `, made ${new Date(found.at).toLocaleString()}`}
            </p>
            <ul className="max-h-96 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-700">
              {list.map((d) => {
                const r = describe(d.name, null);
                return (
                  <li key={d.name}>
                    <label className="flex items-center gap-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        checked={chosen.has(d.name)}
                        disabled={d.state === "same"}
                        onChange={() =>
                          setChosen((s) => {
                            const n = new Set(s);
                            if (!n.delete(d.name)) n.add(d.name);
                            return n;
                          })
                        }
                      />
                      <span className="min-w-0 flex-1 break-words text-gray-900 dark:text-white">
                        {r.area === "Other" ? "" : `${r.area}: `}
                        {r.title}
                      </span>
                      <span className="text-right text-gray-600 dark:text-gray-300">
                        {label[d.state]}
                        {d.state === "different" &&
                          ` (${d.inFile} in the file, ${d.now} now)`}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!busy || !chosen.size}
              onClick={() => setAsk(true)}
            >
              {busy === "restore"
                ? "Restoring…"
                : `Restore ${chosen.size} chosen`}
            </button>
          </div>
        )}
      </section>

      {isOwner && (
        <section className={`${box} border-red-300 dark:border-red-800`}>
          <h3 className={h3}>Delete records</h3>
          <p className={`${text} mb-3`}>
            A copy is saved on this device first. After that the records are
            gone from every device.
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                [
                  "station",
                  `Delete the records of ${currentStation?.name || "this station"}`,
                ],
                ["all", "Delete everything"],
              ] as const
            ).map(([id, name]) => (
              <button
                key={id}
                type="button"
                className="btn btn-outline text-red-700 dark:text-red-300"
                disabled={!!busy}
                onClick={() => {
                  setErase(id);
                  setTyped("");
                }}
              >
                <Trash2 size={16} /> {name}
              </button>
            ))}
          </div>
          {erase && (
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void wipe();
              }}
            >
              <Field
                label={`Type DELETE to delete ${erase === "all" ? "the records of all your stations" : `the records of ${currentStation?.name || "this station"}`}`}
              >
                <input
                  className={inputClass}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
              </Field>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={typed.trim() !== "DELETE" || !!busy}
                  className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {busy === "erase" ? "Deleting…" : "Delete for good"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setErase("")}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      {ask && (
        <Ask
          title={`Put back ${chosen.size} sets of records?`}
          yes="Save a copy and restore"
          onNo={() => setAsk(false)}
          onYes={() => void restore()}
        >
          What is in the file takes the place of what is there now. A copy of
          today's records is saved on this device first.
        </Ask>
      )}
    </div>
  );
}

/** A table for people: lists of records as rows, one column for each field. */
function toRows(value: unknown): (string | number)[][] | null {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.entries(value).map(([id, v]) =>
          v && typeof v === "object" && !Array.isArray(v)
            ? { name: id, ...v }
            : { name: id, value: v },
        )
      : null;
  if (!list?.length) return null;
  const rows = list.map((x) =>
    x && typeof x === "object" ? (x as Record<string, unknown>) : { value: x },
  );
  const heads = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return [
    heads,
    ...rows.map((r) =>
      heads.map((h) => {
        const v = r[h];
        return v === null || v === undefined
          ? ""
          : typeof v === "number"
            ? v
            : typeof v === "object"
              ? JSON.stringify(v)
              : String(v);
      }),
    ),
  ];
}

function Records() {
  const { stations } = useStations();
  const { isOwner } = usePermissions();
  const { rows, failed, load } = useRecords();
  const [q, setQ] = useState("");
  const [seen, setSeen] = useState<Row | null>(null);
  const [gone, setGone] = useState<Row | null>(null);
  if (!rows) return <Loading failed={failed} again={load} />;
  const station = (id?: string) =>
    id ? stations?.find((s) => s.id === id)?.name || "Another station" : "";
  const list = rows
    .filter((r) =>
      `${r.area} ${r.title} ${r.key} ${station(r.stationId)}`
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => a.area.localeCompare(b.area) || b.size - a.size);
  const file = (r: Row) =>
    `${words(r.key).replace(/\W+/g, "-")}-${todayLocalISO()}`;
  const csv = (r: Row) => {
    const t = toRows(withoutSecrets(r.value));
    if (t) downloadCsv(`${file(r)}.csv`, t);
    else toastInfo("There are no rows in this set.");
  };
  return (
    <div className="space-y-3">
      <input
        className={inputClass}
        type="search"
        aria-label="Look for records"
        placeholder="Look for records"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {!list.length && <Empty>Nothing found.</Empty>}
      <ul className="space-y-2">
        {list.map((r) => (
          <li key={r.name} className={`${box} flex flex-wrap gap-2 p-3`}>
            <div className="min-w-0 flex-1 basis-48">
              <p className="break-words font-medium text-gray-900 dark:text-white">
                {r.title}
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {[
                  r.area,
                  station(r.stationId),
                  `${r.count} entries`,
                  sizeText(r.size),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setSeen(seen?.name === r.name ? null : r)}
                aria-expanded={seen?.name === r.name}
              >
                <Eye size={16} /> Look
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => csv(r)}
              >
                <Download size={16} /> CSV
              </button>
              {isOwner && (
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Delete ${r.title}`}
                  onClick={() => setGone(r)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
            {seen?.name === r.name && (
              <pre className="max-h-80 w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 text-xs text-gray-800 dark:bg-gray-900 dark:text-gray-100">
                {JSON.stringify(withoutSecrets(r.value), null, 2)?.slice(
                  0,
                  20000,
                )}
              </pre>
            )}
          </li>
        ))}
      </ul>
      {gone && (
        <Ask
          title={`Delete “${gone.title}”?`}
          yes="Save a copy and delete"
          onNo={() => setGone(null)}
          onYes={async () => {
            const r = gone;
            setGone(null);
            const url = URL.createObjectURL(
              new Blob(
                [
                  JSON.stringify(
                    {
                      version: "fuelpro-cloud-backup-2.0",
                      exportedAt: new Date().toISOString(),
                      keyCount: 1,
                      data: { [r.name]: withoutSecrets(r.value) },
                    },
                    null,
                    2,
                  ),
                ],
                { type: "application/json" },
              ),
            );
            const a = document.createElement("a");
            a.href = url;
            a.download = `${file(r)}.json`;
            a.click();
            URL.revokeObjectURL(url);
            await cloudStorageService.delete(r.key, r.stationId);
            toastSuccess("Deleted. The saved file can bring it back.");
            await load();
          }}
        >
          {gone.count} entries are deleted from every device. A copy that you
          can restore is saved on this device first.
        </Ask>
      )}
    </div>
  );
}

function Device() {
  const [online, setOnline] = useState(navigator.onLine);
  const [waiting, setWaiting] = useState(
    cloudStorageService.pendingOfflineOps(),
  );
  const [live, setLive] = useState(cloudStorageService.isRealtimeEnabled());
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  useEffect(() => {
    const look = () => {
      setOnline(navigator.onLine);
      setWaiting(cloudStorageService.pendingOfflineOps());
    };
    const t = setInterval(look, 3000);
    window.addEventListener("online", look);
    window.addEventListener("offline", look);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", look);
      window.removeEventListener("offline", look);
    };
  }, []);
  const send = async () => {
    setBusy("send");
    const left = await cloudStorageService.flushOfflineQueue().catch(() => -1);
    setWaiting(cloudStorageService.pendingOfflineOps());
    setBusy("");
    if (left === 0) toastSuccess("Everything was sent.");
    else toastError("Some changes could not be sent yet. They are kept here.");
  };
  /** Writes a small record, reads it back and deletes it. */
  const test = async () => {
    setBusy("test");
    setResult(null);
    const key = "connection_test";
    const at = Date.now();
    try {
      await cloudStorageService.set(key, { at }, undefined, {
        throwOnFailure: true,
        quiet: true,
      });
      cloudStorageService.clearCache(key);
      const back = await cloudStorageService.get<{ at: number }>(key);
      await cloudStorageService.delete(key);
      if (back?.at !== at) throw new Error("other value");
      setResult({
        ok: true,
        text: `Saving and reading works (${((Date.now() - at) / 1000).toFixed(1)} seconds).`,
      });
    } catch {
      setResult({
        ok: false,
        text: "Saving or reading did not work. What you type is kept on this device and sent later.",
      });
    } finally {
      setBusy("");
    }
  };
  const fresh = () => {
    if (cloudStorageService.hasOfflineWritesPending())
      return toastError("Send the waiting changes first, or they are lost.");
    for (const k of Object.keys(localStorage))
      if (/^fuelpro_(cloud|kv)_/.test(k)) localStorage.removeItem(k);
    cloudStorageService.invalidate();
    triggerSoftReload(300);
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <Stat
          label="Connection"
          value={online ? "Online" : "Offline"}
          tone={online ? "good" : "warn"}
        />
        <Stat
          label="Changes waiting to be sent"
          value={waiting}
          tone={waiting ? "warn" : "good"}
        />
      </div>
      <section className={box}>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!waiting || !!busy || !online}
            onClick={() => void send()}
          >
            <Upload size={16} /> {busy === "send" ? "Sending…" : "Send now"}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!!busy}
            onClick={() => void test()}
          >
            {online ? <Wifi size={16} /> : <WifiOff size={16} />}
            {busy === "test" ? "Testing…" : "Test the connection"}
          </button>
          <button type="button" className="btn btn-outline" onClick={fresh}>
            <RefreshCw size={16} /> Load everything again
          </button>
        </div>
        {result && (
          <p
            role="status"
            className={`mt-3 text-sm ${result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-300"}`}
          >
            {result.text}
          </p>
        )}
      </section>
      <label className={`${box} flex items-start gap-3`}>
        <input
          type="checkbox"
          className="mt-1"
          checked={live}
          onChange={(e) => {
            cloudStorageService.setRealtimeEnabled(e.target.checked);
            setLive(e.target.checked);
          }}
        />
        <span className={text}>
          <span className="block font-medium">
            Show changes from other devices at once
          </span>
          Switch it off to use less mobile data. This device then shows them
          when you open the app or a screen again.
        </span>
      </label>
    </div>
  );
}

function Password() {
  const lock = useDataLock();
  const [now, setNow] = useState("");
  const [word, setWord] = useState("");
  const [again, setAgain] = useState("");
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  if (!lock.isOwner)
    return <Empty>Only the owner can change this password.</Empty>;
  const own = !!lock.book.hash;
  const check = async () =>
    (await isRight(lock.book, now)) ||
    (!lock.noAccountPassword && (await isAccountPassword(lock.email, now)));
  const change = async (to: "new" | "account") => {
    setBusy(true);
    setWrong("");
    try {
      if (to === "new") {
        const weak = weakPassword(word, again);
        if (weak) return setWrong(weak);
      }
      if ((own || !lock.noAccountPassword) && !(await check()))
        return setWrong("The password you use now is not right.");
      if (to === "new") lock.setBook(await withPassword(lock.book, word));
      else lock.setBook({ tabs: lock.book.tabs, hash: "", salt: "" });
      closeLock();
      setNow("");
      setWord("");
      setAgain("");
      toastSuccess("The password was changed.");
    } catch {
      setWrong("The password could not be checked. Check your connection.");
    } finally {
      setBusy(false);
    }
  };
  const fields: Array<[string, string, (v: string) => void, string]> = [
    ...(own || !lock.noAccountPassword
      ? ([
          [
            own ? "Password you use now" : "Password of your account",
            now,
            setNow,
            "off",
          ],
        ] as Array<[string, string, (v: string) => void, string]>)
      : []),
    ["New password", word, setWord, "new-password"],
    ["New password again", again, setAgain, "new-password"],
  ];
  return (
    <div className="space-y-4">
      <form
        className={`${box} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          void change("new");
        }}
      >
        <h3 className={h3}>Data password</h3>
        <p className={text}>
          {own
            ? `You have a password of its own for these parts${lock.book.changed ? `, since ${new Date(lock.book.changed).toLocaleDateString()}` : ""}.`
            : lock.noAccountPassword
              ? "There is no password yet. Choose one."
              : "Now it is the password that you sign in with. Choose another one if somebody else has to open these parts too."}
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {fields.map(([label, value, set, auto]) => (
            <Field key={label} label={label}>
              <input
                type="password"
                autoComplete={auto}
                className={inputClass}
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </Field>
          ))}
        </div>
        {wrong && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {wrong}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !word}
          >
            Change the password
          </button>
          {own && !lock.noAccountPassword && (
            <button
              type="button"
              className="btn btn-outline"
              disabled={busy || !now}
              onClick={() => void change("account")}
            >
              Use my account password again
            </button>
          )}
        </div>
      </form>
      <section className={box}>
        <h3 className={h3}>Parts that ask for it</h3>
        <p className={`${text} mb-3`}>
          Backup, restore, deleting and the list of records always ask for it.
          Choose more parts here. Once open, they stay open for ten minutes.
        </p>
        <DataLock title="This list">
          <div className="grid gap-2 sm:grid-cols-2">
            {LOCKABLE.map(([id, name]) => (
              <label
                key={id}
                className="flex items-center gap-2 text-sm text-gray-900 dark:text-white"
              >
                <input
                  type="checkbox"
                  checked={lock.book.tabs?.includes(id) || false}
                  onChange={(e) =>
                    lock.setBook((b) => ({
                      ...b,
                      tabs: e.target.checked
                        ? [...new Set([...(b?.tabs || []), id])]
                        : (b?.tabs || []).filter((t) => t !== id),
                    }))
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </DataLock>
      </section>
    </div>
  );
}
