/* Who did what about the stations: invitations, roles, owners, visits. */
import { useEffect, useMemo, useState } from "react";
import type { StationBook } from "@/react-app/components/StationManager";
import { Empty, inputClass } from "@/react-app/components/ui/Bits";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  getStationActivity,
  type StationActivityEntry,
} from "@/react-app/lib/station-share-service";

const WORDS: Record<string, string> = {
  invite_sent: "invited somebody",
  invite_accepted: "accepted an invitation",
  invite_revoked: "took an invitation back",
  invite_declined: "declined an invitation",
  member_left: "left the station",
  member_removed: "removed a member",
  role_changed: "changed a role",
  access_recorded: "opened the station",
  ownership_transferred: "gave the station away",
};
const said = (a: string) => WORDS[a] || a.replace(/_/g, " ");

export default function StationHistory({ book }: { book: StationBook }) {
  const all = [...book.owned, ...book.others];
  const ids = all.map((s) => s.id).join();
  const [rows, setRows] = useState<StationActivityEntry[] | null>(null);
  const [at, setAt] = useState("");
  const [what, setWhat] = useState("");
  const [find, setFind] = useState("");
  const [most, setMost] = useState(50);
  useEffect(() => {
    let on = true;
    void Promise.all(
      (ids ? ids.split(",") : []).map((id) =>
        getStationActivity(id).catch(() => []),
      ),
    ).then(
      (l) =>
        on &&
        setRows(
          l.flat().sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
        ),
    );
    return () => {
      on = false;
    };
  }, [ids]);
  const nameOf = (id: string) => all.find((s) => s.id === id)?.name || "";
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (rows || []).filter(
      (r) =>
        (!at || r.stationId === at) &&
        (!what || r.action === what) &&
        (!q || `${r.actorName} ${r.detail || ""}`.toLowerCase().includes(q)),
    );
  }, [rows, at, what, find]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Search"
          placeholder="Who or what"
          className={`${inputClass} min-w-[10rem] flex-1`}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        {all.length > 1 && (
          <select
            aria-label="Station"
            className={`${inputClass} !w-auto`}
            value={at}
            onChange={(e) => setAt(e.target.value)}
          >
            <option value="">Every station</option>
            {all.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="What"
          className={`${inputClass} !w-auto`}
          value={what}
          onChange={(e) => setWhat(e.target.value)}
        >
          <option value="">Everything</option>
          {[...new Set((rows || []).map((r) => r.action))].map((a) => (
            <option key={a} value={a}>
              {said(a)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv("stations-history.csv", [
              ["When", "Station", "Who", "What", "Details"],
              ...shown.map((r) => [
                r.timestamp,
                nameOf(r.stationId),
                r.actorName,
                said(r.action),
                r.detail,
              ]),
            ])
          }
        >
          CSV
        </button>
      </div>
      {!rows ? (
        <p className="text-sm">Looking.</p>
      ) : !shown.length ? (
        <Empty>
          {rows.length
            ? "Nothing fits."
            : "Nothing yet. Invitations, roles and visits of members show here."}
        </Empty>
      ) : (
        <ol className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
          {shown.slice(0, most).map((r) => (
            <li key={r.id} className="px-4 py-2 text-sm">
              <p className="break-words">
                <b>{r.actorName}</b> {said(r.action)}
                {r.detail && `: ${r.detail}`}
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-300">
                {nameOf(r.stationId)},{" "}
                {new Date(r.timestamp).toLocaleString("en-GB", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </p>
            </li>
          ))}
        </ol>
      )}
      {shown.length > most && (
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setMost((n) => n + 100)}
        >
          Show more
        </button>
      )}
      <p className="text-sm text-gray-600 dark:text-gray-300">
        What was changed in the books is in Team Manager, What was done.
      </p>
    </div>
  );
}
