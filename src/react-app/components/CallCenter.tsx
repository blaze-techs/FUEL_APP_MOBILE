/* Call Center: a phone that calls, the calls made with it, and who to call
 * back. The phone itself is lib/phone; PhoneBar shows the call on other tabs. */
import {
  Delete,
  Download,
  Headphones,
  Mic,
  MicOff,
  Pause,
  Pencil,
  Phone,
  PhoneForwarded,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Play,
  Plus,
  Search,
  Settings,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  clock,
  usePhoneContext,
  useSeconds,
} from "@/react-app/components/PhoneBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { personWith, usePeople } from "@/react-app/hooks/usePeople";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  answerAsk,
  answerCall,
  CALLS_KEY,
  callId,
  callWithLine,
  callWithThisPhone,
  clearLast,
  dialable,
  hangUp,
  keySound,
  lineProblem,
  logCall,
  readLine,
  sameNumber,
  saveLine,
  sendKey,
  toggleHold,
  toggleMute,
  transferTo,
  usePhone,
  type CallOutcome,
  type CallRecord,
  type PhoneLine,
} from "@/react-app/lib/phone";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

interface FollowUp {
  id: string;
  contactName: string;
  phone: string;
  note: string;
  dueAt: string;
  done: boolean;
  createdAt: string;
  stationId: string;
}
const OUTCOMES: Record<CallOutcome, string> = {
  "not-set": "Not said",
  resolved: "Solved",
  "follow-up": "Call again",
  voicemail: "No answer",
  abandoned: "Cut off",
};
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
const LETTERS: Record<string, string> = {
  2: "ABC",
  3: "DEF",
  4: "GHI",
  5: "JKL",
  6: "MNO",
  7: "PQRS",
  8: "TUV",
  9: "WXYZ",
  0: "+",
};
type View = "phone" | "history" | "followups" | "line";
const list = <T,>(v: T[] | null | undefined): T[] =>
  Array.isArray(v) ? v.filter(Boolean) : [];

export default function CallCenter({ call }: { call?: string }) {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { people } = usePeople();
  usePhoneContext(people);
  const phone = usePhone();
  const { data: rawCalls, setData: setCalls } = useCloudKV<CallRecord[]>(
    CALLS_KEY,
    stationId,
    [],
  );
  const { data: rawFollow, setData: setFollow } = useCloudKV<FollowUp[]>(
    "call_center_followups",
    stationId,
    [],
  );
  const calls = useMemo(
    () =>
      list(rawCalls).sort((a, b) =>
        String(b.startedAt).localeCompare(String(a.startedAt)),
      ),
    [rawCalls],
  );
  const follow = list(rawFollow);
  const [view, setView] = useState<View>("phone");
  const [number, setNumber] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState("all");
  const [limit, setLimit] = useState(30);
  const [edit, setEdit] = useState<Partial<CallRecord> | null>(null);
  const [deleting, setDeleting] = useState<CallRecord | null>(null);
  const [plan, setPlan] = useState<Partial<FollowUp> | null>(null);

  // Other tabs send a number here to be called.
  useEffect(() => {
    if (!call) return;
    setView("phone");
    setNumber(call);
  }, [call]);

  const today = todayLocalISO();
  const day = (at: string) => {
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? "" : localDateISO(d);
  };
  const todays = calls.filter((c) => day(c.startedAt) === today);
  const answered = calls.filter((c) => c.durationSec > 0);
  const nameOf = (c: { contactName?: string; phone: string }) =>
    c.contactName || personWith(people, c.phone)?.name || c.phone;
  /** Missed, and not spoken to since. */
  const missed = calls.filter(
    (c, i) =>
      c.status === "missed" &&
      calls.findIndex((x) => sameNumber(x.phone, c.phone)) === i,
  );
  const due = follow
    .filter((f) => !f.done)
    .sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));

  const planAgain = (d: Partial<FollowUp>) =>
    setPlan({
      dueAt: localDateISO(new Date(Date.now() + 86_400_000)),
      note: "",
      ...d,
    });

  const q = search.trim().toLowerCase();
  const shown = calls.filter(
    (c) =>
      (only === "all" ||
        (only === "missed"
          ? c.status === "missed"
          : only === "in"
            ? c.direction === "inbound"
            : c.direction === "outbound")) &&
      (!q ||
        `${nameOf(c)} ${c.phone} ${c.notes} ${c.agent}`
          .toLowerCase()
          .includes(q)),
  );

  return (
    <div className="space-y-4" data-ux-surface="call-center">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold">
          <Headphones
            size={20}
            className="text-amber-600 dark:text-amber-400"
          />
          Call Center
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {phone.line === "ready"
            ? `Internet line ready${readLine().number ? `: ${readLine().number}` : ""}.`
            : "Calls go through this phone's own line. An office line can be added under Lines."}
        </p>
      </div>
      <SubTabBar
        tabs={[
          { id: "phone", label: "Phone", icon: Phone },
          {
            id: "history",
            label: missed.length ? `Calls (${missed.length} missed)` : "Calls",
            icon: PhoneIncoming,
          },
          {
            id: "followups",
            label: due.length ? `Call list (${due.length})` : "Call list",
            icon: PhoneForwarded,
          },
          { id: "line", label: "Lines", icon: Settings },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />

      {phone.ask && (
        <AfterCall
          key={phone.ask.id}
          title={`Your call to ${phone.ask.name || phone.ask.phone}`}
          start={{
            id: phone.ask.id,
            contactName: phone.ask.name,
            phone: phone.ask.phone,
            direction: "outbound",
            line: "phone",
            startedAt: new Date(phone.ask.at).toISOString(),
            durationSec: 0,
          }}
          askLength
          onDone={answerAsk}
          onAgain={planAgain}
        />
      )}
      {phone.last && !phone.call && (
        <AfterCall
          key={phone.last.id}
          title={`${phone.last.status === "completed" ? "Call with" : phone.last.status === "missed" ? "Missed call from" : "No answer from"} ${nameOf(phone.last)}`}
          start={phone.last}
          onDone={clearLast}
          onAgain={planAgain}
        />
      )}

      {view === "phone" && (
        <div className="grid items-start gap-4 lg:grid-cols-[22rem_1fr]">
          <div className="card mx-auto w-full max-w-sm">
            {phone.call ? (
              <OnCall />
            ) : (
              <Dialer
                number={number}
                onNumber={setNumber}
                name={personWith(people, number)?.name || ""}
                ready={phone.line === "ready"}
                problem={phone.problem}
                last={calls[0]?.phone}
              />
            )}
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <Stat label="Calls today" value={todays.length} />
              <Stat
                label="Missed, not called back"
                value={missed.length}
                tone={missed.length ? "bad" : "good"}
              />
              <Stat
                label="To call again"
                value={due.length}
                tone={due.some((f) => f.dueAt < today) ? "warn" : "plain"}
              />
              <Stat
                label="Usual length"
                value={
                  answered.length
                    ? clock(
                        answered.reduce((t, c) => t + c.durationSec, 0) /
                          answered.length,
                      )
                    : "No calls yet"
                }
              />
            </div>
            <div className="card space-y-2">
              <h3 className="font-semibold">People</h3>
              <div className="relative">
                <Search
                  size={16}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
                />
                <input
                  aria-label="Search people to call"
                  placeholder="Name or number"
                  className={`${inputClass} pl-9`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <ul className="max-h-96 divide-y divide-gray-200 overflow-auto dark:divide-gray-700">
                {people
                  .filter(
                    (p) =>
                      p.phone &&
                      (!q || `${p.name} ${p.phone}`.toLowerCase().includes(q)),
                  )
                  .slice(0, 60)
                  .map((p) => (
                    <li key={p.id} className="flex items-center gap-2 py-1.5">
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => setNumber(p.phone)}
                      >
                        <span className="block truncate font-medium">
                          {p.name}
                        </span>
                        <span className="text-sm text-gray-600 dark:text-gray-300">
                          {p.phone}
                        </span>
                      </button>
                      <CallButton phone={p.phone} name={p.name} />
                    </li>
                  ))}
              </ul>
              {!people.some((p) => p.phone) && (
                <Empty>
                  Nobody has a phone number yet. Add numbers to contacts,
                  customers, suppliers or staff, and they show here.
                </Empty>
              )}
            </div>
          </div>
        </div>
      )}

      {view === "history" && (
        <div className="card space-y-3">
          <div className="flex flex-wrap gap-2">
            <input
              aria-label="Search calls"
              placeholder="Name, number or note"
              className={`${inputClass} min-w-[12rem] flex-1`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Which calls"
              className={`${inputClass} !w-auto`}
              value={only}
              onChange={(e) => setOnly(e.target.value)}
            >
              <option value="all">All calls</option>
              <option value="in">Came in</option>
              <option value="out">Went out</option>
              <option value="missed">Missed</option>
            </select>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() =>
                setEdit({
                  direction: "inbound",
                  status: "completed",
                  outcome: "resolved",
                  durationSec: 0,
                })
              }
            >
              <Plus size={16} /> Write down a call
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!shown.length}
              onClick={() =>
                downloadCsv(`calls-${today}.csv`, [
                  [
                    "When",
                    "Name",
                    "Number",
                    "Direction",
                    "Result",
                    "Length",
                    "How it went",
                    "By",
                    "Note",
                  ],
                  ...shown.map((c) => [
                    new Date(c.startedAt).toLocaleString("en-GB"),
                    nameOf(c),
                    c.phone,
                    c.direction === "inbound" ? "In" : "Out",
                    c.status,
                    clock(c.durationSec || 0),
                    OUTCOMES[c.outcome] || "",
                    c.agent,
                    c.notes,
                  ]),
                ])
              }
            >
              <Download size={16} /> CSV
            </button>
          </div>
          {shown.length === 0 ? (
            <Empty>{calls.length ? "Nothing matches." : "No calls yet."}</Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {shown.slice(0, limit).map((c) => {
                const Icon =
                  c.status === "missed"
                    ? PhoneMissed
                    : c.direction === "inbound"
                      ? PhoneIncoming
                      : PhoneOutgoing;
                return (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  >
                    <Icon
                      size={18}
                      className={
                        c.status === "missed" || c.status === "failed"
                          ? "text-red-600"
                          : "text-emerald-700 dark:text-emerald-400"
                      }
                    />
                    <span className="min-w-[10rem] flex-1">
                      <span className="font-medium">{nameOf(c)}</span>
                      <span className="block text-sm text-gray-600 dark:text-gray-300">
                        {[
                          new Date(c.startedAt).toLocaleString("en-GB", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }),
                          c.status === "missed"
                            ? "missed"
                            : c.status === "failed"
                              ? "no answer"
                              : c.durationSec
                                ? clock(c.durationSec)
                                : "",
                          c.outcome !== "not-set" ? OUTCOMES[c.outcome] : "",
                          c.agent,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                      {c.notes && (
                        <span className="block text-sm">{c.notes}</span>
                      )}
                    </span>
                    <span className="flex items-center">
                      <button
                        type="button"
                        className="p-2"
                        aria-label={`Call ${nameOf(c)} again later`}
                        onClick={() =>
                          planAgain({
                            contactName: nameOf(c),
                            phone: c.phone,
                            note: c.notes,
                          })
                        }
                      >
                        <PhoneForwarded size={16} />
                      </button>
                      <button
                        type="button"
                        className="p-2"
                        aria-label={`Change the call with ${nameOf(c)}`}
                        onClick={() => setEdit(c)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        type="button"
                        className="p-2 text-red-600"
                        aria-label={`Delete the call with ${nameOf(c)}`}
                        onClick={() => setDeleting(c)}
                      >
                        <Trash2 size={16} />
                      </button>
                      <CallButton phone={c.phone} name={nameOf(c)} />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {shown.length > limit && (
            <button
              type="button"
              className="btn btn-outline w-full"
              onClick={() => setLimit(limit + 30)}
            >
              Show more ({shown.length - limit} left)
            </button>
          )}
        </div>
      )}

      {view === "followups" && (
        <div className="card space-y-3">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => planAgain({})}
          >
            <Plus size={16} /> Plan a call
          </button>
          {follow.length === 0 ? (
            <Empty>Nobody to call again.</Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {[...due, ...follow.filter((f) => f.done)].map((f) => (
                <li key={f.id} className="flex items-center gap-3 py-2">
                  <input
                    type="checkbox"
                    className="h-5 w-5"
                    aria-label={`${f.contactName || f.phone} was called`}
                    checked={f.done}
                    onChange={() =>
                      setFollow((l) =>
                        list(l).map((x) =>
                          x.id === f.id ? { ...x, done: !x.done } : x,
                        ),
                      )
                    }
                  />
                  <span
                    className={`min-w-0 flex-1 ${f.done ? "line-through opacity-70" : ""}`}
                  >
                    <span className="font-medium">
                      {f.contactName || f.phone}
                    </span>
                    <span
                      className={`block text-sm ${!f.done && f.dueAt < today ? "text-red-700 dark:text-red-400" : "text-gray-600 dark:text-gray-300"}`}
                    >
                      {[
                        f.dueAt === today
                          ? "Today"
                          : f.dueAt < today
                            ? `Late: ${f.dueAt}`
                            : f.dueAt,
                        f.note,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Take ${f.contactName || f.phone} off the list`}
                    onClick={() =>
                      setFollow((l) => list(l).filter((x) => x.id !== f.id))
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                  <CallButton phone={f.phone} name={f.contactName} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {view === "line" && <LineSetup />}

      {edit && (
        <form
          className="card space-y-3"
          aria-label="Call"
          onSubmit={(e) => {
            e.preventDefault();
            if (!edit.phone && !edit.contactName)
              return toastError("Enter a name or a number.");
            const full: CallRecord = {
              contactName: "",
              phone: "",
              direction: "inbound",
              status: "completed",
              outcome: "not-set",
              durationSec: 0,
              agent: user?.name || user?.email || "",
              notes: "",
              queueName: "",
              startedAt: new Date().toISOString(),
              stationId: stationId || "default",
              ...edit,
              id: edit.id || callId(),
            };
            setCalls((l) =>
              edit.id
                ? list(l).map((x) => (x.id === edit.id ? full : x))
                : [full, ...list(l)],
            );
            toastSuccess("Call saved.");
            setEdit(null);
          }}
        >
          <h3 className="font-semibold">
            {edit.id ? "Change call" : "Write down a call"}
          </h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Name">
              <input
                className={inputClass}
                value={edit.contactName || ""}
                onChange={(e) =>
                  setEdit({ ...edit, contactName: e.target.value })
                }
              />
            </Field>
            <Field label="Number">
              <input
                className={inputClass}
                inputMode="tel"
                value={edit.phone || ""}
                onChange={(e) => setEdit({ ...edit, phone: e.target.value })}
              />
            </Field>
            <Field label="Direction">
              <select
                className={inputClass}
                value={edit.direction}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    direction: e.target.value as CallRecord["direction"],
                  })
                }
              >
                <option value="inbound">Came in</option>
                <option value="outbound">Went out</option>
              </select>
            </Field>
            <Field label="Minutes">
              <input
                className={inputClass}
                inputMode="decimal"
                defaultValue={
                  edit.durationSec
                    ? String(Math.round(edit.durationSec / 6) / 10)
                    : ""
                }
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    durationSec: Math.round(Number(e.target.value) * 60) || 0,
                  })
                }
              />
            </Field>
            <Field label="How it went">
              <select
                className={inputClass}
                value={edit.outcome}
                onChange={(e) =>
                  setEdit({ ...edit, outcome: e.target.value as CallOutcome })
                }
              >
                {Object.entries(OUTCOMES).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Note">
              <input
                className={inputClass}
                value={edit.notes || ""}
                onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save call
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setEdit(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {plan && (
        <form
          className="card space-y-3"
          aria-label="Call again"
          onSubmit={(e) => {
            e.preventDefault();
            if (!plan.phone) return toastError("Enter the number to call.");
            setFollow((l) => [
              {
                id: `fu_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                contactName: plan.contactName || "",
                phone: plan.phone!,
                note: plan.note || "",
                dueAt: plan.dueAt || today,
                done: false,
                createdAt: new Date().toISOString(),
                stationId: stationId || "default",
              },
              ...list(l),
            ]);
            toastSuccess("Put on the list.");
            setPlan(null);
          }}
        >
          <h3 className="font-semibold">Call again</h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name">
              <input
                className={inputClass}
                list="call-people"
                value={plan.contactName || ""}
                onChange={(e) => {
                  const p = people.find((x) => x.name === e.target.value);
                  setPlan({
                    ...plan,
                    contactName: e.target.value,
                    phone: p?.phone || plan.phone,
                  });
                }}
              />
              <datalist id="call-people">
                {people.map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
              </datalist>
            </Field>
            <Field label="Number">
              <input
                className={inputClass}
                inputMode="tel"
                value={plan.phone || ""}
                onChange={(e) => setPlan({ ...plan, phone: e.target.value })}
              />
            </Field>
            <Field label="Day">
              <input
                type="date"
                className={inputClass}
                value={plan.dueAt || ""}
                onChange={(e) => setPlan({ ...plan, dueAt: e.target.value })}
              />
            </Field>
            <Field label="About">
              <input
                className={inputClass}
                value={plan.note || ""}
                onChange={(e) => setPlan({ ...plan, note: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Put on the list
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPlan(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {deleting && (
        <Ask
          title="Delete this call?"
          yes="Delete call"
          onNo={() => setDeleting(null)}
          onYes={() => {
            setCalls((l) => list(l).filter((x) => x.id !== deleting.id));
            setDeleting(null);
          }}
        >
          {nameOf(deleting)},{" "}
          {new Date(deleting.startedAt).toLocaleString("en-GB")}.
        </Ask>
      )}
    </div>
  );
}

/** Calls over the internet line when it is ready, else with this phone. */
export function startCall(phone: string, name = "", ready = false): void {
  if (!ready) return callWithThisPhone(phone, name);
  const wrong = callWithLine(phone, name);
  if (wrong) toastError(wrong);
}

function CallButton({ phone, name }: { phone: string; name?: string }) {
  const { line, call } = usePhone();
  if (!phone) return null;
  return (
    <button
      type="button"
      className="ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white disabled:opacity-50"
      aria-label={`Call ${name || phone}`}
      disabled={!!call}
      onClick={() => startCall(phone, name, line === "ready")}
    >
      <Phone size={16} />
    </button>
  );
}

function Pad({ onKey }: { onKey: (k: string) => void }) {
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {KEYS.map((k) => (
        <button
          key={k}
          type="button"
          aria-label={`Key ${k}`}
          className="flex h-14 w-[calc(33.333%-0.4rem)] flex-col items-center justify-center rounded-xl bg-gray-100 text-xl font-semibold text-gray-900 active:bg-amber-200 dark:bg-gray-700 dark:text-white"
          onClick={() => onKey(k)}
          onContextMenu={(e) => {
            // A long press on 0 gives the plus sign.
            if (k === "0") {
              e.preventDefault();
              onKey("+");
            }
          }}
        >
          {k}
          <span className="text-[10px] font-normal text-gray-600 dark:text-gray-300">
            {LETTERS[k] || "\u00a0"}
          </span>
        </button>
      ))}
    </div>
  );
}

function Dialer({
  number,
  onNumber,
  name,
  ready,
  problem,
  last,
}: {
  number: string;
  onNumber: (n: string) => void;
  name: string;
  ready: boolean;
  problem: string;
  last?: string;
}) {
  const call = (line: boolean) => {
    // An empty press brings back the last number, as on any phone.
    if (!number) return last && onNumber(last);
    startCall(number, name, line);
  };
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        call(ready);
      }}
    >
      <div className="flex items-center gap-2">
        <input
          aria-label="Number to call"
          inputMode="tel"
          autoComplete="off"
          placeholder="Enter a number"
          className="w-full bg-transparent py-2 text-center text-2xl font-semibold tabular-nums text-gray-900 outline-none dark:text-white"
          value={number}
          onChange={(e) => onNumber(e.target.value.replace(/[^\d+*#\s-]/g, ""))}
        />
        <button
          type="button"
          className="p-2 disabled:opacity-30"
          aria-label="Delete the last digit"
          disabled={!number}
          onClick={() => onNumber(number.slice(0, -1))}
        >
          <Delete size={22} />
        </button>
      </div>
      <p className="min-h-[1.25rem] text-center text-sm text-gray-600 dark:text-gray-300">
        {name ||
          (number && dialable(number) !== number ? dialable(number) : "")}
      </p>
      <Pad
        onKey={(k) => {
          keySound(k);
          onNumber(number + k);
        }}
      />
      {ready && (
        <button
          type="submit"
          className="flex h-14 w-full items-center justify-center gap-2 rounded-full bg-emerald-600 text-lg font-semibold text-white"
        >
          <Phone size={22} /> Call on the internet line
        </button>
      )}
      <button
        type={ready ? "button" : "submit"}
        onClick={ready ? () => call(false) : undefined}
        className={
          ready
            ? "btn btn-outline w-full"
            : "flex h-14 w-full items-center justify-center gap-2 rounded-full bg-emerald-600 text-lg font-semibold text-white"
        }
      >
        <Phone size={ready ? 16 : 22} />{" "}
        {ready ? "Call with this phone" : "Call"}
      </button>
      {problem && (
        <p
          role="status"
          className="text-center text-sm text-red-700 dark:text-red-400"
        >
          {problem}
        </p>
      )}
    </form>
  );
}

function OnCall() {
  const { call } = usePhone();
  const seconds = useSeconds(call?.answered ?? null);
  const [pad, setPad] = useState(false);
  const [to, setTo] = useState<string | null>(null);
  if (!call) return null;
  const incoming = call.direction === "inbound" && !call.answered;
  const round = "flex flex-col items-center gap-1 text-xs";
  const disc =
    "flex h-14 w-14 items-center justify-center rounded-full bg-gray-200 text-gray-900 dark:bg-gray-700 dark:text-white";
  return (
    <div className="space-y-5 py-4 text-center">
      <div>
        <p className="text-sm text-gray-600 dark:text-gray-300" role="status">
          {incoming
            ? "Incoming call"
            : call.state === "calling"
              ? "Calling"
              : call.state === "held"
                ? "On hold"
                : clock(seconds)}
        </p>
        <p className="text-2xl font-bold">{call.name}</p>
        {call.name !== call.phone && <p>{call.phone}</p>}
      </div>
      {call.answered && (
        <div className="flex justify-center gap-4">
          <button type="button" className={round} onClick={toggleMute}>
            <span className={disc}>
              {call.muted ? <MicOff size={22} /> : <Mic size={22} />}
            </span>
            {call.muted ? "Microphone off" : "Microphone"}
          </button>
          <button type="button" className={round} onClick={toggleHold}>
            <span className={disc}>
              {call.state === "held" ? <Play size={22} /> : <Pause size={22} />}
            </span>
            {call.state === "held" ? "Go on" : "Hold"}
          </button>
          <button type="button" className={round} onClick={() => setPad(!pad)}>
            <span className={`${disc} text-xl font-bold`}>#</span>
            Keys
          </button>
          <button
            type="button"
            className={round}
            onClick={() => setTo(to === null ? "" : null)}
          >
            <span className={disc}>
              <PhoneForwarded size={22} />
            </span>
            Pass on
          </button>
        </div>
      )}
      {pad && call.answered && <Pad onKey={sendKey} />}
      {to !== null && call.answered && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (to.trim()) transferTo(to);
            setTo(null);
          }}
        >
          <input
            aria-label="Pass the call on to"
            autoFocus
            inputMode="tel"
            placeholder="Number or extension"
            className={inputClass}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            Pass on
          </button>
        </form>
      )}
      <div className="flex justify-center gap-6">
        {incoming && (
          <button
            type="button"
            aria-label="Answer the call"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white"
            onClick={answerCall}
          >
            <Phone size={26} />
          </button>
        )}
        <button
          type="button"
          aria-label={incoming ? "Refuse the call" : "End the call"}
          className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-white"
          onClick={hangUp}
        >
          <PhoneOff size={26} />
        </button>
      </div>
    </div>
  );
}

/** How did it go? */
function AfterCall({
  title,
  start,
  askLength,
  onDone,
  onAgain,
}: {
  title: string;
  start: Partial<CallRecord> & { id: string; phone: string };
  askLength?: boolean;
  onDone: () => void;
  onAgain: (d: Partial<FollowUp>) => void;
}) {
  const [note, setNote] = useState("");
  const [minutes, setMinutes] = useState("");
  const save = (outcome: CallOutcome) => {
    const spoke = outcome === "resolved" || outcome === "follow-up";
    void logCall({
      ...start,
      outcome,
      notes: note.trim(),
      ...(askLength && {
        status: spoke ? "completed" : "failed",
        durationSec: spoke ? Math.round(Number(minutes) * 60) || 0 : 0,
      }),
    } as CallRecord)
      .then(() => toastSuccess("Call written down."))
      .catch(() => toastError("The call was not saved. Try again."));
    if (outcome === "follow-up")
      onAgain({
        contactName: start.contactName,
        phone: start.phone,
        note: note.trim(),
      });
    onDone();
  };
  return (
    <div className="card space-y-3">
      <h3 className="font-semibold">{title}</h3>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Note" className="min-w-[12rem] flex-1">
          <input
            className={inputClass}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {askLength && (
          <Field label="Minutes" className="w-24">
            <input
              className={inputClass}
              inputMode="decimal"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
            />
          </Field>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {(["resolved", "follow-up", "voicemail", "abandoned"] as const).map(
          (o) => (
            <button
              key={o}
              type="button"
              className="btn btn-outline"
              onClick={() => save(o)}
            >
              {OUTCOMES[o]}
            </button>
          ),
        )}
        <button
          type="button"
          className="px-2 text-sm underline"
          onClick={onDone}
        >
          {askLength ? "It was not made" : "No note"}
        </button>
      </div>
    </div>
  );
}

function LineSetup() {
  const phone = usePhone();
  const [line, setLine] = useState<PhoneLine>(readLine);
  const [more, setMore] = useState(!!line.turn);
  const [checking, setChecking] = useState(false);
  const field = (
    k: keyof PhoneLine,
    label: string,
    extra: React.InputHTMLAttributes<HTMLInputElement> = {},
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <input
        autoComplete="off"
        className={inputClass}
        value={String(line[k] ?? "")}
        onChange={(e) => setLine({ ...line, [k]: e.target.value })}
        {...extra}
      />
    </Field>
  );
  const TONE = {
    off: "Off",
    connecting: "Connecting",
    ready: "Ready",
    failed: "Not working",
  };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="card space-y-2">
        <h3 className="font-semibold">This phone's own line</h3>
        <p className="text-sm">
          Always on. On an Android phone or iPhone, Call opens the phone with
          the number filled in, and the call is made and paid by the SIM card in
          it. On a computer it goes to the phone that is linked there, for
          example with Phone Link on Windows.
        </p>
      </section>
      <form
        className="card space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const wrong = line.on ? lineProblem(line) : "";
          if (wrong) return toastError(wrong);
          if (line.on) {
            setChecking(true);
            try {
              const mic = await navigator.mediaDevices.getUserMedia({
                audio: true,
              });
              mic.getTracks().forEach((t) => t.stop());
              if ("Notification" in window)
                void Notification.requestPermission();
            } catch {
              toastError(
                "Allow the microphone, or the other side hears nothing.",
              );
            } finally {
              setChecking(false);
            }
          }
          await saveLine(line);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Internet line</h3>
          <span
            role="status"
            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${phone.line === "ready" ? "bg-emerald-100 text-emerald-900" : phone.line === "failed" ? "bg-red-100 text-red-900" : "bg-gray-200 text-gray-900"}`}
          >
            {TONE[phone.line]}
          </span>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          A SIP account from a phone company or the office exchange. Ask them
          for its WebSocket (WSS) address, user name and password. Calls then go
          out and come in here, on the number they registered for you, while the
          app is open.
        </p>
        {phone.problem && (
          <p className="text-sm text-red-700 dark:text-red-400">
            {phone.problem}
          </p>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={line.on}
            onChange={(e) => setLine({ ...line, on: e.target.checked })}
          />
          Use this line on this device
        </label>
        {field("server", "Server address", {
          placeholder: "wss://sip.example.com:8089/ws",
          inputMode: "url",
        })}
        <div className="grid items-start gap-3 sm:grid-cols-2">
          {field("user", "User name or extension")}
          {field("password", "Password", { type: "password" })}
          {field("number", "Registered number", { inputMode: "tel" })}
          {field("name", "Name others see")}
        </div>
        <button
          type="button"
          className="text-sm underline"
          onClick={() => setMore(!more)}
        >
          {more ? "Fewer settings" : "More settings"}
        </button>
        {more && (
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {field("domain", "SIP domain", {}, "Empty: the server's name.")}
            {field("turn", "TURN relay", {
              placeholder: "turn:relay.example.com:3478",
            })}
            {field("turnUser", "Relay user")}
            {field("turnPassword", "Relay password", { type: "password" })}
          </div>
        )}
        <button type="submit" className="btn btn-primary" disabled={checking}>
          Save and connect
        </button>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          Kept on this device only, so every worker can have their own
          extension.
        </p>
      </form>
    </div>
  );
}
