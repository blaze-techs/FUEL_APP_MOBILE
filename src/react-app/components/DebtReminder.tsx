/* Reminders for customers who owe money. The list and the amounts come from
 * the credit accounts and fuel statements, so nothing is typed twice. */
import {
  Bell,
  Clock,
  Download,
  Mail,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import ExportDropdown from "@/react-app/components/ExportDropdown";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { normalizeDocumentsConfig } from "@/react-app/lib/invoice-config";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { buildWhatsAppWebUrl } from "@/react-app/lib/payslip-delivery";
import {
  dueAt,
  formatReminderMessage,
  isDue,
  nextTime,
  SCHEDULED_REMINDERS_KEY,
  sent,
  type ReminderMethod,
  type ScheduledReminder,
} from "@/react-app/lib/scheduled-reminder-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import {
  exportDebtExcel,
  exportDebtPDF,
  exportDebtTXT,
} from "@/react-app/utils/exportUtils";
import { formatNumber } from "@/react-app/utils/formatUtils";

const TEMPLATE =
  "Dear {{name}}, this is a reminder that {{currency}} {{amount}} for fuel supplied remains unpaid. Kindly settle the amount. Thank you.";
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const num = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

interface Letter {
  name: string;
  amount: string;
  till: string;
  bank: string;
  acName: string;
  acNo: string;
  contact: string;
  email: string;
  manager: string;
}
const NO_PLAN = {
  name: "",
  contact: "",
  amount: "",
  method: "whatsapp" as ReminderMethod,
  message: TEMPLATE,
  every: "month" as "day" | "week" | "month" | "once",
  time: "09:00",
  day: "1",
  weekday: "1",
  date: "",
};

export default function DebtReminder() {
  const { state, dispatch } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const { customers, debts, total, overdue } = useCustomerDebts();
  const owing = debts.filter((d) => d.owed > 0.005);
  const { data: documents } = useCloudKV<unknown>(
    "documents_config",
    stationId,
  );
  const { data: plans, setData: setPlans } = useCloudKV<ScheduledReminder[]>(
    SCHEDULED_REMINDERS_KEY,
    stationId,
    [],
  );
  const history = useMemo(
    () =>
      Object.entries(state.debtHistory || {}).sort(([a], [b]) =>
        b.localeCompare(a),
      ),
    [state.debtHistory],
  );

  // Payment details are the same in every letter: take the last ones used.
  const details = useMemo(() => {
    const last = (history[0]?.[1] || {}) as any;
    const bank = normalizeDocumentsConfig(documents).bankDetails;
    return {
      till: last.till || "",
      bank: last.bank || bank.bankName,
      acName: last.acName || bank.accountName,
      acNo: last.acNo || bank.accountNumber,
      manager: last.manager || "",
    };
  }, [history, documents]);
  const [draft, setDraft] = useState<Partial<Letter>>({});
  const letter: Letter = {
    name: "",
    amount: "",
    contact: "",
    email: "",
    ...details,
    ...draft,
  };
  const set = (key: keyof Letter) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((d) => ({ ...d, [key]: e.target.value }));
  const [deleting, setDeleting] = useState<string | null>(null);
  const [plan, setPlan] = useState<typeof NO_PLAN | null>(null);

  const owes = (name: string) =>
    customers.find((c) => sameCustomer(c.name, name));
  const pick = (name: string) => {
    const c = owes(name);
    setDraft((d) => ({
      ...d,
      name,
      ...(c
        ? {
            amount: c.owed > 0 ? c.owed.toFixed(2) : "",
            contact: c.phone || "",
            email: c.email || "",
          }
        : {}),
    }));
  };

  const company = state.companyData;
  /** Only the lines that have something to say. */
  const text = (l: Letter) =>
    [
      `Dear ${l.name},`,
      "",
      `This is a gentle reminder that ${currency} ${formatNumber(num(l.amount), 2)} for fuel supplied remains unpaid.`,
      ...(l.till
        ? ["", `Kindly settle the amount via Till:`, `Buy Goods: ${l.till}`]
        : []),
      ...(l.bank || l.acNo
        ? [
            "",
            "For bank transfer:",
            ...(l.bank ? [`Bank: ${l.bank}`] : []),
            ...(l.acName ? [`A/C Name: ${l.acName}`] : []),
            ...(l.acNo ? [`A/C No.: ${l.acNo}`] : []),
          ]
        : []),
      "",
      "Please send us the confirmation after you pay. Thank you.",
      "",
      ...(l.manager ? [l.manager] : []),
      company?.name || currentStation?.name || "Fuel station",
      ...(company?.contacts ? [company.contacts] : []),
    ].join("\n");

  const send = (
    method: ReminderMethod,
    to: string,
    message: string,
  ): boolean => {
    if (method === "email") {
      window.location.href = `mailto:${to}?subject=${encodeURIComponent("Payment reminder")}&body=${encodeURIComponent(message)}`;
      return true;
    }
    const url =
      method === "sms"
        ? `sms:${to}?body=${encodeURIComponent(message)}`
        : to
          ? buildWhatsAppWebUrl(to, message)
          : `https://wa.me/?text=${encodeURIComponent(message)}`;
    return Boolean(window.open(url, "_blank", "noopener")) || true;
  };
  const check = () => {
    if (!letter.name.trim()) toastError("Choose the customer first.");
    else if (!(num(letter.amount) > 0)) toastError("Enter the amount.");
    else return true;
    return false;
  };
  const remindNow = (name: string) => {
    const c = owes(name)!;
    send(
      "whatsapp",
      c.phone,
      text({ ...letter, name, amount: c.owed.toFixed(2) }),
    );
  };

  const exportData = () => ({
    ...state,
    debtData: {
      ...letter,
      amount: formatNumber(num(letter.amount), 2),
      method: "WhatsApp",
    },
  });
  const guarded = (run: () => unknown) => async () => {
    if (check()) await run();
  };

  const savePlan = () => {
    if (!plan) return;
    if (!plan.name.trim()) return toastError("Choose the customer.");
    if (!plan.contact.trim())
      return toastError("Enter a phone number or email address.");
    const [hour, minute] = plan.time.split(":").map(Number);
    const once = plan.every === "once" ? plan.date.split("-").map(Number) : [];
    if (plan.every === "once" && once.length !== 3)
      return toastError("Choose the date.");
    const at = {
      hour,
      minute,
      weekday: plan.every === "week" ? Number(plan.weekday) : null,
      dayOfMonth:
        plan.every === "month"
          ? Math.min(31, Math.max(1, Number(plan.day) || 1))
          : (once[2] ?? null),
      month: once[1] ?? null,
    };
    const now = Date.now();
    setPlans((list) => [
      {
        ...at,
        id: `reminder_${now}_${Math.random().toString(36).slice(2, 8)}`,
        customerName: plan.name.trim(),
        amount: num(plan.amount),
        currency,
        contact: plan.contact.trim(),
        method: plan.method,
        messageFormat: plan.message,
        recurring: plan.every !== "once",
        enabled: true,
        createdAt: now,
        lastFiredAt: null,
        nextFireAt: nextTime(at, now),
      },
      ...(list || []),
    ]);
    toastSuccess("Reminder planned.");
    setPlan(null);
  };
  const live = (r: ScheduledReminder) => {
    const c = owes(r.customerName);
    return c ? c.owed : r.amount;
  };
  const due = (plans || []).filter((r) => isDue(r));
  const change = (r: ScheduledReminder, to: ScheduledReminder | null) =>
    setPlans((list) =>
      (list || []).flatMap((x) => (x.id !== r.id ? [x] : to ? [to] : [])),
    );
  const fire = (r: ScheduledReminder) => {
    const amount = live(r);
    if (amount > 0)
      send(
        r.method,
        r.contact,
        formatReminderMessage(r.messageFormat, {
          name: r.customerName,
          amount,
          currency: r.currency || currency,
        }),
      );
    change(r, sent(r));
  };
  const when = (r: ScheduledReminder) => {
    const at = dueAt(r);
    return at === null
      ? "Off"
      : `Next: ${localDateISO(new Date(at))} ${new Date(at).toTimeString().slice(0, 5)}`;
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Customers who owe" value={owing.length} />
        <Stat
          label="Owed together"
          value={`${currency} ${formatNumber(total, 2)}`}
          tone={total > 0 ? "warn" : "good"}
        />
        <Stat
          label="Overdue"
          value={`${currency} ${formatNumber(overdue, 2)}`}
          tone={overdue > 0 ? "bad" : "good"}
        />
        <Stat
          label="Reminders due"
          value={due.length}
          tone={due.length ? "warn" : "plain"}
        />
      </div>

      {due.length > 0 && (
        <section className="card space-y-2 border-amber-400" data-due>
          <h3 className="flex items-center gap-2 font-bold">
            <Bell size={18} /> Due now
          </h3>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {due.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.customerName}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {live(r) > 0
                      ? `${currency} ${formatNumber(live(r), 2)}, ${r.contact}`
                      : "Has paid everything"}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-primary !py-1.5"
                  onClick={() => fire(r)}
                >
                  {live(r) > 0 ? "Send" : "Skip"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <h3 className="mb-3 font-bold">Who owes you</h3>
        {owing.length === 0 ? (
          <Empty>
            Nobody owes you money in Credit Accounts or Fuel Statement Report.
          </Empty>
        ) : (
          <ul className="max-h-96 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-700">
            {owing.map((d) => (
              <li
                key={d.name}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2"
              >
                <span className="min-w-[9rem] flex-1">
                  <span className="font-medium">{d.name}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {d.phone || "No phone number"}
                    {d.overdue > 0 &&
                      `, ${currency} ${formatNumber(d.overdue, 2)} overdue`}
                  </span>
                </span>
                <span className="font-bold tabular-nums">
                  {currency} {formatNumber(d.owed, 2)}
                </span>
                <span className="flex gap-2">
                  <button
                    type="button"
                    className="btn btn-secondary !py-1.5 !text-sm"
                    onClick={() => remindNow(d.name)}
                  >
                    <MessageCircle size={14} /> WhatsApp
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline !py-1.5 !text-sm"
                    onClick={() => pick(d.name)}
                  >
                    Letter
                  </button>
                  {d.accountId && (
                    <button
                      type="button"
                      className="btn btn-outline !py-1.5 !text-sm"
                      onClick={() =>
                        navigateToTab("credit", {
                          customerName: d.name,
                          subTab: "portal",
                        })
                      }
                    >
                      Account page
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Plan reminders for ${d.name}`}
                    className="btn btn-outline !py-1.5 !text-sm"
                    onClick={() =>
                      setPlan({
                        ...NO_PLAN,
                        name: d.name,
                        contact: d.phone || d.email,
                        method: d.phone || !d.email ? "whatsapp" : "email",
                      })
                    }
                  >
                    <Clock size={14} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-4">
        <h3 className="font-bold">Reminder letter</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Customer name">
            <input
              className={inputClass}
              list="reminder-customers"
              value={letter.name}
              onChange={(e) => pick(e.target.value)}
            />
            <datalist id="reminder-customers">
              {customers.map((c) => (
                <option key={c.name} value={c.name} />
              ))}
            </datalist>
          </Field>
          <Field label={`Amount (${currency})`}>
            <input
              className={inputClass}
              inputMode="decimal"
              value={letter.amount}
              onChange={set("amount")}
            />
          </Field>
          <Field label="WhatsApp number">
            <input
              className={inputClass}
              inputMode="tel"
              value={letter.contact}
              onChange={set("contact")}
            />
          </Field>
          <Field label="Email">
            <input
              className={inputClass}
              type="email"
              value={letter.email}
              onChange={set("email")}
            />
          </Field>
          <Field label="Buy Goods till">
            <input
              className={inputClass}
              value={letter.till}
              onChange={set("till")}
            />
          </Field>
          <Field label="Bank">
            <input
              className={inputClass}
              value={letter.bank}
              onChange={set("bank")}
            />
          </Field>
          <Field label="Account name">
            <input
              className={inputClass}
              value={letter.acName}
              onChange={set("acName")}
            />
          </Field>
          <Field label="Account number">
            <input
              className={inputClass}
              value={letter.acNo}
              onChange={set("acNo")}
            />
          </Field>
          <Field label="Signed by">
            <input
              className={inputClass}
              value={letter.manager}
              onChange={set("manager")}
            />
          </Field>
        </div>
        {letter.name && (
          <div>
            <p className="mb-1 text-sm font-medium">What the customer gets</p>
            <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-3 font-sans text-sm dark:bg-gray-900/40">
              {text(letter)}
            </pre>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() =>
              check() && send("whatsapp", letter.contact, text(letter))
            }
          >
            <MessageCircle size={16} /> WhatsApp
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => check() && send("email", letter.email, text(letter))}
          >
            <Mail size={16} /> Email
          </button>
          <ExportDropdown
            title="Export Reminder"
            onExport={{
              pdf: guarded(() => exportDebtPDF(exportData())),
              excel: guarded(() => exportDebtExcel(exportData())),
              txt: guarded(() => exportDebtTXT(exportData())),
              whatsapp: () => {
                if (check()) send("whatsapp", letter.contact, text(letter));
              },
              email: () => {
                if (check()) send("email", letter.email, text(letter));
              },
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (!check()) return;
              const key = `${todayLocalISO()}_${letter.name.trim().replace(/\s+/g, "_")}`;
              dispatch({
                type: "SET_DEBT_HISTORY",
                payload: {
                  ...state.debtHistory,
                  [key]: { ...letter, amount: num(letter.amount) },
                },
              });
              toastSuccess(`Reminder for ${letter.name.trim()} saved.`);
            }}
          >
            <Save size={16} /> Save
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setDraft({})}
          >
            Clear
          </button>
        </div>
      </section>

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold">
            <Clock size={18} /> Planned reminders
          </h3>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setPlan(plan ? null : NO_PLAN)}
          >
            <Plus size={16} /> Plan a reminder
          </button>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          On the day, the reminder waits here under “Due now” with what the
          customer owes by then. You send it with one tap.
        </p>
        {plan && (
          <form
            className="space-y-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40"
            onSubmit={(e) => {
              e.preventDefault();
              savePlan();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Customer">
                <input
                  className={inputClass}
                  list="reminder-customers"
                  value={plan.name}
                  onChange={(e) => {
                    const c = owes(e.target.value);
                    setPlan({
                      ...plan,
                      name: e.target.value,
                      contact: c?.phone || c?.email || plan.contact,
                    });
                  }}
                />
              </Field>
              <Field label="Send by">
                <select
                  className={inputClass}
                  value={plan.method}
                  onChange={(e) =>
                    setPlan({
                      ...plan,
                      method: e.target.value as ReminderMethod,
                    })
                  }
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="email">Email</option>
                </select>
              </Field>
              <Field
                label={plan.method === "email" ? "Email address" : "Phone"}
              >
                <input
                  className={inputClass}
                  value={plan.contact}
                  onChange={(e) =>
                    setPlan({ ...plan, contact: e.target.value })
                  }
                />
              </Field>
              {!owes(plan.name) && (
                <Field label={`Amount (${currency})`}>
                  <input
                    className={inputClass}
                    inputMode="decimal"
                    value={plan.amount}
                    onChange={(e) =>
                      setPlan({ ...plan, amount: e.target.value })
                    }
                  />
                </Field>
              )}
              <Field label="How often">
                <select
                  className={inputClass}
                  value={plan.every}
                  onChange={(e) =>
                    setPlan({
                      ...plan,
                      every: e.target.value as typeof plan.every,
                    })
                  }
                >
                  <option value="month">Every month</option>
                  <option value="week">Every week</option>
                  <option value="day">Every day</option>
                  <option value="once">Once</option>
                </select>
              </Field>
              {plan.every === "month" && (
                <Field label="Day of the month">
                  <input
                    className={inputClass}
                    inputMode="numeric"
                    value={plan.day}
                    onChange={(e) => setPlan({ ...plan, day: e.target.value })}
                  />
                </Field>
              )}
              {plan.every === "week" && (
                <Field label="Day">
                  <select
                    className={inputClass}
                    value={plan.weekday}
                    onChange={(e) =>
                      setPlan({ ...plan, weekday: e.target.value })
                    }
                  >
                    {DAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {plan.every === "once" && (
                <Field label="Date">
                  <input
                    type="date"
                    className={inputClass}
                    min={todayLocalISO()}
                    value={plan.date}
                    onChange={(e) => setPlan({ ...plan, date: e.target.value })}
                  />
                </Field>
              )}
              <Field label="Time">
                <input
                  type="time"
                  className={inputClass}
                  value={plan.time}
                  onChange={(e) =>
                    setPlan({ ...plan, time: e.target.value || "09:00" })
                  }
                />
              </Field>
            </div>
            <Field
              label="Message"
              hint="{{name}}, {{amount}} and {{currency}} are filled in when it is sent."
            >
              <textarea
                rows={3}
                className={inputClass}
                value={plan.message}
                onChange={(e) => setPlan({ ...plan, message: e.target.value })}
              />
            </Field>
            <div className="flex gap-2">
              <button type="submit" className="btn btn-primary">
                Save plan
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
        {(plans || []).length > 0 && (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {(plans || []).map((r) => (
              <li key={r.id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{r.customerName}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {when(r)}, {currency} {formatNumber(live(r), 2)}
                  </span>
                </span>
                <button
                  type="button"
                  className="p-2"
                  aria-label={r.enabled ? "Pause" : "Turn on"}
                  onClick={() =>
                    change(r, {
                      ...r,
                      enabled: !r.enabled,
                      // Not every reminder missed while it was off.
                      lastFiredAt: r.enabled ? r.lastFiredAt : Date.now(),
                    })
                  }
                >
                  {r.enabled ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <button
                  type="button"
                  className="p-2 text-red-600"
                  aria-label="Delete planned reminder"
                  onClick={() => change(r, null)}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section className="card">
          <h3 className="mb-2 font-bold">Saved letters</h3>
          <ul className="max-h-72 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-700">
            {history.map(([key, h]: [string, any]) => (
              <li key={key} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{h.name}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {key.split("_")[0]}, {currency}{" "}
                    {formatNumber(num(h.amount), 2)}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() =>
                    setDraft({
                      name: h.name || "",
                      amount: String(num(h.amount) || ""),
                      till: h.till || "",
                      bank: h.bank || "",
                      acName: h.acName || "",
                      acNo: h.acNo || "",
                      contact: h.contact || "",
                      email: h.email || "",
                      manager: h.manager || "",
                    })
                  }
                >
                  <Download size={14} /> Open
                </button>
                <button
                  type="button"
                  className="p-2 text-red-600"
                  aria-label={`Delete the letter to ${h.name}`}
                  onClick={() => setDeleting(key)}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {deleting && (
        <Ask
          title="Delete this letter?"
          yes="Delete"
          onNo={() => setDeleting(null)}
          onYes={() => {
            const { [deleting]: _gone, ...rest } = state.debtHistory;
            dispatch({ type: "SET_DEBT_HISTORY", payload: rest });
            setDeleting(null);
          }}
        >
          The saved letter is deleted. What the customer owes does not change.
        </Ask>
      )}
    </div>
  );
}
