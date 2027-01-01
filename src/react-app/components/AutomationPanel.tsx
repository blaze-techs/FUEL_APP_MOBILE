/**
 * Automation Engine: the station's own rules, ordering when stock is low, and
 * what ran. What a rule can do is in `lib/rules`.
 */
import { useEffect, useState } from "react";
import {
  Bell,
  History,
  ListChecks,
  Package,
  Pencil,
  Play,
  Plus,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import SubTabBar from "@/react-app/components/SubTabBar";
import { Ask, Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { runRule } from "@/react-app/hooks/useStationRules";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import {
  dismissReorder,
  fulfillReorder,
  getAutomationPrefs,
  getAutoReorders,
  saveAutomationPrefs,
  type AutomationPreferences,
} from "@/react-app/lib/automation-engine";
import { missingFor, type CommConfig } from "@/react-app/lib/messaging";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  DAYS,
  IDEAS,
  inWords,
  readRules,
  RULES_KEY,
  RUNS_KEY,
  WORDS,
  wrongRule,
  type Rule,
  type Run,
  type Then,
  type When,
} from "@/react-app/lib/rules";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { FOLLOWABLE, HOOKS_KEY, readHooks } from "@/react-app/lib/web-events";

type View = "rules" | "reorders" | "log";
const TABS = [
  { id: "rules", label: "Rules", icon: ListChecks },
  { id: "reorders", label: "Ordering", icon: ShoppingCart },
  { id: "log", label: "What ran", icon: History },
];
const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const text = "text-sm text-gray-700 dark:text-gray-200";

export default function AutomationPanel() {
  const [view, setView] = useState<View>("rules");
  useSubTabDeepLink("automation", (v: string) =>
    setView((v === "settings" ? "rules" : v) as View),
  );
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Automation Engine
        </h2>
        <p className={text}>
          Let the app watch the station and tell you, or others, when something
          happens.
        </p>
      </div>
      <SubTabBar
        host="automation"
        tabs={TABS}
        active={view}
        onChange={(v) => setView(v as View)}
      />
      {view === "rules" && <Rules />}
      {view === "reorders" && <Ordering />}
      {view === "log" && <WhatRan />}
    </div>
  );
}

const EMPTY: Rule = {
  id: "",
  name: "",
  on: true,
  when: { kind: "change", tab: "expenses", action: "added" },
  then: { kind: "show", text: "{who} added {what}" },
};

function Rules() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data, setData, loading } = useCloudKV<Rule[]>(
    RULES_KEY,
    stationId,
    [],
  );
  const { data: runs } = useCloudKV<Run[]>(RUNS_KEY, stationId, []);
  const rules = readRules(data);
  const [form, setForm] = useState<Rule | null>(null);
  const [gone, setGone] = useState<Rule | null>(null);
  const [busy, setBusy] = useState("");
  const last = (id: string) =>
    (Array.isArray(runs) ? runs : []).find((r) => r.ruleId === id);
  const put = (r: Rule) =>
    setData((l) => {
      const now = readRules(l);
      return now.some((x) => x.id === r.id)
        ? now.map((x) => (x.id === r.id ? r : x))
        : [...now, r];
    });
  const test = async (r: Rule) => {
    if (!currentStation) return;
    setBusy(r.id);
    const run = await runRule(r, currentStation, {
      id: "test",
      at: new Date().toISOString(),
      by: "You",
      area: "Test",
      tab: "automation",
      action: "changed",
      what: "a test",
    });
    setBusy("");
    if (run.ok) toastSuccess("It works.");
    else toastError(run.text);
  };
  const ideas = IDEAS.filter((i) => !rules.some((r) => r.name === i.name));
  const [may, setMay] = useState(
    typeof Notification === "undefined" ? "none" : Notification.permission,
  );
  return (
    <div className="space-y-3">
      {may === "default" && (
        <div className={`${box} flex flex-wrap items-center gap-3 p-3`}>
          <Bell size={18} />
          <p className={`${text} flex-1 basis-52`}>
            Notes can also come up on this device when the app is in the
            background.
          </p>
          <button
            type="button"
            className="btn btn-outline"
            onClick={async () => setMay(await Notification.requestPermission())}
          >
            Allow
          </button>
        </div>
      )}
      {form ? (
        <RuleForm
          rule={form}
          onCancel={() => setForm(null)}
          onSave={(r) => {
            put({ ...r, id: r.id || crypto.randomUUID() });
            setForm(null);
            toastSuccess("The rule is saved.");
          }}
        />
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setForm(EMPTY)}
        >
          <Plus size={16} /> New rule
        </button>
      )}
      {!loading && !rules.length && !form && (
        <Empty>There are no rules yet. Start with one of these.</Empty>
      )}
      <ul className="space-y-2">
        {rules.map((r) => {
          const ran = last(r.id);
          return (
            <li key={r.id} className={`${box} flex flex-wrap gap-3 p-3`}>
              <input
                type="checkbox"
                className="mt-1 h-5 w-5"
                aria-label={`${r.name}: on`}
                checked={r.on}
                onChange={(e) => put({ ...r, on: e.target.checked })}
              />
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-words font-medium text-gray-900 dark:text-white">
                  {r.name}
                </p>
                <p className="break-words text-sm text-gray-600 dark:text-gray-300">
                  {inWords(r, FOLLOWABLE)}
                </p>
                {ran && (
                  <p
                    className={`text-xs ${ran.ok ? "text-gray-600 dark:text-gray-300" : "text-red-700 dark:text-red-300"}`}
                  >
                    Last time {new Date(ran.at).toLocaleString()}
                    {ran.ok ? "" : ` (${ran.text})`}
                  </p>
                )}
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!!busy}
                  onClick={() => void test(r)}
                >
                  <Play size={16} /> {busy === r.id ? "Testing…" : "Test"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Change ${r.name}`}
                  onClick={() => setForm(r)}
                >
                  <Pencil size={16} />
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Delete ${r.name}`}
                  onClick={() => setGone(r)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {ideas.length > 0 && !form && (
        <section className={box}>
          <h3 className="mb-2 font-semibold text-gray-900 dark:text-white">
            Ready-made rules
          </h3>
          <ul className="space-y-2">
            {ideas.map((i) => (
              <li key={i.name} className="flex flex-wrap items-center gap-2">
                <span className={`${text} flex-1 basis-52`}>
                  <b>{i.name}.</b> {inWords({ ...i, id: "" }, FOLLOWABLE)}
                </span>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Add: ${i.name}`}
                  onClick={() => put({ ...i, id: crypto.randomUUID() })}
                >
                  <Plus size={16} /> Add
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs text-gray-600 dark:text-gray-300">
        Rules run while the app is open on any device of the station. A rule
        with a time still runs when the app is opened up to six hours later.
        Each rule stops for a while after twenty times in an hour.
      </p>
      {gone && (
        <Ask
          title={`Delete “${gone.name}”?`}
          yes="Delete"
          onNo={() => setGone(null)}
          onYes={() => {
            setData((l) => readRules(l).filter((x) => x.id !== gone.id));
            setGone(null);
          }}
        >
          It stops at once.
        </Ask>
      )}
    </div>
  );
}

function RuleForm({
  rule,
  onSave,
  onCancel,
}: {
  rule: Rule;
  onSave: (r: Rule) => void;
  onCancel: () => void;
}) {
  const { currentStation } = useStations();
  const [r, setR] = useState(rule);
  const { data: hooksRaw } = useCloudKV<unknown[]>(
    HOOKS_KEY,
    currentStation?.id,
    [],
  );
  const { data: comm } = useCloudKV<Partial<CommConfig>>(
    "comm_integration_config",
    currentStation?.id,
    {},
  );
  const hooks = readHooks(hooksRaw);
  const setWhen = (w: Partial<When>) =>
    setR((x) => ({ ...x, when: { ...x.when, ...w } as When }));
  const setThen = (t: Partial<Then>) =>
    setR((x) => ({ ...x, then: { ...x.then, ...t } as Then }));
  const old = r.then.kind === "hook" ? "" : r.then.text;
  const missing =
    r.then.kind === "send" ? missingFor(comm, r.then.channel) : [];
  return (
    <form
      className={`${box} grid gap-3 sm:grid-cols-2`}
      onSubmit={(e) => {
        e.preventDefault();
        const wrong = wrongRule(r);
        if (wrong) return toastError(wrong);
        onSave(r);
      }}
    >
      <Field label="Name of the rule" className="sm:col-span-2">
        <input
          className={inputClass}
          value={r.name}
          onChange={(e) => setR({ ...r, name: e.target.value })}
        />
      </Field>
      <Field label="When">
        <select
          className={inputClass}
          value={r.when.kind}
          onChange={(e) =>
            setR({
              ...r,
              when:
                e.target.value === "time"
                  ? { kind: "time", days: [0, 1, 2, 3, 4, 5, 6], at: "18:00" }
                  : { kind: "change", tab: "expenses", action: "added" },
            })
          }
        >
          <option value="change">Something changes</option>
          <option value="time">At a set time</option>
        </select>
      </Field>
      {r.when.kind === "change" ? (
        <>
          <Field label="Where">
            <select
              className={inputClass}
              value={r.when.tab}
              onChange={(e) => setWhen({ tab: e.target.value })}
            >
              <option value="*">Anywhere</option>
              {FOLLOWABLE.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="What happens">
            <select
              className={inputClass}
              value={r.when.action}
              onChange={(e) =>
                setWhen({ action: e.target.value as "any" | "added" })
              }
            >
              <option value="added">It is added</option>
              <option value="changed">It is changed</option>
              <option value="deleted">It is deleted</option>
              <option value="any">Any of these</option>
            </select>
          </Field>
          <Field
            label="Only when it says"
            hint="For example a name, or “price”. Leave it empty for all."
          >
            <input
              className={inputClass}
              value={r.when.word || ""}
              onChange={(e) => setWhen({ word: e.target.value })}
            />
          </Field>
        </>
      ) : (
        <>
          <Field label="Time">
            <input
              type="time"
              className={inputClass}
              value={r.when.at}
              onChange={(e) => setWhen({ at: e.target.value })}
            />
          </Field>
          <fieldset className="text-sm sm:col-span-2">
            <legend className="mb-1 font-medium text-gray-700 dark:text-gray-200">
              Days
            </legend>
            <div className="flex flex-wrap gap-2">
              {DAYS.map((d, i) => {
                const days = r.when.kind === "time" ? r.when.days : [];
                return (
                  <label
                    key={d}
                    className="flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-gray-900 dark:border-gray-600 dark:text-white"
                  >
                    <input
                      type="checkbox"
                      checked={days.includes(i)}
                      onChange={(e) =>
                        setWhen({
                          days: e.target.checked
                            ? [...days, i].sort()
                            : days.filter((x) => x !== i),
                        })
                      }
                    />
                    {d}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </>
      )}
      <Field label="Then">
        <select
          className={inputClass}
          value={r.then.kind}
          onChange={(e) =>
            setR({
              ...r,
              then:
                e.target.value === "hook"
                  ? { kind: "hook", hookId: hooks[0]?.id || "" }
                  : e.target.value === "send"
                    ? { kind: "send", channel: "sms", to: "", text: old }
                    : { kind: "show", text: old },
            })
          }
        >
          <option value="show">Show a note in the app</option>
          <option value="send">Send a message</option>
          <option value="hook">Tell another system (webhook)</option>
        </select>
      </Field>
      {r.then.kind === "send" && (
        <>
          <Field label="By">
            <select
              className={inputClass}
              value={r.then.channel}
              onChange={(e) => setThen({ channel: e.target.value as "sms" })}
            >
              <option value="sms">SMS</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
            </select>
          </Field>
          <Field label="To">
            <input
              className={inputClass}
              value={r.then.to}
              placeholder={
                r.then.channel === "email" ? "name@example.com" : "0712 345 678"
              }
              onChange={(e) => setThen({ to: e.target.value })}
            />
          </Field>
          {missing.length > 0 && (
            <div className={`${text} sm:col-span-2`}>
              This is not set up yet ({missing.join(", ")}).{" "}
              <button
                type="button"
                className="font-medium underline"
                onClick={() =>
                  navigateToTab("communication", { subTab: "settings" })
                }
              >
                Set it up in Communication
              </button>
            </div>
          )}
        </>
      )}
      {r.then.kind === "hook" ? (
        <Field
          label="Webhook"
          hint={
            hooks.length ? undefined : "Add one in Integration Hub, Webhooks."
          }
        >
          <select
            className={inputClass}
            value={r.then.hookId}
            onChange={(e) => setThen({ hookId: e.target.value })}
          >
            <option value="">Choose…</option>
            {hooks.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <Field
          label="Text"
          className="sm:col-span-2"
          hint={
            <span className="flex flex-wrap gap-1.5">
              {WORDS.filter(
                ([k]) =>
                  r.when.kind === "change" ||
                  !["what", "details", "who"].includes(k),
              ).map(([k, what]) => (
                <button
                  key={k}
                  type="button"
                  className="rounded-md border border-gray-300 px-2 py-1 dark:border-gray-600"
                  onClick={() => setThen({ text: `${old} {${k}}`.trim() })}
                >
                  {what}
                </button>
              ))}
            </span>
          }
        >
          <textarea
            className={inputClass}
            rows={3}
            value={old}
            onChange={(e) => setThen({ text: e.target.value })}
          />
        </Field>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" className="btn btn-primary">
          Save the rule
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Ordering() {
  const { currentStation } = useStations();
  const [prefs, setPrefs] = useState<AutomationPreferences | null>(null);
  const [list, setList] = useState<any[] | null>(null);
  const [got, setGot] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const load = async () =>
    setList(
      (await getAutoReorders()).filter(
        (r) => r.status === "pending" && r.stationId === currentStation?.id,
      ),
    );
  useEffect(() => {
    void getAutomationPrefs().then(setPrefs);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStation?.id]);
  const change = (c: Partial<AutomationPreferences>) => {
    if (!prefs) return;
    const next = { ...prefs, ...c };
    setPrefs(next);
    void saveAutomationPrefs(next);
  };
  if (!prefs || !list) return <p className={text}>One moment…</p>;
  return (
    <div className="space-y-4">
      <section className={`${box} space-y-3`}>
        {(
          [
            [
              "Tell me when shop stock is low",
              prefs.autoReorderEnabled,
              (v: boolean) => change({ autoReorderEnabled: v }),
            ],
            [
              "Show a note when that happens",
              prefs.notifications.reorderCreated,
              (v: boolean) => change({ notifications: { reorderCreated: v } }),
            ],
            [
              "Write a stock movement when stock is changed on the product itself",
              prefs.autoRecordStockOnProductEdit,
              (v: boolean) => change({ autoRecordStockOnProductEdit: v }),
            ],
          ] as Array<[string, boolean, (v: boolean) => void]>
        ).map(([label, on, set]) => (
          <label
            key={label}
            className="flex items-center gap-3 text-sm text-gray-900 dark:text-white"
          >
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={on}
              onChange={(e) => set(e.target.checked)}
            />
            {label}
          </label>
        ))}
        <Field
          label="How early"
          className="max-w-xs"
          hint="Each product has its own reorder level in Stock Management."
        >
          <select
            className={inputClass}
            value={prefs.autoReorderThresholdMultiplier}
            onChange={(e) =>
              change({ autoReorderThresholdMultiplier: Number(e.target.value) })
            }
          >
            {[
              ...new Set([
                0.5,
                1,
                1.5,
                2,
                prefs.autoReorderThresholdMultiplier,
              ]),
            ]
              .sort()
              .map((n) => (
                <option key={n} value={n}>
                  {n === 1
                    ? "At the reorder level"
                    : n < 1
                      ? `Later, at ${Math.round(n * 100)}% of it`
                      : `Earlier, at ${Math.round(n * 100)}% of it`}
                </option>
              ))}
          </select>
        </Field>
      </section>
      <h3 className="font-semibold text-gray-900 dark:text-white">To order</h3>
      {!list.length && <Empty>Nothing has to be ordered now.</Empty>}
      <ul className="space-y-2">
        {list.map((r) => {
          const qty = got[r.id] ?? String(r.suggestedQty);
          return (
            <li
              key={r.id}
              className={`${box} flex flex-wrap items-end gap-3 p-3`}
            >
              <div className="min-w-0 flex-1 basis-44">
                <p className="break-words font-medium text-gray-900 dark:text-white">
                  {r.productName}
                </p>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  {r.currentStock} left, reorder level {r.reorderLevel}
                </p>
              </div>
              <Field label="Came in" className="w-24">
                <input
                  className={inputClass}
                  inputMode="numeric"
                  aria-label={`Came in: ${r.productName}`}
                  value={qty}
                  onChange={(e) => setGot({ ...got, [r.id]: e.target.value })}
                />
              </Field>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!!busy}
                  onClick={async () => {
                    const n = Number(qty);
                    if (!(n > 0)) return toastError("Write how many came in.");
                    setBusy(r.id);
                    const done = await fulfillReorder(r.id, n);
                    setBusy("");
                    if (!done.success)
                      return toastError(
                        done.error || "The stock was not changed.",
                      );
                    toastSuccess(`${n} added to the stock.`);
                    await load();
                  }}
                >
                  <Package size={16} /> Add to stock
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() =>
                    navigateToTab("suppliers", { subTab: "purchases" })
                  }
                >
                  Order it
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  aria-label={`Not now: ${r.productName}`}
                  onClick={async () => {
                    await dismissReorder(r.id);
                    await load();
                  }}
                >
                  Not now
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function WhatRan() {
  const { currentStation } = useStations();
  const { data, setData } = useCloudKV<Run[]>(RUNS_KEY, currentStation?.id, []);
  const runs = (Array.isArray(data) ? data : []).filter((r) => r.text);
  const [ask, setAsk] = useState(false);
  if (!runs.length) return <Empty>No rule has run yet.</Empty>;
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="btn btn-outline"
        onClick={() => setAsk(true)}
      >
        <Trash2 size={16} /> Empty the list
      </button>
      <ul className={`${box} divide-y divide-gray-100 dark:divide-gray-700`}>
        {runs.slice(0, 100).map((r) => (
          <li key={r.id} className="py-2 text-sm">
            <p className="flex flex-wrap justify-between gap-x-3">
              <span
                className={`font-medium ${r.ok ? "text-gray-900 dark:text-white" : "text-red-700 dark:text-red-300"}`}
              >
                {r.name}
                {r.ok ? "" : ": did not work"}
              </span>
              <span className="text-gray-600 dark:text-gray-300">
                {new Date(r.at).toLocaleString()}
              </span>
            </p>
            <p className="whitespace-pre-line break-words text-gray-700 dark:text-gray-200">
              {r.text}
            </p>
          </li>
        ))}
      </ul>
      {ask && (
        <Ask
          title="Empty this list?"
          yes="Empty it"
          onNo={() => setAsk(false)}
          onYes={() => {
            // Today's timed rules stay, or they would run again.
            const day = Date.now() - 36 * 3_600_000;
            setData((l) =>
              (l || [])
                .filter((r) => r.day && new Date(r.at).getTime() > day)
                .map((r) => ({ ...r, text: "" })),
            );
            setAsk(false);
          }}
        >
          The rules themselves stay.
        </Ask>
      )}
    </div>
  );
}
