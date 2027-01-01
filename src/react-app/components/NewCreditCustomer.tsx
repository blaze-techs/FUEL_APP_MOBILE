/**
 * Asks for the details of a customer who got credit anywhere in the app: on a
 * fuel statement, an invoice or at the till. Makes the credit account and the
 * planned reminder from the answer.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Modal from "@/react-app/components/ui/Modal";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  useCreditBook,
  useCustomerDebts,
  type CreditAccount,
  type CustomerDebt,
} from "@/react-app/hooks/useCreditBook";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { likelyAccounts } from "@/react-app/lib/customer-names";
import {
  linkedNames,
  namesOf,
  sameCustomer,
} from "@/react-app/lib/customer-records";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import {
  ASKED_KEY,
  newOnes,
  placesOf,
  withoutDetails,
  type Asked,
} from "@/react-app/lib/new-credit";
import {
  planReminder,
  SCHEDULED_REMINDERS_KEY,
  type ReminderMethod,
  type ScheduledReminder,
} from "@/react-app/lib/scheduled-reminder-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const OPEN = "fuelpro:ask-credit-customer";
/** Ask about this customer now. */
export const askAboutCustomer = (name: string) =>
  window.dispatchEvent(new CustomEvent(OPEN, { detail: name }));

/** How long a new name stands still before it is a name and not typing. */
const SETTLED_MS = 8_000;
const isBusy = () => {
  const el = document.activeElement;
  return (
    document.visibilityState === "hidden" ||
    !!el?.matches("input:not([type=checkbox]), textarea, select") ||
    !!document.querySelector('[role="dialog"]')
  );
};

const WHEN = [
  ["7", "In 7 days"],
  ["14", "In 14 days"],
  ["30", "In 30 days"],
  ["week", "Every week"],
  ["month", "Every month"],
  ["date", "On a day I choose"],
  ["none", "Do not remind"],
] as const;
type When = (typeof WHEN)[number][0];

export default function NewCreditCustomer({
  canAsk,
}: {
  /** May this person change Credit Management? */
  canAsk: boolean;
}) {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { customers } = useCustomerDebts();
  const accounts = useCloudKV<CreditAccount[]>("credit_accounts", stationId);
  const plans = useCloudKV<ScheduledReminder[]>(
    SCHEDULED_REMINDERS_KEY,
    stationId,
    [],
  );
  const asked = useCloudKV<Asked | null>(ASKED_KEY, stationId, null);
  const ready =
    !!user?.id &&
    !!stationId &&
    canAsk &&
    !accounts.loading &&
    !plans.loading &&
    !asked.loading;
  const missing = useMemo(
    () => (ready ? withoutDetails(customers, plans.data || []) : []),
    [ready, customers, plans.data],
  );
  const known = asked.data;
  const fresh = useMemo(
    () => (known ? newOnes(missing, known) : []),
    [missing, known],
  );
  const [name, setName] = useState("");
  const later = useRef<string[]>([]);
  useEffect(() => {
    later.current = [];
    setName("");
  }, [stationId]);
  useEffect(() => {
    const on = (e: Event) => setName((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);

  // The first time, those who owe already are not asked about one by one.
  // They are in a list under Debt Payment Reminders.
  const { setData: setAsked } = asked;
  const began = useRef("");
  useEffect(() => {
    if (!ready || known || began.current === stationId) return;
    // The books of this station can still be on their way.
    const t = setTimeout(() => {
      began.current = stationId || "";
      setAsked((a) => a || { known: missing.map((c) => c.name) });
    }, 15_000);
    return () => clearTimeout(t);
  }, [ready, known, missing, stationId, setAsked]);

  const next = fresh.find(
    (c) => !later.current.some((n) => sameCustomer(n, c.name)),
  )?.name;
  useEffect(() => {
    if (!next || name) return;
    let t: ReturnType<typeof setTimeout>;
    const ask = () => {
      if (isBusy()) t = setTimeout(ask, 3_000);
      else setName(next);
    };
    t = setTimeout(ask, SETTLED_MS);
    return () => clearTimeout(t);
  }, [next, name]);

  const customer = name
    ? customers.find((c) => sameCustomer(c.name, name))
    : undefined;
  if (!customer || !ready) return null;
  const done = (forGood: boolean) => {
    if (forGood)
      setAsked((a) => ({
        known: [...new Set([...(a?.known || []), customer.name, name])],
      }));
    else later.current.push(customer.name);
    setName("");
  };
  return (
    <Question
      key={customer.name}
      customer={customer}
      plans={plans.data || []}
      setPlans={plans.setData}
      onDone={done}
    />
  );
}

function Question({
  customer: c,
  plans,
  setPlans,
  onDone,
}: {
  customer: CustomerDebt;
  plans: ScheduledReminder[];
  setPlans: (f: (l: ScheduledReminder[]) => ScheduledReminder[]) => void;
  onDone: (forGood: boolean) => void;
}) {
  const { state } = useFuel();
  const { currentStation } = useStations();
  const { accounts, setAccounts } = useCreditBook();
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const account = accounts.find((a) => a.id === c.accountId);
  const like = account ? [] : likelyAccounts(accounts, c.name);
  const planned = plans.some((p) => sameCustomer(p.customerName, c.name));
  const [f, setF] = useState({
    name: c.name,
    phone: c.phone,
    email: c.email,
    vehicleReg: account?.vehicleReg || "",
    creditLimit: account ? String(account.creditLimit) : "0",
    paymentTerms: String(account?.paymentTerms || 30),
    when: (planned ? "none" : "30") as When,
    date: "",
    day: String(new Date().getDate()),
    weekday: String(new Date().getDay()),
    time: "09:00",
    method: (c.phone || !c.email ? "whatsapp" : "email") as ReminderMethod,
  });
  const field = (
    k:
      | "name"
      | "phone"
      | "email"
      | "vehicleReg"
      | "creditLimit"
      | "paymentTerms"
      | "day",
  ) => ({
    className: inputClass,
    value: f[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setF((x) => ({ ...x, [k]: e.target.value })),
  });
  const owed = Math.max(0, c.owed) || c.invoices;

  const link = (a: CreditAccount) => {
    setAccounts((l) =>
      (l || []).map((x) =>
        x.id === a.id
          ? { ...x, otherNames: linkedNames(x, x.customerName, c.name) }
          : x,
      ),
    );
    toastSuccess(`${c.name} now belongs to the account of ${a.customerName}.`);
    onDone(true);
  };

  const save = () => {
    const name = f.name.trim();
    if (!name) return toastError("Enter the customer's name.");
    const contact = (f.method === "email" ? f.email : f.phone).trim();
    if (f.when !== "none" && !contact)
      return toastError(
        f.method === "email"
          ? "Enter the email address the reminder goes to."
          : "Enter the phone number the reminder goes to.",
      );
    if (f.when === "date" && !f.date) return toastError("Choose the day.");
    const twin = accounts.find(
      (a) =>
        a.id !== account?.id && namesOf(a).some((x) => sameCustomer(x, name)),
    );
    if (twin)
      return toastError(
        `${twin.customerName} already has an account. Link this name to it instead.`,
      );
    const n = (v: string) => Math.max(0, Number(v.replace(/[, ]/g, "")) || 0);
    const details = {
      customerName: name,
      phone: f.phone.trim(),
      email: f.email.trim(),
      vehicleReg: f.vehicleReg.trim().toUpperCase(),
      creditLimit: n(f.creditLimit),
      paymentTerms: Math.round(n(f.paymentTerms)),
      // Renamed here: what was written under the first name still counts.
      otherNames: linkedNames(
        account || {},
        name,
        account?.customerName || "",
        c.name,
      ),
    };
    if (account)
      setAccounts((l) =>
        (l || []).map((a) => (a.id === account.id ? { ...a, ...details } : a)),
      );
    else
      setAccounts((l) => [
        {
          ...details,
          id: `ca_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          // What is owed stays where it was written down and counts there.
          balanceUsed: 0,
          status: "active" as const,
          totalPayments: 0,
          totalPurchases: 0,
          lastPayment: "",
          notes: "",
          createdDate: todayLocalISO(),
        },
        ...(l || []),
      ]);
    if (f.when !== "none") {
      const days = Number(f.when);
      const d = new Date();
      const date =
        days > 0
          ? localDateISO(
              new Date(d.getFullYear(), d.getMonth(), d.getDate() + days),
            )
          : f.date;
      setPlans((l) => [
        planReminder({
          name,
          contact,
          method: f.method,
          currency,
          amount: owed,
          every: f.when === "week" || f.when === "month" ? f.when : "once",
          time: f.time || "09:00",
          dayOfMonth: Number(f.day),
          weekday: Number(f.weekday),
          date,
        }),
        ...(l || []).filter((p) => !sameCustomer(p.customerName, name)),
      ]);
    }
    toastSuccess(
      f.when === "none"
        ? `${name} is saved in Credit Management.`
        : `${name} is saved, and the reminder is planned.`,
    );
    onDone(true);
  };

  return (
    <Modal
      label="Credit customer"
      onClose={() => onDone(false)}
      closeOnBackdrop={false}
      className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 text-gray-900 shadow-2xl dark:border-gray-700 dark:bg-gray-800 dark:text-white sm:p-5"
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div>
          <h3 className="text-lg font-bold">
            {account ? "Plan a reminder" : "New credit customer"}: {c.name}
          </h3>
          <p className="text-sm text-gray-700 dark:text-gray-200">
            Owes {currency} {formatNumber(owed, 2)}
            {placesOf(c) ? ` on ${placesOf(c)}` : ""}. Who is it, and when
            should you be reminded to ask for the money?
          </p>
        </div>
        {like.map(({ account: a }) => (
          <div
            key={a.id}
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950"
          >
            <span className="min-w-0 flex-1">
              Is this the same as <b>{a.customerName}</b>, who has an account
              already?
            </span>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => link(a)}
            >
              Yes, the same
            </button>
          </div>
        ))}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Customer name">
            <input {...field("name")} data-names="off" />
          </Field>
          <Field label="Phone">
            <input {...field("phone")} inputMode="tel" />
          </Field>
          <Field label="Email">
            <input {...field("email")} type="email" />
          </Field>
          <Field label="Vehicle">
            <input {...field("vehicleReg")} />
          </Field>
          <Field label="Days to pay">
            <input {...field("paymentTerms")} inputMode="numeric" />
          </Field>
          <Field label={`Credit limit (${currency})`} hint="0 means no limit">
            <input {...field("creditLimit")} inputMode="decimal" />
          </Field>
        </div>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">Reminder</legend>
          <Field label="When">
            <select
              className={inputClass}
              value={f.when}
              onChange={(e) => setF({ ...f, when: e.target.value as When })}
            >
              {WHEN.map(([id, label]) => (
                <option key={id} value={id}>
                  {id === "none" && planned ? "Keep the one planned" : label}
                </option>
              ))}
            </select>
          </Field>
          {f.when === "date" && (
            <Field label="Day">
              <input
                type="date"
                className={inputClass}
                min={todayLocalISO()}
                value={f.date}
                onChange={(e) => setF({ ...f, date: e.target.value })}
              />
            </Field>
          )}
          {f.when === "month" && (
            <Field label="Day of the month">
              <input {...field("day")} inputMode="numeric" />
            </Field>
          )}
          {f.when === "week" && (
            <Field label="Day">
              <select
                className={inputClass}
                value={f.weekday}
                onChange={(e) => setF({ ...f, weekday: e.target.value })}
              >
                {[
                  "Sunday",
                  "Monday",
                  "Tuesday",
                  "Wednesday",
                  "Thursday",
                  "Friday",
                  "Saturday",
                ].map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {f.when !== "none" && (
            <>
              <Field label="Time">
                <input
                  type="time"
                  className={inputClass}
                  value={f.time}
                  onChange={(e) => setF({ ...f, time: e.target.value })}
                />
              </Field>
              <Field label="Send by">
                <select
                  className={inputClass}
                  value={f.method}
                  onChange={(e) =>
                    setF({ ...f, method: e.target.value as ReminderMethod })
                  }
                >
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="email">Email</option>
                </select>
              </Field>
            </>
          )}
        </fieldset>
        <p className="text-sm text-gray-700 dark:text-gray-200">
          On that day the reminder waits under the bell and in Debt Payment
          Reminders, and you send it with one tap.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary">
            Save
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => onDone(false)}
          >
            Later
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => onDone(true)}
          >
            Do not ask about this customer
          </button>
        </div>
      </form>
    </Modal>
  );
}
