/** Asking the station for a change, and what became of it. */
import { Send } from "lucide-react";
import { useEffect, useState } from "react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import {
  CHANGE_RULES,
  checkChange,
  STATUS_TEXT,
  statusOf,
  waitText,
  type ChangeField,
  type ChangeKind,
  type ChangeRequest,
} from "@/react-app/lib/change-kinds";
import { CATEGORIES } from "@/react-app/lib/spending";
import { todayLocalISO } from "@/react-app/lib/dates";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const clock = (until: string, now: number) => {
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  return s >= 3600
    ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
    : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const TONE = {
  waiting: "text-sky-700 dark:text-sky-300",
  approved: "text-emerald-700 dark:text-emerald-400",
  refused: "text-red-700 dark:text-red-400",
  expired: "text-amber-700 dark:text-amber-400",
};

export function AskChange({
  kinds,
  fuels,
  customers,
  requests,
  minutes,
  station,
  send,
}: {
  kinds: ChangeKind[];
  fuels: string[];
  customers: string[];
  requests: ChangeRequest[];
  minutes: number;
  station: string;
  /** Resolves to what was wrong, or "". */
  send: (kind: ChangeKind, data: Record<string, string>) => Promise<string>;
}) {
  const [kind, setKind] = useState<ChangeKind | null>(null);
  const [data, setData] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const waits = requests.some((r) => r.status === "waiting");
  useEffect(() => {
    if (!waits) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [waits]);
  const open = (k: ChangeKind, old: ChangeRequest["data"] = {}) => {
    setKind(k);
    setSaid(null);
    setData({
      ...Object.fromEntries(
        CHANGE_RULES[k].fields
          .filter((f) => f.type === "date")
          .map((f) => [f.key, todayLocalISO()]),
      ),
      ...Object.fromEntries(
        Object.entries(old).map(([a, b]) => [a, String(b)]),
      ),
    });
  };
  const choices = (f: ChangeField) =>
    f.options ??
    (f.from === "fuels"
      ? fuels
      : f.from === "customers"
        ? customers
        : CATEGORIES.map((c) => c.label as string));
  const go = async () => {
    if (!kind || busy) return;
    const ok = checkChange(kind, data);
    if ("error" in ok) return setSaid({ bad: true, text: ok.error });
    setBusy(true);
    const wrong = await send(kind, data);
    setBusy(false);
    if (wrong) return setSaid({ bad: true, text: wrong });
    setKind(null);
    setSaid({
      bad: false,
      text: `Sent. ${station} has ${waitText(minutes)} to approve it.`,
    });
  };
  return (
    <div className="space-y-4">
      <section className={`${box} space-y-3`}>
        <h2 className="font-semibold text-gray-900 dark:text-white">
          What should change?
        </h2>
        <p className="text-sm text-gray-700 dark:text-gray-200">
          {station} has {waitText(minutes)} to approve it. Until then, and
          without an approval, everything stays as it is.
        </p>
        <div className="flex flex-wrap gap-2">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              className={`btn btn-sm !w-auto ${kind === k ? "btn-primary" : "btn-outline"}`}
              onClick={() => open(k)}
            >
              {CHANGE_RULES[k].label}
            </button>
          ))}
        </div>
        {kind && (
          <form
            aria-label={CHANGE_RULES[kind].label}
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            {CHANGE_RULES[kind].fields.map((f) => {
              const p = {
                className: inputClass,
                value: data[f.key] || "",
                onChange: (e: { target: { value: string } }) =>
                  setData((d) => ({ ...d, [f.key]: e.target.value })),
              };
              const list = f.type === "choice" ? choices(f) : [];
              return (
                <Field
                  key={f.key}
                  label={f.optional ? `${f.label} (optional)` : f.label}
                  className={f.type === "long" ? "sm:col-span-2" : ""}
                >
                  {f.type === "choice" && list.length ? (
                    <select {...p}>
                      <option value="">Choose</option>
                      {list.map((o) => (
                        <option key={o}>{o}</option>
                      ))}
                    </select>
                  ) : f.type === "long" ? (
                    <textarea rows={3} {...p} />
                  ) : (
                    <input
                      type={f.type === "date" ? "date" : "text"}
                      inputMode={f.type === "number" ? "decimal" : undefined}
                      {...p}
                    />
                  )}
                </Field>
              );
            })}
            <div className="sm:col-span-2">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Send size={16} /> {busy ? "Sending…" : "Ask the station"}
              </button>
            </div>
          </form>
        )}
        {said && (
          <p
            role={said.bad ? "alert" : "status"}
            className={`text-sm ${said.bad ? TONE.refused : TONE.approved}`}
          >
            {said.text}
          </p>
        )}
      </section>
      <section aria-label="What you asked for" className={box}>
        <h2 className="mb-2 font-semibold text-gray-900 dark:text-white">
          What you asked for
        </h2>
        {!requests.length ? (
          <Empty>Nothing yet.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {requests.map((r) => {
              const s = statusOf(r, now);
              return (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center gap-2 py-2 text-sm text-gray-800 dark:text-gray-100"
                >
                  <span className="min-w-0 flex-1 basis-52 break-words">
                    <b>{CHANGE_RULES[r.kind]?.label}</b>{" "}
                    {Object.values(r.data).join(", ")}
                    <span className={`block text-xs ${TONE[s]}`}>
                      {s === "waiting"
                        ? `Waiting, ${clock(r.until, now)} left`
                        : STATUS_TEXT[s]}
                      {r.answer && `: ${r.answer}`}
                    </span>
                  </span>
                  {(s === "expired" || s === "refused") &&
                    kinds.includes(r.kind) && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm !w-auto"
                        onClick={() => open(r.kind, r.data)}
                      >
                        Ask again
                      </button>
                    )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
