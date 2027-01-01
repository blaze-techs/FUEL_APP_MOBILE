/* The stations themselves: adding, changing, a second one like the first,
 * giving one away, and deleting. */
import { Copy, Pencil, Plus, Star, Trash2, UserCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { StationBook } from "@/react-app/components/StationManager";
import Modal from "@/react-app/components/ui/Modal";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations, type Station } from "@/react-app/context/StationContext";
import { copySetup, SETUP_KEYS } from "@/react-app/lib/station-figures";
import { DEFAULT_STATION_KEY } from "@/react-app/lib/default-station";
import { alike, sameName } from "@/react-app/lib/names";
import {
  getStationMembers,
  recordStationActivity,
  transferOwnership,
  type StationMember,
} from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const FIELDS = [
  ["name", "Name", "text"],
  ["location", "Town or place", "text"],
  ["phone", "Phone", "tel"],
  ["email", "Email", "email"],
  ["kraPin", "KRA PIN", "text"],
  ["taxRate", "VAT in percent", "decimal"],
  ["description", "Note", "text"],
] as const;
type Draft = Record<(typeof FIELDS)[number][0], string>;
const draftOf = (s?: Station): Draft => ({
  name: s?.name || "",
  location: s?.location || "",
  phone: s?.phone || "",
  email: s?.email || "",
  kraPin: s?.kraPin || "",
  taxRate: s ? String(s.taxRate ?? "") : "",
  description: s?.description || "",
});
const STATUS = {
  active: "Open",
  maintenance: "Closed for repairs",
  inactive: "Closed",
} as const;
type Status = keyof typeof STATUS;
const statusOf = (s: Station): Status =>
  s.data?.status in STATUS ? s.data.status : "active";

export default function StationList({
  book,
  onChanged,
}: {
  book: StationBook;
  onChanged: () => void;
}) {
  const { owned, openStation } = book;
  const { user } = useAuth();
  const { currentStation, createStation, updateStation, deleteStation } =
    useStations();
  const [find, setFind] = useState("");
  const [form, setForm] = useState<{
    of?: Station;
    like?: Station;
    d: Draft;
  } | null>(null);
  const [giving, setGiving] = useState<Station | null>(null);
  const [deleting, setDeleting] = useState<Station | null>(null);
  const [typed, setTyped] = useState("");
  const [first, setFirst] = useState(() => {
    try {
      return localStorage.getItem(DEFAULT_STATION_KEY) || "";
    } catch {
      return "";
    }
  });
  const q = find.trim().toLowerCase();
  const shown = owned
    .filter((s) =>
      `${s.name} ${s.location} ${s.phone}`.toLowerCase().includes(q),
    )
    .sort(
      (a, b) =>
        Number(b.id === first) - Number(a.id === first) ||
        a.name.localeCompare(b.name),
    );

  const save = async () => {
    if (!form) return;
    const name = form.d.name.trim();
    if (!name) return toastError("Enter the name of the station.");
    const twin = owned.find(
      (s) => s.id !== form.of?.id && sameName("customer", s.name, name),
    );
    if (twin) return toastError(`You have a station named ${twin.name}.`);
    const details = {
      name,
      location: form.d.location.trim(),
      phone: form.d.phone.trim(),
      email: form.d.email.trim(),
      kraPin: form.d.kraPin.trim().toUpperCase(),
      description: form.d.description.trim(),
      ...(form.d.taxRate.trim() && {
        taxRate: Math.max(0, Number(form.d.taxRate) || 0),
      }),
    };
    if (form.of) {
      updateStation(form.of.id, details);
      toastSuccess("Saved.");
    } else {
      const from = form.like;
      const made = createStation({
        ...details,
        ...(from && {
          country: from.country,
          currency: from.currency,
          currencySymbol: from.currencySymbol,
          timezone: from.timezone,
          taxRate: details.taxRate ?? from.taxRate,
        }),
      });
      if (from) {
        // The new station has to be in the database before its settings.
        await new Promise((r) => setTimeout(r, 2500));
        const took = await copySetup(from.id, made.id).catch(() => []);
        toastSuccess(
          `${name} is made${took.length ? `, with the ${took.join(", ")} of ${from.name}` : ""}.`,
        );
      } else toastSuccess(`${name} is made. Open it to set up its fuels.`);
      onChanged();
    }
    setForm(null);
  };
  const close =
    form &&
    !form.of &&
    owned.find((s) => alike("customer", s.name, form.d.name));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {owned.length > 3 && (
          <input
            type="search"
            aria-label="Search a station"
            placeholder="Name or place"
            className={`${inputClass} min-w-[12rem] flex-1`}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        )}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setForm({ d: draftOf() })}
        >
          <Plus size={16} /> Add a station
        </button>
      </div>
      {!shown.length ? (
        <Empty>
          {owned.length ? "No station fits." : "No station of your own yet."}
        </Empty>
      ) : (
        <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
          {shown.map((s) => (
            <li key={s.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-56">
                  <h2 className="break-words font-bold text-gray-900 dark:text-white">
                    {s.name}
                  </h2>
                  <p className="text-sm text-gray-700 dark:text-gray-200">
                    {[
                      s.location,
                      s.phone,
                      s.email,
                      s.kraPin && `PIN ${s.kraPin}`,
                    ]
                      .filter(Boolean)
                      .join(", ") || "No details yet"}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-300">
                    {[
                      s.id === currentStation?.id && "You are here",
                      s.id === first && "Opens first on this device",
                      s.description,
                    ]
                      .filter(Boolean)
                      .join(". ")}
                  </p>
                </div>
                <select
                  className={`${inputClass} !w-auto`}
                  aria-label={`Is ${s.name} open?`}
                  value={statusOf(s)}
                  onChange={(e) =>
                    updateStation(s.id, {
                      data: { ...(s.data || {}), status: e.target.value },
                    })
                  }
                >
                  {(Object.keys(STATUS) as Status[]).map((k) => (
                    <option key={k} value={k}>
                      {STATUS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                {s.id !== currentStation?.id && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => openStation(s.id)}
                  >
                    Open
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Change ${s.name}`}
                  onClick={() => setForm({ of: s, d: draftOf(s) })}
                >
                  <Pencil size={14} /> Change
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Another station like ${s.name}`}
                  onClick={() =>
                    setForm({
                      like: s,
                      d: { ...draftOf(s), name: "", description: "" },
                    })
                  }
                >
                  <Copy size={14} /> Another like this
                </button>
                {owned.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    aria-pressed={s.id === first}
                    onClick={() => {
                      const next = s.id === first ? "" : s.id;
                      setFirst(next);
                      try {
                        if (next)
                          localStorage.setItem(DEFAULT_STATION_KEY, next);
                        else localStorage.removeItem(DEFAULT_STATION_KEY);
                      } catch {
                        /* private window */
                      }
                      toastSuccess(
                        next
                          ? `${s.name} opens first on this device.`
                          : "The station you used last opens first.",
                      );
                    }}
                  >
                    <Star
                      size={14}
                      fill={s.id === first ? "currentColor" : "none"}
                    />
                    {s.id === first ? "Opens first" : "Open first"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Give ${s.name} to somebody else`}
                  onClick={() => setGiving(s)}
                >
                  <UserCheck size={14} /> Give away
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Delete ${s.name}`}
                  onClick={() => {
                    setTyped("");
                    setDeleting(s);
                  }}
                >
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {form && (
        <Modal
          label="Station"
          onClose={() => setForm(null)}
          closeOnBackdrop={false}
          className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-gray-800 dark:text-white"
        >
          <form
            className="space-y-3"
            data-names="off"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <h3 className="text-lg font-bold">
              {form.of
                ? `Change ${form.of.name}`
                : form.like
                  ? `Another station like ${form.like.name}`
                  : "Add a station"}
            </h3>
            {form.like && (
              <p className="text-sm text-gray-700 dark:text-gray-200">
                It starts with the same{" "}
                {SETUP_KEYS.map(([, w]) => w).join(", ")}. Sales, customers and
                people are not copied.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map(([k, label, mode]) => (
                <Field key={k} label={label}>
                  <input
                    className={inputClass}
                    inputMode={mode}
                    autoFocus={k === "name"}
                    value={form.d[k]}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        d: { ...form.d, [k]: e.target.value },
                      })
                    }
                  />
                </Field>
              ))}
            </div>
            {close && (
              <p className="text-sm text-amber-800 dark:text-amber-300">
                You already have {close.name}. Is this really another one?
              </p>
            )}
            <div className="flex gap-2">
              <button type="submit" className="btn btn-primary">
                {form.of ? "Save" : "Add"}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setForm(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      )}
      {giving && (
        <GiveAway
          station={giving}
          userId={user?.id || ""}
          userName={user?.name || user?.email || "Owner"}
          onClose={() => setGiving(null)}
        />
      )}
      {deleting && (
        <Ask
          title={`Delete ${deleting.name}?`}
          yes="Delete for good"
          onNo={() => setDeleting(null)}
          onYes={() => {
            if (!sameName("product", typed, deleting.name))
              return toastError("The name is not the same.");
            deleteStation(deleting.id);
            if (first === deleting.id) {
              setFirst("");
              try {
                localStorage.removeItem(DEFAULT_STATION_KEY);
              } catch {
                /* private window */
              }
            }
            setDeleting(null);
            toastSuccess(`${deleting.name} is deleted.`);
          }}
        >
          <p className="mb-2">
            Its sales, customers and papers can no longer be opened. This cannot
            be taken back. Make a backup first under Data.
          </p>
          <Field label={`Type ${deleting.name} to delete it`}>
            <input
              className={inputClass}
              value={typed}
              data-names="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </Field>
        </Ask>
      )}
    </div>
  );
}

function GiveAway({
  station,
  userId,
  userName,
  onClose,
}: {
  station: Station;
  userId: string;
  userName: string;
  onClose: () => void;
}) {
  const [members, setMembers] = useState<StationMember[] | null>(null);
  const [to, setTo] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void getStationMembers(station.id).then(
      (l) =>
        setMembers(
          l.filter(
            (m) =>
              m.user_id &&
              m.user_id !== userId &&
              ["accepted", "active"].includes(m.status),
          ),
        ),
      () => setMembers([]),
    );
  }, [station.id, userId]);
  const person = members?.find((m) => m.user_id === to);
  const give = async () => {
    setBusy(true);
    const name = person?.name || person?.invited_email || "a member";
    const r = await transferOwnership(station.id, to, userId).catch((e) => ({
      success: false,
      error: (e as Error).message,
    }));
    setBusy(false);
    if (!r.success) return toastError(r.error || "It did not work.");
    void recordStationActivity(station.id, {
      actorId: userId,
      actorName: userName,
      action: "ownership_transferred",
      detail: `To ${name}`,
    }).catch(() => {});
    toastSuccess(`${station.name} belongs to ${name} now.`);
    onClose();
  };
  return (
    <Modal
      label="Give the station away"
      onClose={onClose}
      className="w-full max-w-md space-y-3 rounded-2xl border border-gray-200 bg-white p-4 text-sm text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-gray-800 dark:text-white"
    >
      <h3 className="text-lg font-bold">Give {station.name} away</h3>
      <p>
        The other person becomes the owner and you become a manager. Only they
        can give it back.
      </p>
      <p
        role="alert"
        className="rounded-lg border border-red-500 bg-red-50 p-3 text-red-900"
      >
        The books do not go with it. Sales, customers and papers stay with your
        account, and the new owner starts with empty books. Make a backup under
        Data first.
      </p>
      {!members ? (
        <p>Looking for the members.</p>
      ) : !members.length ? (
        <Empty>
          Nobody can take it yet. Invite the person under Who can open, and let
          them accept first.
        </Empty>
      ) : (
        <>
          <Field label="To">
            <select
              className={inputClass}
              value={to}
              onChange={(e) => setTo(e.target.value)}
            >
              <option value="">Choose</option>
              {members.map((m) => (
                <option key={m.id} value={m.user_id!}>
                  {m.name || m.invited_email || m.member_email}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={sure}
              onChange={(e) => setSure(e.target.checked)}
            />
            I know that the books stay with me
          </label>
        </>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!to || !sure || busy}
          onClick={() => void give()}
        >
          {busy ? "Working…" : "Give it away"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
