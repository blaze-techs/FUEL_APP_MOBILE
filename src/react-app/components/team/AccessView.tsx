/* Who can open this station: people with their own account, and people with a
 * name and password made here. Accounts are in the table `station_members`,
 * codes in `station_access_codes`. */
import {
  Copy,
  KeyRound,
  Mail,
  MessageSquare,
  RefreshCw,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import type { useStaff } from "@/react-app/hooks/useStaff";
import {
  ACCESS_MODES,
  accessModeLabel,
  createAccessCode,
  deleteAccessCode,
  getAccessCodes,
  toggleAccessCode,
  updateAccessCodeMode,
  type AccessMode,
  type StationAccessCode,
} from "@/react-app/lib/station-access-code-service";
import {
  inviteMember,
  revokeMember,
  subscribeToMembers,
  updateMemberRole,
  getStationMembers,
  type StationMember,
} from "@/react-app/lib/station-share-service";
import { refreshStationSnapshot } from "@/react-app/lib/station-snapshot-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const MODE_NOTE: Record<AccessMode, string> = {
  read: "Sees, changes nothing",
  edit: "Adds and changes, deletes nothing",
  full: "Everything in their tabs",
};
const when = (v: unknown) => {
  const d = new Date(v as string);
  return v && !Number.isNaN(d.getTime())
    ? d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })
    : "";
};
/** Letters and digits that are not mistaken for each other. */
function easyPassword(): string {
  const set = "abcdefghjkmnpqrstuvwxyz23456789";
  const n = crypto.getRandomValues(new Uint32Array(8));
  return Array.from(n, (x) => set[x % set.length]).join("");
}
async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toastSuccess(`${what} copied.`);
  } catch {
    toastError("It could not be copied. Press and hold the text instead.");
  }
}

export default function AccessView({
  book,
  roles,
  roleLabel,
}: {
  book: ReturnType<typeof useStaff>;
  roles: Array<{ id: string; label: string }>;
  roleLabel: (role: string) => string;
}) {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const { state } = useFuel();
  const {
    isOwner,
    hasPermission,
    team,
    revokeMember: dropOld,
  } = usePermissions();
  const stationId = currentStation?.id || "";
  const stationName = currentStation?.name || "the station";
  const canChange = isOwner || hasPermission("canRevokeAccess");
  const [members, setMembers] = useState<StationMember[]>([]);
  const [codes, setCodes] = useState<StationAccessCode[]>([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState<"account" | "code" | null>(null);
  const [asking, setAsking] = useState<{
    title: string;
    yes: string;
    body: string;
    act: () => Promise<unknown> | void;
  } | null>(null);
  const [made, setMade] = useState<{
    title: string;
    text: string;
    email?: string;
  } | null>(null);
  const tabs = (state.tabConfigurations || []).filter((t) => t.id !== "team");

  const load = useCallback(async () => {
    if (!stationId) return;
    setLoading(true);
    const [m, c] = await Promise.all([
      getStationMembers(stationId).catch(() => []),
      getAccessCodes(stationId).catch(() => []),
    ]);
    setMembers(m);
    setCodes(c);
    setLoading(false);
  }, [stationId]);
  useEffect(() => {
    void load();
    if (!stationId) return;
    return subscribeToMembers(stationId, () => void load());
  }, [load, stationId]);
  // People with a code read a copy of the station's figures: kept fresh.
  const refresh = useCallback(async () => {
    if (!stationId) return false;
    return refreshStationSnapshot(stationId).catch(() => false);
  }, [stationId]);
  useEffect(() => {
    if (codes.length) void refresh();
  }, [codes.length, refresh]);

  const signIn = `${window.location.origin}/#/station-access?owner=${user?.authId || ""}&station=${stationId}`;
  const real = members.filter(
    (m) =>
      !["revoked", "rejected"].includes(m.status) && m.user_id !== user?.id,
  );
  const inDb = (m: { userId?: string; email?: string }) =>
    members.some(
      (x) =>
        (m.userId && x.user_id === m.userId) ||
        (m.email &&
          (x.member_email || x.invited_email)?.toLowerCase() ===
            m.email.toLowerCase()),
    );
  /** Joined through an old link, so the database never let them in. */
  const stray = (Array.isArray(team) ? team : []).filter((m) => !inDb(m));
  const done = async (
    act: () => Promise<{ success: boolean; error?: string } | void>,
    ok: string,
  ) => {
    try {
      const r = await act();
      if (r && !r.success) return toastError(r.error || "It did not work.");
      toastSuccess(ok);
      await load();
    } catch (e) {
      toastError((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Accounts"
          value={real.filter((m) => m.status !== "pending").length + 1}
          note="With you"
        />
        <Stat
          label="Invited, not joined yet"
          value={real.filter((m) => m.status === "pending").length}
        />
        <Stat
          label="Sign-in names"
          value={codes.filter((c) => c.enabled).length}
          note={
            codes.some((c) => !c.enabled)
              ? `${codes.filter((c) => !c.enabled).length} switched off`
              : undefined
          }
        />
        <Stat
          label="Can change everything"
          value={
            codes.filter((c) => c.enabled && c.accessMode === "full").length +
            real.filter((m) => (m.member_role || m.role) === "manager").length
          }
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!roles.length}
          onClick={() => setForm(form === "account" ? null : "account")}
        >
          <UserPlus size={16} /> Invite by email
        </button>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!isOwner}
          onClick={() => setForm(form === "code" ? null : "code")}
        >
          <KeyRound size={16} /> Give a name and password
        </button>
        <button
          type="button"
          className="btn btn-outline"
          aria-label="Refresh"
          disabled={loading}
          onClick={async () => {
            await load();
            if (codes.length && !(await refresh()))
              toastError("The copy for sign-in names was not refreshed.");
          }}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      {form === "account" && (
        <InviteForm
          roles={roles}
          people={book.staff}
          onCancel={() => setForm(null)}
          onSend={async (d) => {
            if (
              members.some(
                (m) =>
                  !["revoked", "rejected", "expired"].includes(m.status) &&
                  (m.member_email || m.invited_email)?.toLowerCase() ===
                    d.email.toLowerCase(),
              )
            )
              return toastError(`${d.email} is in the list already.`);
            const r = await inviteMember(stationId, d.email, d.role, d.name, {
              invitedByUserId: user?.id,
              invitedByName: user?.name || user?.email || "Owner",
              expiresInDays: d.days || undefined,
            });
            if (!r.success)
              return toastError(r.error || "The invitation was not made.");
            setForm(null);
            setMade({
              title: `Invitation for ${d.name || d.email}`,
              email: d.email,
              text: `You are invited to ${stationName} on FuelPro as ${roleLabel(d.role)}. Open this link and log in, or sign up, with ${d.email}: ${r.inviteUrl}`,
            });
            await load();
          }}
        />
      )}
      {form === "code" && (
        <CodeForm
          roles={roles}
          people={book.staff}
          tabs={tabs}
          onCancel={() => setForm(null)}
          onSave={async (d) => {
            try {
              await createAccessCode(
                { ...d, readOnly: d.accessMode === "read" },
                stationId,
              );
            } catch (e) {
              return toastError((e as Error).message);
            }
            setForm(null);
            setMade({
              title: `Sign-in for ${d.memberName}`,
              text: `Sign in to ${stationName}: ${signIn}\nName: ${d.username}\nPassword: ${d.password}`,
            });
            await load();
          }}
        />
      )}

      {made && (
        <div className="card space-y-3">
          <h3 className="font-semibold">{made.title}</h3>
          <p className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-900">
            {made.text}
          </p>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            {made.email
              ? "Send it to them yourself: no email goes out by itself."
              : "The password is shown only now. Send it to them."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void copy(made.text, "Text")}
            >
              <Copy size={16} /> Copy
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                window.open(
                  `https://wa.me/?text=${encodeURIComponent(made.text)}`,
                  "_blank",
                  "noopener",
                )
              }
            >
              <MessageSquare size={16} /> WhatsApp
            </button>
            <a
              className="btn btn-outline"
              href={`mailto:${made.email || ""}?subject=${encodeURIComponent(stationName)}&body=${encodeURIComponent(made.text)}`}
            >
              <Mail size={16} /> Email
            </a>
            <button
              type="button"
              className="px-2 text-sm underline"
              onClick={() => setMade(null)}
            >
              Done
            </button>
          </div>
        </div>
      )}

      <section className="card space-y-2">
        <h3 className="font-semibold">Accounts</h3>
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          <li className="py-2 text-sm">
            <span className="font-medium">
              {user?.name || user?.email || "You"}
            </span>
            , you{isOwner ? ", owner" : ""}
          </li>
          {real.map((m) => {
            const email = m.member_email || m.invited_email || "";
            const late =
              m.expires_at && new Date(m.expires_at).getTime() < Date.now();
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-[11rem] flex-1">
                  <span className="font-medium">{m.name || email}</span>
                  <span className="block break-words text-sm text-gray-600 dark:text-gray-300">
                    {[
                      email,
                      m.status === "pending"
                        ? late
                          ? "invitation ran out"
                          : "has not joined yet"
                        : m.last_accessed_at &&
                          `last here ${when(m.last_accessed_at)}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
                <select
                  aria-label={`Role of ${m.name || email}`}
                  className={`${inputClass} !w-auto`}
                  disabled={!canChange}
                  value={m.member_role || m.role}
                  onChange={(e) =>
                    void done(
                      () => updateMemberRole(m.id, { role: e.target.value }),
                      "Role changed.",
                    )
                  }
                >
                  {[
                    ...roles,
                    ...(roles.some((r) => r.id === (m.member_role || m.role))
                      ? []
                      : [
                          {
                            id: m.member_role || m.role,
                            label: roleLabel(m.member_role || m.role),
                          },
                        ]),
                  ].map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {m.status === "pending" && m.invite_token && !late && (
                  <button
                    type="button"
                    className="p-2"
                    aria-label={`Show the invitation of ${email}`}
                    onClick={() =>
                      setMade({
                        title: `Invitation for ${m.name || email}`,
                        email,
                        text: `You are invited to ${stationName} on FuelPro. Open this link and log in, or sign up, with ${email}: ${window.location.origin}/?invite=${m.invite_token}`,
                      })
                    }
                  >
                    <Mail size={16} />
                  </button>
                )}
                {canChange && (
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Remove ${m.name || email}`}
                    onClick={() =>
                      setAsking({
                        title: `Remove ${m.name || email}?`,
                        yes: "Remove",
                        body: "They can no longer open this station. What they wrote stays.",
                        act: () => done(() => revokeMember(m.id), "Removed."),
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </li>
            );
          })}
          {stray.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <span className="flex-1 text-sm">
                <span className="font-medium">{m.username}</span>
                <span className="block text-gray-600 dark:text-gray-300">
                  Joined with an old link that gives no access. Invite them by
                  email.
                </span>
              </span>
              {canChange && (
                <button
                  type="button"
                  className="p-2 text-red-600"
                  aria-label={`Remove ${m.username}`}
                  onClick={() => dropOld(m.id)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Names and passwords</h3>
          {codes.length > 0 && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => void copy(signIn, "Sign-in page")}
            >
              <Copy size={14} /> Copy the sign-in page
            </button>
          )}
        </div>
        {codes.length === 0 ? (
          <Empty>
            For workers without an email: they sign in with a name and password
            that you choose.
          </Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {codes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-[11rem] flex-1">
                  <span
                    className={`font-medium ${c.enabled ? "" : "line-through"}`}
                  >
                    {c.memberName || c.username}
                  </span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {[
                      `signs in as ${c.username}`,
                      roleLabel(c.memberRole),
                      c.allowedTabs.length
                        ? `${c.allowedTabs.length} tabs`
                        : "all tabs",
                      c.lastAccessedAt
                        ? `last here ${when(c.lastAccessedAt)}, ${c.accessCount} times`
                        : "never signed in",
                    ].join(", ")}
                  </span>
                </span>
                <select
                  aria-label={`What ${c.memberName || c.username} can do`}
                  title={MODE_NOTE[c.accessMode]}
                  className={`${inputClass} !w-auto`}
                  disabled={!isOwner}
                  value={c.accessMode}
                  onChange={(e) =>
                    void done(
                      () =>
                        updateAccessCodeMode(
                          c.id,
                          e.target.value as AccessMode,
                          stationId,
                        ),
                      "Changed.",
                    )
                  }
                >
                  {ACCESS_MODES.map((m) => (
                    <option key={m} value={m}>
                      {accessModeLabel(m)}
                    </option>
                  ))}
                </select>
                {isOwner && (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={c.enabled}
                        onChange={() =>
                          void done(
                            () => toggleAccessCode(c.id, stationId),
                            c.enabled ? "Switched off." : "Switched on.",
                          )
                        }
                      />
                      On
                    </label>
                    <button
                      type="button"
                      className="p-2 text-red-600"
                      aria-label={`Delete the sign-in of ${c.memberName || c.username}`}
                      onClick={() =>
                        setAsking({
                          title: `Delete the sign-in of ${c.memberName || c.username}?`,
                          yes: "Delete sign-in",
                          body: "They can no longer sign in.",
                          act: () =>
                            done(
                              () => deleteAccessCode(c.id, stationId),
                              "Deleted.",
                            ),
                        })
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {asking && (
        <Ask
          title={asking.title}
          yes={asking.yes}
          onNo={() => setAsking(null)}
          onYes={() => {
            void asking.act();
            setAsking(null);
          }}
        >
          {asking.body}
        </Ask>
      )}
    </div>
  );
}

type People = ReturnType<typeof useStaff>["staff"];

function InviteForm({
  roles,
  people,
  onSend,
  onCancel,
}: {
  roles: Array<{ id: string; label: string }>;
  people: People;
  onSend: (d: {
    name: string;
    email: string;
    role: string;
    days: number;
  }) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [d, setD] = useState({
    name: "",
    email: "",
    role: roles.some((r) => r.id === "staff") ? "staff" : roles[0]?.id || "",
    days: 14,
  });
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card space-y-3"
      aria-label="Invitation"
      onSubmit={async (e) => {
        e.preventDefault();
        const email = d.email.trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(email))
          return toastError("Enter their email address.");
        setBusy(true);
        await onSend({ ...d, email, name: d.name.trim() });
        setBusy(false);
      }}
    >
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name">
          <input
            className={inputClass}
            list="invite-people"
            value={d.name}
            onChange={(e) => {
              const p = people.find((x) => x.name === e.target.value);
              setD({ ...d, name: e.target.value, email: p?.email || d.email });
            }}
          />
          <datalist id="invite-people">
            {people.map((p) => (
              <option key={p.key} value={p.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Their email">
          <input
            type="email"
            className={inputClass}
            value={d.email}
            onChange={(e) => setD({ ...d, email: e.target.value })}
          />
        </Field>
        <Field label="Role">
          <select
            className={inputClass}
            value={d.role}
            onChange={(e) => setD({ ...d, role: e.target.value })}
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Works for">
          <select
            className={inputClass}
            value={d.days}
            onChange={(e) => setD({ ...d, days: Number(e.target.value) })}
          >
            <option value={2}>2 days</option>
            <option value={14}>14 days</option>
            <option value={60}>60 days</option>
            <option value={0}>Until used</option>
          </select>
        </Field>
      </div>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Make invitation
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function CodeForm({
  roles,
  people,
  tabs,
  onSave,
  onCancel,
}: {
  roles: Array<{ id: string; label: string }>;
  people: People;
  tabs: Array<{ id: string; label: string }>;
  onSave: (d: {
    username: string;
    password: string;
    memberName: string;
    memberRole: string;
    allowedTabs: string[];
    accessMode: AccessMode;
  }) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [d, setD] = useState({
    username: "",
    password: easyPassword(),
    memberName: "",
    memberRole: roles.some((r) => r.id === "staff")
      ? "staff"
      : roles[0]?.id || "staff",
    allowedTabs: [] as string[],
    accessMode: "read" as AccessMode,
  });
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="card space-y-3"
      aria-label="Name and password"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!d.memberName.trim()) return toastError("Enter their name.");
        if (!/^[a-z0-9._-]{3,}$/i.test(d.username.trim()))
          return toastError(
            "The sign-in name needs 3 letters or digits, without spaces.",
          );
        if (d.password.trim().length < 6)
          return toastError("The password needs at least 6 letters or digits.");
        setBusy(true);
        await onSave({
          ...d,
          username: d.username.trim().toLowerCase(),
          password: d.password.trim(),
          memberName: d.memberName.trim(),
        });
        setBusy(false);
      }}
    >
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Who is it for">
          <input
            className={inputClass}
            list="code-people"
            value={d.memberName}
            onChange={(e) =>
              setD({
                ...d,
                memberName: e.target.value,
                username: e.target.value
                  .toLowerCase()
                  .trim()
                  .replace(/\s+/g, ".")
                  .replace(/[^a-z0-9._-]/g, ""),
              })
            }
          />
          <datalist id="code-people">
            {people.map((p) => (
              <option key={p.key} value={p.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Sign-in name">
          <input
            autoComplete="off"
            className={inputClass}
            value={d.username}
            onChange={(e) => setD({ ...d, username: e.target.value })}
          />
        </Field>
        <Field label="Password for them">
          <input
            autoComplete="off"
            className={inputClass}
            value={d.password}
            onChange={(e) => setD({ ...d, password: e.target.value })}
          />
        </Field>
        <Field label="Role">
          <select
            className={inputClass}
            value={d.memberRole}
            onChange={(e) => setD({ ...d, memberRole: e.target.value })}
          >
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">What they can do</legend>
        <div className="flex flex-wrap gap-2">
          {ACCESS_MODES.map((m) => (
            <label
              key={m}
              className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600"
            >
              <input
                type="radio"
                name="mode"
                checked={d.accessMode === m}
                onChange={() => setD({ ...d, accessMode: m })}
              />
              {MODE_NOTE[m]}
            </label>
          ))}
        </div>
      </fieldset>
      <details>
        <summary className="cursor-pointer text-sm font-medium">
          {d.allowedTabs.length
            ? `Only ${d.allowedTabs.length} tabs`
            : "All tabs. Choose only some"}
        </summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {tabs.map((t) => (
            <label
              key={t.id}
              className="flex items-center gap-2 rounded-lg border border-gray-300 px-2 py-1.5 text-sm dark:border-gray-600"
            >
              <input
                type="checkbox"
                checked={d.allowedTabs.includes(t.id)}
                onChange={() =>
                  setD({
                    ...d,
                    allowedTabs: d.allowedTabs.includes(t.id)
                      ? d.allowedTabs.filter((x) => x !== t.id)
                      : [...d.allowedTabs, t.id],
                  })
                }
              />
              {t.label}
            </label>
          ))}
        </div>
      </details>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Save sign-in
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
