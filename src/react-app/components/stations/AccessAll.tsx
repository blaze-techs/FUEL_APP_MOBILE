/* Who can open which station: one line for a person, over all stations. */
import { Copy, KeyRound, Trash2, UserPlus } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { StationBook } from "@/react-app/components/StationManager";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import {
  accessModeLabel,
  deleteAccessCode,
  getAccessCodes,
  toggleAccessCode,
  type StationAccessCode,
} from "@/react-app/lib/station-access-code-service";
import {
  getStationMembers,
  inviteMember,
  revokeMember,
  subscribeToMembers,
  updateMemberRole,
  type StationMember,
} from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const day = (v?: string | null) =>
  v && !Number.isNaN(Date.parse(v))
    ? new Date(v).toLocaleDateString("en-GB", { dateStyle: "medium" })
    : "";
interface Person {
  key: string;
  name: string;
  email: string;
  rows: StationMember[];
}

export default function AccessAll({ book }: { book: StationBook }) {
  const { owned, openStation } = book;
  const { user } = useAuth();
  const { customRoles } = usePermissions();
  const roles = [
    ["manager", "Manager"],
    ["staff", "Staff"],
    ["auditor", "Auditor"],
    ...(Array.isArray(customRoles) ? customRoles : []).map((c) => [
      c.name,
      c.label || c.name,
    ]),
  ] as Array<[string, string]>;
  const [members, setMembers] = useState<StationMember[] | null>(null);
  const [codes, setCodes] = useState<Record<string, StationAccessCode[]>>({});
  const [form, setForm] = useState<{
    emails: string;
    role: string;
    at: string[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<
    Array<{ who: string; where: string; url: string; qr: string }>
  >([]);
  const [ask, setAsk] = useState<{
    title: string;
    text: string;
    yes: string;
    run: () => Promise<unknown>;
  } | null>(null);
  const ids = owned.map((s) => s.id).join();
  const nameOf = (id: string) => owned.find((s) => s.id === id)?.name || "";

  const load = useCallback(async () => {
    const list = ids ? ids.split(",") : [];
    const [m, c] = await Promise.all([
      Promise.all(list.map((id) => getStationMembers(id).catch(() => []))),
      Promise.all(list.map((id) => getAccessCodes(id).catch(() => []))),
    ]);
    setMembers(m.flat());
    setCodes(Object.fromEntries(list.map((id, i) => [id, c[i]])));
  }, [ids]);
  useEffect(() => {
    void load();
    const stop = (ids ? ids.split(",") : []).map((id) =>
      subscribeToMembers(id, () => void load()),
    );
    return () => stop.forEach((f) => f());
  }, [load, ids]);

  const people = useMemo(() => {
    const by = new Map<string, Person>();
    for (const m of members || []) {
      if (
        ["revoked", "rejected"].includes(m.status) ||
        (m.user_id && m.user_id === user?.id)
      )
        continue;
      const email = (m.member_email || m.invited_email || "").toLowerCase();
      const key = email || m.user_id || m.id;
      const p = by.get(key) ?? { key, name: "", email, rows: [] };
      p.name ||= m.name || email;
      p.rows.push(m);
      by.set(key, p);
    }
    return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [members, user?.id]);

  const run = async (what: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      const r = (await what()) as { success?: boolean; error?: string } | void;
      if (r && r.success === false) throw new Error(r.error);
      toastSuccess(ok);
      await load();
    } catch (e) {
      toastError((e as Error).message || "It did not work.");
    } finally {
      setBusy(false);
    }
  };

  const invite = async () => {
    if (!form) return;
    const emails = [
      ...new Set(
        form.emails
          .split(/[\s,;]+/)
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    const wrong = emails.find((e) => !/^\S+@\S+\.\S{2,}$/.test(e));
    if (!emails.length) return toastError("Enter an email address.");
    if (wrong) return toastError(`${wrong} is not an email address.`);
    if (!form.at.length) return toastError("Choose at least one station.");
    setBusy(true);
    const out: typeof made = [];
    const failed: string[] = [];
    for (const email of emails)
      for (const id of form.at) {
        if (
          members?.some(
            (m) =>
              m.station_id === id &&
              !["revoked", "rejected"].includes(m.status) &&
              (m.member_email || m.invited_email)?.toLowerCase() === email,
          )
        ) {
          failed.push(`${email} is in ${nameOf(id)} already`);
          continue;
        }
        const r = await inviteMember(id, email, form.role, undefined, {
          invitedByUserId: user?.id,
          invitedByName: user?.name || user?.email || "Owner",
        }).catch((e) => ({ success: false, error: (e as Error).message }));
        if (!r.success) failed.push(`${email}: ${r.error || "not invited"}`);
        else {
          const url = ("inviteUrl" in r && r.inviteUrl) || "";
          out.push({
            who: email,
            where: nameOf(id),
            url,
            qr: url
              ? await QRCode.toDataURL(url, { width: 200, margin: 1 }).catch(
                  () => "",
                )
              : "",
          });
        }
      }
    setBusy(false);
    setMade(out);
    if (out.length) {
      toastSuccess(
        out.length === 1
          ? "Invited. Send them the link."
          : "Invited. Send the links.",
      );
      setForm(null);
      await load();
    }
    if (failed.length) toastError(failed.join(". "));
  };

  if (!owned.length) return <Empty>You have no station of your own yet.</Empty>;
  const allCodes = Object.values(codes).flat();
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="People with an account"
          value={members ? people.length : "…"}
          note="Without you"
        />
        <Stat
          label="Invited, not joined yet"
          value={
            people.filter((p) => p.rows.some((r) => r.status === "pending"))
              .length
          }
        />
        <Stat
          label="Sign-in names"
          value={allCodes.filter((c) => c.enabled).length}
        />
        <Stat
          label="Managers"
          value={
            people.filter((p) =>
              p.rows.some((r) => (r.member_role || r.role) === "manager"),
            ).length
          }
        />
      </div>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() =>
          setForm(
            form
              ? null
              : {
                  emails: "",
                  role: "staff",
                  at: owned.length === 1 ? [owned[0].id] : [],
                },
          )
        }
      >
        <UserPlus size={16} /> Invite people
      </button>
      {form && (
        <form
          className={`${box} space-y-3`}
          aria-label="Invite people"
          onSubmit={(e) => {
            e.preventDefault();
            void invite();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
            <Field
              label="Email addresses"
              hint="Several at once: with a comma or a space between them."
            >
              <input
                className={inputClass}
                inputMode="email"
                value={form.emails}
                onChange={(e) => setForm({ ...form, emails: e.target.value })}
              />
            </Field>
            <Field label="Role">
              <select
                className={inputClass}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              >
                {roles.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {owned.length > 1 && (
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Stations</legend>
              <div className="flex flex-wrap gap-3">
                {owned.map((s) => (
                  <label
                    key={s.id}
                    className="flex min-h-10 items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={form.at.includes(s.id)}
                      onChange={() =>
                        setForm({
                          ...form,
                          at: form.at.includes(s.id)
                            ? form.at.filter((x) => x !== s.id)
                            : [...form.at, s.id],
                        })
                      }
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Inviting…" : "Invite"}
          </button>
        </form>
      )}
      {made.length > 0 && (
        <section aria-label="Invitations" className={`${box} space-y-3`}>
          <h2 className="font-semibold">Send these links</h2>
          <p className="text-sm text-gray-700 dark:text-gray-200">
            No email is sent by the app. Each person opens their own link, or
            points the camera at the code, and signs in.
          </p>
          <ul className="grid gap-3 sm:grid-cols-2">
            {made.map((m) => (
              <li
                key={`${m.who}${m.where}`}
                className="flex items-center gap-3 text-sm"
              >
                {m.qr && (
                  <img
                    src={m.qr}
                    alt={`Code for ${m.who}`}
                    className="h-24 w-24 rounded bg-white p-1"
                  />
                )}
                <span className="min-w-0 flex-1">
                  <b className="block break-words">{m.who}</b>
                  {m.where}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm mt-1"
                    onClick={() =>
                      void navigator.clipboard.writeText(m.url).then(
                        () => toastSuccess("Link copied."),
                        () => toastError("It could not be copied."),
                      )
                    }
                  >
                    <Copy size={14} /> Copy the link
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="People" className={box}>
        <h2 className="mb-2 font-semibold">People with an account</h2>
        {!members ? (
          <p className="text-sm">Looking.</p>
        ) : !people.length ? (
          <Empty>Only you can open your stations with an account.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {people.map((p) => (
              <li key={p.key} className="grid gap-2 py-3 md:grid-cols-3">
                <div className="min-w-0 text-sm">
                  <p className="break-words font-medium">{p.name}</p>
                  <p className="break-words text-gray-600 dark:text-gray-300">
                    {p.email !== p.name.toLowerCase() && p.email}
                  </p>
                </div>
                <ul className="space-y-1 md:col-span-2">
                  {p.rows.map((m) => (
                    <li
                      key={m.id}
                      className="flex flex-wrap items-center gap-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 basis-40">
                        {nameOf(m.station_id)}
                        <span className="block text-xs text-gray-600 dark:text-gray-300">
                          {m.status === "pending"
                            ? "Invited, not joined yet"
                            : m.last_accessed_at
                              ? `Last here ${day(m.last_accessed_at)}`
                              : "Joined"}
                        </span>
                      </span>
                      <select
                        className={`${inputClass} !w-auto`}
                        aria-label={`Role of ${p.name} in ${nameOf(m.station_id)}`}
                        value={m.member_role || m.role}
                        disabled={busy}
                        onChange={(e) =>
                          void run(
                            () =>
                              updateMemberRole(m.id, { role: e.target.value }),
                            "Role changed.",
                          )
                        }
                      >
                        {!roles.some(
                          ([id]) => id === (m.member_role || m.role),
                        ) && (
                          <option value={m.member_role || m.role}>
                            {m.member_role || m.role}
                          </option>
                        )}
                        {roles.map(([id, label]) => (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        aria-label={`Take ${nameOf(m.station_id)} away from ${p.name}`}
                        disabled={busy}
                        onClick={() =>
                          setAsk({
                            title: `Take ${nameOf(m.station_id)} away from ${p.name}?`,
                            text: "They can no longer open it. What they wrote stays.",
                            yes: "Take it away",
                            run: () =>
                              run(() => revokeMember(m.id), "Taken away."),
                          })
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Sign-in names" className={`${box} space-y-3`}>
        <h2 className="flex items-center gap-2 font-semibold">
          <KeyRound size={16} /> Sign-in names without an account
        </h2>
        {owned.map((s) => (
          <div key={s.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{s.name}</h3>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => openStation(s.id, "team", "access")}
              >
                Make or change them
              </button>
            </div>
            {!(codes[s.id] || []).length ? (
              <p className="text-sm text-gray-600 dark:text-gray-300">None.</p>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {codes[s.id].map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-2 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-40">
                      {c.memberName || c.username}
                      <span className="block text-xs text-gray-600 dark:text-gray-300">
                        {c.username}, {accessModeLabel(c.accessMode)}
                        {!c.enabled && ", switched off"}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () => toggleAccessCode(c.id, s.id),
                          c.enabled ? "Switched off." : "Switched on.",
                        )
                      }
                    >
                      {c.enabled ? "Switch off" : "Switch on"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      aria-label={`Delete the sign-in name ${c.username}`}
                      disabled={busy}
                      onClick={() =>
                        setAsk({
                          title: `Delete ${c.username}?`,
                          text: "This name can no longer sign in.",
                          yes: "Delete",
                          run: () =>
                            run(() => deleteAccessCode(c.id, s.id), "Deleted."),
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>
      {ask && (
        <Ask
          title={ask.title}
          yes={ask.yes}
          onNo={() => setAsk(null)}
          onYes={() => {
            const a = ask;
            setAsk(null);
            void a.run();
          }}
        >
          {ask.text}
        </Ask>
      )}
    </div>
  );
}
