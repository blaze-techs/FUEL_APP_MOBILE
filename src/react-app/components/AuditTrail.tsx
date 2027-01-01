/* Audit Trail: who changed what. Every save of the station is logged by
 * lib/activity-log; actions done by the server are in a database table that
 * nobody can change. Both are shown together. */
import { Download, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Empty, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { logKey, type Activity } from "@/react-app/lib/activity-log";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import { supabase } from "@/supabase/client";

interface Row extends Activity {
  /** From the server's own table. */
  server?: boolean;
}
const TONES: Record<string, string> = {
  added: "bg-emerald-100 text-emerald-900",
  changed: "bg-blue-100 text-blue-900",
  deleted: "bg-red-100 text-red-900",
};
const plain = (s: string) => s.replace(/[_.:-]+/g, " ").trim();
const monthsBack = (n: number) => {
  const d = new Date();
  d.setDate(1);
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d);
    x.setMonth(x.getMonth() - i);
    return localDateISO(x).slice(0, 7);
  });
};

export default function AuditTrail({ stationId }: { stationId: string }) {
  const months = useMemo(() => monthsBack(12), []);
  const [month, setMonth] = useState(months[0]);
  const { data: log } = useCloudKV<Activity[]>(logKey(month), stationId, []);
  const [server, setServer] = useState<Row[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("all");
  const [who, setWho] = useState("all");
  const [action, setAction] = useState("all");
  const [limit, setLimit] = useState(50);

  const load = useCallback(async () => {
    if (!stationId) return;
    setLoading(true);
    const [y, m] = month.split("-").map(Number);
    try {
      const { data, error } = await supabase
        .from("immutable_audit_log")
        .select("id,user_id,action,entity_type,entity_id,created_at")
        .eq("station_id", stationId)
        .gte("created_at", new Date(y, m - 1, 1).toISOString())
        .lt("created_at", new Date(y, m, 1).toISOString())
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      setServer(
        (data || []).map((e: any) => ({
          id: e.id,
          at: e.created_at,
          by: e.user_id ? "Signed-in user" : "System",
          area: "Server",
          tab: "",
          action: /delete|void|revoke/i.test(e.action)
            ? "deleted"
            : /insert|create|open|post/i.test(e.action)
              ? "added"
              : "changed",
          what: plain(e.action),
          details: [plain(e.entity_type || ""), e.entity_id]
            .filter(Boolean)
            .join(" "),
          server: true,
        })),
      );
      setFailed(false);
    } catch {
      setFailed(true);
      setServer([]);
    } finally {
      setLoading(false);
    }
  }, [stationId, month]);
  useEffect(() => {
    void load();
  }, [load]);

  const all = useMemo<Row[]>(
    () =>
      [...(Array.isArray(log) ? log : []), ...server].sort((a, b) =>
        b.at.localeCompare(a.at),
      ),
    [log, server],
  );
  const q = search.trim().toLowerCase();
  const shown = all.filter(
    (e) =>
      (area === "all" || e.area === area) &&
      (who === "all" || e.by === who) &&
      (action === "all" || e.action === action) &&
      (!q ||
        `${e.what} ${e.details || ""} ${e.by} ${e.area}`
          .toLowerCase()
          .includes(q)),
  );
  const today = todayLocalISO();
  const dayOf = (at: string) => localDateISO(new Date(at));
  const choices = (pick: (r: Row) => string) =>
    [...new Set(all.map(pick))].filter(Boolean).sort();

  return (
    <div className="space-y-4" data-ux-surface="audit-trail">
      <div>
        <h2 className="flex items-center gap-2 text-2xl font-bold">
          <ShieldCheck
            size={24}
            className="text-amber-600 dark:text-amber-400"
          />
          Audit Trail
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Who added, changed or deleted what. It started on 1 January 2027;
          earlier changes were not kept.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="This month" value={all.length} />
        <Stat
          label="Today"
          value={all.filter((e) => dayOf(e.at) === today).length}
        />
        <Stat
          label="Deleted"
          value={all.filter((e) => e.action === "deleted").length}
          tone={all.some((e) => e.action === "deleted") ? "warn" : "plain"}
        />
        <Stat label="People" value={choices((r) => r.by).length} />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <input
            aria-label="Search changes"
            placeholder="Name, amount, price, person"
            className={`${inputClass} pl-9`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Month"
          className={`${inputClass} !w-auto`}
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        >
          {months.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        {(
          [
            ["Tab", area, setArea, choices((r) => r.area), "All tabs"],
            ["Person", who, setWho, choices((r) => r.by), "Everyone"],
            ["Action", action, setAction, Object.keys(TONES), "Every action"],
          ] as const
        ).map(([label, value, set, list, any]) => (
          <select
            key={label}
            aria-label={label}
            className={`${inputClass} !w-auto`}
            value={value}
            onChange={(e) => set(e.target.value)}
          >
            <option value="all">{any}</option>
            {list.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        ))}
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`audit-${month}.csv`, [
              ["When", "Who", "Tab", "Action", "What", "Details"],
              ...shown.map((e) => [
                new Date(e.at).toLocaleString("en-GB"),
                e.by,
                e.area,
                e.action,
                e.what,
                e.details,
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-outline"
          aria-label="Refresh"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
        </button>
      </div>
      {failed && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          The server's own records could not be read. Changes made in the app
          are shown.
        </p>
      )}
      {shown.length === 0 ? (
        <Empty>
          {all.length
            ? "Nothing matches."
            : "No changes in this month. The next thing anyone saves shows here within a few seconds."}
        </Empty>
      ) : (
        <ul className="card divide-y divide-gray-200 dark:divide-gray-700">
          {shown.slice(0, limit).map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
            >
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[e.action]}`}
              >
                {e.action}
              </span>
              <span className="min-w-[12rem] flex-1">
                <span className="font-medium">{e.what}</span>
                {e.details && (
                  <span className="block break-words text-sm">{e.details}</span>
                )}
                <span className="block text-sm text-gray-600 dark:text-gray-300">
                  {new Date(e.at).toLocaleString("en-GB", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                  , {e.by}
                </span>
              </span>
              {e.tab ? (
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() => switchToTab(e.tab)}
                >
                  {e.area}
                </button>
              ) : (
                <span className="text-sm">{e.area}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown.length > limit && (
        <button
          type="button"
          className="btn btn-outline w-full"
          onClick={() => setLimit(limit + 50)}
        >
          Show more ({shown.length - limit} left)
        </button>
      )}
    </div>
  );
}
