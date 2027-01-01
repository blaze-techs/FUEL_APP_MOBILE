/* Stations of other people: invitations, joining with a link, and leaving. */
import { Check, LogOut, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { StationBook } from "@/react-app/components/StationManager";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import {
  acceptInvite,
  declineInvite,
  getPendingInvites,
  getSharedStations,
  leaveStation,
  type StationMember,
} from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";

/** The token, from a whole link or from the token alone. */
export function inviteToken(input: string): string {
  const s = input.trim();
  const m = /[?&#/](?:invite[=/])([^&\s#]+)/.exec(s);
  try {
    return m ? decodeURIComponent(m[1]) : /\s|\//.test(s) ? "" : s;
  } catch {
    return "";
  }
}

export default function Shared({ book }: { book: StationBook }) {
  const { others, openStation } = book;
  const { terminateRole } = useAuth();
  const { currentStation, syncFromBackend } = useStations();
  const [invites, setInvites] = useState<StationMember[]>([]);
  const [rows, setRows] = useState<StationMember[]>([]);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<{ id: string; name: string } | null>(
    null,
  );
  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      getPendingInvites().catch(() => []),
      getSharedStations().catch(() => []),
    ]);
    setInvites(p);
    setRows(s);
  }, []);
  useEffect(() => void load(), [load]);

  const run = async (
    what: () => Promise<{ success: boolean; error?: string }>,
    ok: string,
  ) => {
    setBusy(true);
    try {
      const r = await what();
      if (!r.success) throw new Error(r.error);
      toastSuccess(ok);
      await syncFromBackend().catch(() => {});
      await load();
      return true;
    } catch (e) {
      toastError((e as Error).message || "It did not work.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const nameOf = (m: StationMember) =>
    (m as unknown as { stations?: { name?: string } }).stations?.name ||
    "A station";
  // A station can be in the list before its details arrived.
  const list = [
    ...others.map((s) => ({
      id: s.id,
      name: s.name,
      place: s.location,
      role: s.userRole || rows.find((r) => r.station_id === s.id)?.role || "",
      ready: true,
    })),
    ...rows
      .filter(
        (r) =>
          !others.some((s) => s.id === r.station_id) &&
          !book.owned.some((s) => s.id === r.station_id),
      )
      .map((r) => ({
        id: r.station_id,
        name: nameOf(r),
        place: "",
        role: r.role,
        ready: false,
      })),
  ];

  return (
    <div className="space-y-4">
      {invites.length > 0 && (
        <section aria-label="Invitations" className={box}>
          <h2 className="mb-2 font-semibold">You are invited</h2>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {invites.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-2 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 basis-40">
                  <b>{nameOf(m)}</b>
                  <span className="block text-gray-600 dark:text-gray-300">
                    As {m.role}
                    {m.invited_by_name && `, by ${m.invited_by_name}`}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || !m.invite_token}
                  onClick={() =>
                    void run(
                      () => acceptInvite(m.invite_token!),
                      `You can open ${nameOf(m)} now.`,
                    )
                  }
                >
                  <Check size={14} /> Accept
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void run(() => declineInvite(m.id), "Declined.")
                  }
                >
                  <X size={14} /> No
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form
        className={`${box} flex flex-wrap items-end gap-2`}
        onSubmit={(e) => {
          e.preventDefault();
          const token = inviteToken(link);
          if (!token) return toastError("Paste the whole link you were sent.");
          void run(
            () => acceptInvite(token),
            "You can open the station now.",
          ).then((ok) => ok && setLink(""));
        }}
      >
        <Field
          label="I have a link to a station"
          className="min-w-[14rem] flex-1"
        >
          <input
            className={inputClass}
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
        </Field>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || !link.trim()}
        >
          Join
        </button>
      </form>
      <section aria-label="Stations of others" className={box}>
        <h2 className="mb-2 font-semibold">Stations you can open</h2>
        {!list.length ? (
          <Empty>
            Nobody shares a station with you. When an owner invites you, it
            shows here.
          </Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {list.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-2 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 basis-40">
                  <b>{s.name}</b>
                  <span className="block text-gray-600 dark:text-gray-300">
                    {[s.place, s.role && `You are ${s.role}`]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!s.ready || s.id === currentStation?.id}
                  onClick={() => openStation(s.id)}
                >
                  {s.id === currentStation?.id
                    ? "You are here"
                    : s.ready
                      ? "Open"
                      : "Press Update first"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Leave ${s.name}`}
                  onClick={() => setLeaving({ id: s.id, name: s.name })}
                >
                  <LogOut size={14} /> Leave
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {leaving && (
        <Ask
          title={`Leave ${leaving.name}?`}
          yes="Leave"
          onNo={() => setLeaving(null)}
          onYes={() => {
            const { id } = leaving;
            setLeaving(null);
            // The service asks for the station, not for the membership.
            void run(() => leaveStation(id), "You left the station.").then(
              (ok) => {
                if (!ok) return;
                terminateRole(id);
                if (currentStation?.id === id && book.owned[0])
                  openStation(book.owned[0].id);
              },
            );
          }}
        >
          You can no longer open it. The owner can invite you again.
        </Ask>
      )}
    </div>
  );
}
