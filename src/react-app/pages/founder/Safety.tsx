import { useEffect, useState } from "react";
import { KeyRound, LogOut, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { changeFounderPassword } from "@/react-app/lib/founder-auth";
import {
  finishSecondStep,
  secondStep,
  startSecondStep,
  stopSecondStep,
} from "@/react-app/lib/second-step";
import { getSupabaseClient } from "@/supabase/client";
import { founder, saveCsv, useDo, useFounder, when } from "./api";
import type { Person } from "./People";
import { Again, BOX, HEAD, Loaded, Page, Tag, type Tone, TEXT } from "./parts";

export function Founders({ me }: { me: { id: string; role: string } }) {
  const from = useFounder<{
    founders: Person[];
    names: Array<{ name: string; email: string; on: boolean }>;
  }>("founders");
  const { doing, run } = useDo(from.load);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("admin");
  const [name, setName] = useState({ name: "", email: "" });
  const [ask, setAsk] = useState<Person | null>(null);
  return (
    <Page title="Founders and sign-in" tools={<Again from={from} />}>
      <MySignIn />
      <Loaded from={from}>
        {(d) => (
          <>
            <section className={`${BOX} space-y-3`}>
              <h3 className={HEAD}>Who can open this console</h3>
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {d.founders.map((f) => (
                  <li
                    key={f.id}
                    className="flex flex-wrap items-center gap-2 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-52 break-words text-gray-900 dark:text-white">
                      {f.email}
                      <span className={`block ${TEXT}`}>
                        Last sign-in {when(f.lastSignIn)}
                      </span>
                    </span>
                    <Tag>{f.role}</Tag>
                    <Tag tone={f.secondStep ? "good" : "bad"}>
                      {f.secondStep ? "Second step on" : "Only a password"}
                    </Tag>
                    {me.role === "founder" && f.id !== me.id && (
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={!!doing}
                        onClick={() => setAsk(f)}
                      >
                        Take away
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {me.role === "founder" && (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(
                      "give",
                      () => founder("founder-set", { email, role }),
                      `${email} can open the console now.`,
                    ).then((ok) => ok && setEmail(""));
                  }}
                >
                  <Field
                    label="Email of somebody with an account"
                    className="flex-1 basis-56"
                  >
                    <input
                      type="email"
                      required
                      className={inputClass}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </Field>
                  <Field
                    label="As"
                    hint={
                      role === "founder"
                        ? "can also give this access"
                        : undefined
                    }
                  >
                    <select
                      className={inputClass}
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                    >
                      <option value="admin">Admin</option>
                      <option value="founder">Founder</option>
                    </select>
                  </Field>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!!doing}
                  >
                    <UserPlus size={16} /> Give access
                  </button>
                </form>
              )}
            </section>
            <section className={`${BOX} space-y-3`}>
              <h3 className={HEAD}>Sign-in names</h3>
              <p className={TEXT}>
                A short name to sign in with, instead of an email.
              </p>
              {!d.names.length && <Empty>None.</Empty>}
              {d.names.map((n) => (
                <p
                  key={n.name}
                  className={`flex flex-wrap items-center gap-2 ${TEXT}`}
                >
                  <b>{n.name}</b>{" "}
                  <span className="min-w-0 flex-1 break-words">{n.email}</span>
                  <button
                    type="button"
                    className="btn btn-outline"
                    aria-label={`Delete ${n.name}`}
                    disabled={!!doing}
                    onClick={() =>
                      void run(
                        n.name,
                        () =>
                          founder("name-set", { name: n.name, remove: true }),
                        "Removed.",
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </p>
              ))}
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    "name",
                    () => founder("name-set", name),
                    "Saved.",
                  ).then((ok) => ok && setName({ name: "", email: "" }));
                }}
              >
                <Field label="Name" className="w-40">
                  <input
                    required
                    className={inputClass}
                    value={name.name}
                    onChange={(e) => setName({ ...name, name: e.target.value })}
                  />
                </Field>
                <Field label="Founder" className="flex-1 basis-56">
                  <select
                    required
                    className={inputClass}
                    value={name.email}
                    onChange={(e) =>
                      setName({ ...name, email: e.target.value })
                    }
                  >
                    <option value="">Choose</option>
                    {d.founders.map((f) => (
                      <option key={f.id} value={f.email}>
                        {f.email}
                      </option>
                    ))}
                  </select>
                </Field>
                <button
                  type="submit"
                  className="btn btn-outline"
                  disabled={!!doing}
                >
                  Save name
                </button>
              </form>
            </section>
          </>
        )}
      </Loaded>
      {ask && (
        <Ask
          title={`Take the console away from ${ask.email}?`}
          yes="Take away"
          onNo={() => setAsk(null)}
          onYes={() => {
            const f = ask;
            setAsk(null);
            void run(
              f.id,
              () => founder("founder-set", { email: f.email, role: "user" }),
              "They cannot open the console any more.",
            );
          }}
        >
          Their own account and stations stay as they are.
        </Ask>
      )}
    </Page>
  );
}

function MySignIn() {
  const [on, setOn] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{
    id: string;
    picture: string;
    secret: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [pass, setPass] = useState({ a: "", b: "" });
  const { doing, run } = useDo();
  const look = () =>
    secondStep()
      .then((f) => setOn(!!f))
      .catch(() => setOn(null));
  useEffect(() => void look(), []);
  return (
    <section className={`${BOX} space-y-4`}>
      <h3 className={HEAD}>Your own sign-in</h3>
      <div className="space-y-2">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">
          <ShieldCheck size={16} /> Second step with an app like Google
          Authenticator
          {on != null && (
            <Tag tone={on ? "good" : "bad"}>{on ? "On" : "Off"}</Tag>
          )}
        </p>
        <p className={TEXT}>
          With it, a stolen password opens nothing here. The server asks for the
          code, not only this page.
        </p>
        {on === false && !setup && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!doing}
            onClick={() =>
              void run(
                "start",
                async () => setSetup(await startSecondStep()),
                "Scan the picture with the app.",
              )
            }
          >
            Turn it on
          </button>
        )}
        {setup && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                "finish",
                () => finishSecondStep(setup.id, code),
                "The second step is on.",
              ).then((ok) => {
                if (!ok) return;
                setSetup(null);
                setCode("");
                void look();
              });
            }}
          >
            <img
              src={setup.picture}
              alt="Picture to scan with the app"
              className="h-44 w-44 rounded-lg bg-white p-2"
            />
            <p className={`break-all ${TEXT}`}>
              Or type this key into the app: <code>{setup.secret}</code>
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                aria-label="Code from the app"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                placeholder="6 numbers"
                className={`${inputClass} !w-36`}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!!doing}
              >
                Confirm
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setSetup(null)}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {on && (
          <button
            type="button"
            className="btn btn-outline"
            disabled={!!doing}
            onClick={() =>
              window.confirm(
                "Turn the second step off? A password alone then opens the console.",
              ) && void run("stop", stopSecondStep, "It is off.").then(look)
            }
          >
            Turn it off
          </button>
        )}
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            "pass",
            async () => {
              if (pass.a !== pass.b)
                throw new Error("The two are not the same.");
              const r = await changeFounderPassword(pass.a);
              if (!r.success) throw new Error(r.error);
            },
            "Your new password works from now on.",
          ).then((ok) => ok && setPass({ a: "", b: "" }));
        }}
      >
        <Field label="New password" className="flex-1 basis-44">
          <input
            type="password"
            autoComplete="new-password"
            minLength={12}
            required
            className={inputClass}
            value={pass.a}
            onChange={(e) => setPass({ ...pass, a: e.target.value })}
          />
        </Field>
        <Field label="Once more" className="flex-1 basis-44">
          <input
            type="password"
            autoComplete="new-password"
            required
            className={inputClass}
            value={pass.b}
            onChange={(e) => setPass({ ...pass, b: e.target.value })}
          />
        </Field>
        <button type="submit" className="btn btn-outline" disabled={!!doing}>
          <KeyRound size={16} /> Change
        </button>
      </form>
      <button
        type="button"
        className="btn btn-outline"
        disabled={!!doing}
        onClick={() =>
          void run(
            "others",
            async () => {
              const { error } = await getSupabaseClient().auth.signOut({
                scope: "others",
              });
              if (error) throw new Error(error.message);
            },
            "Every other device is signed out.",
          )
        }
      >
        <LogOut size={16} /> Sign out my other devices
      </button>
    </section>
  );
}

interface Trace {
  id: string;
  what: string;
  about: string;
  detail: string;
  by: string;
  severity: string;
  at: string;
}
const TONES: Record<string, Tone> = {
  danger: "bad",
  warning: "warn",
  success: "good",
};
export function Traces() {
  const [from_, setFrom] = useState(0);
  const from = useFounder<{ rows: Trace[] }>("audit", { from: from_ });
  return (
    <Page
      title="Audit list"
      about="What was done in this console, and by whom. It cannot be changed here."
      tools={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!from.data?.rows.length}
            onClick={() =>
              saveCsv("fuelpro-audit.csv", [
                ["When", "What", "About", "Details", "By"],
                ...(from.data?.rows || []).map((r) => [
                  r.at,
                  r.what,
                  r.about,
                  r.detail,
                  r.by,
                ]),
              ])
            }
          >
            Excel
          </button>
          <Again from={from} />
        </>
      }
    >
      <Loaded from={from}>
        {(d) => (
          <>
            {!d.rows.length && <Empty>Nothing here.</Empty>}
            <ul
              className={`${BOX} divide-y divide-gray-100 !py-1 dark:divide-gray-700`}
            >
              {d.rows.map((r) => (
                <li
                  key={r.id}
                  className="flex flex-wrap items-start gap-2 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1 basis-60 break-words text-gray-900 dark:text-white">
                    {r.what}
                    <span className={`block ${TEXT}`}>
                      {[r.detail, r.by, when(r.at)].filter(Boolean).join(", ")}
                    </span>
                  </span>
                  <Tag tone={TONES[r.severity] || "plain"}>{r.about}</Tag>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-outline"
                disabled={!from_}
                onClick={() => setFrom(Math.max(0, from_ - 100))}
              >
                Newer
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={d.rows.length < 100}
                onClick={() => setFrom(from_ + 100)}
              >
                Older
              </button>
            </div>
          </>
        )}
      </Loaded>
    </Page>
  );
}
