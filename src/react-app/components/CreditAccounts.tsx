/* Credit accounts: who may buy on account, what they owe, and every purchase
 * and payment behind it. */
import {
  BellRing,
  FileText,
  History,
  Link2,
  Pencil,
  Plus,
  Search,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  useCreditBook,
  type CreditAccount,
  type CreditEntry,
} from "@/react-app/hooks/useCreditBook";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import {
  resolveContractPrice,
  type ContractPriceRule,
} from "@/react-app/lib/contract-pricing";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  navigateToTab,
  type CreditPrefill,
  type InvoicePrefill,
  type StkPushPrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { recordDay } from "@/react-app/lib/record-fields";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const BLANK = {
  customerName: "",
  phone: "",
  email: "",
  vehicleReg: "",
  creditLimit: "10000",
  paymentTerms: "30",
  opening: "",
  notes: "",
};
const METHODS = ["Cash", "M-PESA", "Bank", "Card", "Cheque"];
const FILTERS = {
  all: "All accounts",
  owing: "Owing",
  overdue: "Overdue",
  over: "Over the limit",
  closed: "Suspended",
} as const;
const n = (v: string) => Number(v) || 0;
/** Two writings of one number: 0712…, +254712… */
const samePhone = (a = "", b = "") => {
  const x = a.replace(/\D/g, "").slice(-9);
  return x.length === 9 && x === b.replace(/\D/g, "").slice(-9);
};

function EntryForm({
  account,
  type,
  preset,
  onDone,
}: {
  account: CreditAccount;
  type: "purchase" | "payment";
  preset?: string;
  onDone: () => void;
}) {
  const { currentStation } = useStations();
  const { record } = useCreditBook();
  const fuels = useStationFuelTypes(currentStation?.id);
  const { data: rules } = useCloudKV<ContractPriceRule[]>(
    "customer_price_lists",
    currentStation?.id,
    [],
  );
  const currency = getCurrencySymbol();
  const [amount, setAmount] = useState(preset || "");
  const [date, setDate] = useState(todayLocalISO());
  const [note, setNote] = useState("");
  const [fuel, setFuel] = useState("");
  const [litres, setLitres] = useState("");
  const [method, setMethod] = useState("Cash");

  const price = fuel
    ? resolveContractPrice(
        account.customerName,
        fuels.labelOf(fuel) || fuel,
        fuels.getPriceFor(fuel),
        rules,
      )
    : undefined;
  // The price the customer agreed to fills the amount, which stays editable.
  const fill = (f: string, l: string) => {
    const p = resolveContractPrice(
      account.customerName,
      fuels.labelOf(f) || f,
      fuels.getPriceFor(f),
      rules,
    );
    if (f && p && n(l) > 0) setAmount((n(l) * p).toFixed(2));
  };

  const after =
    account.balanceUsed + (type === "purchase" ? n(amount) : -n(amount));
  const over =
    type === "purchase" &&
    account.creditLimit > 0 &&
    after > account.creditLimit;

  const save = () => {
    if (!(n(amount) > 0)) return toastError("Enter the amount.");
    const label = fuel ? fuels.labelOf(fuel) || fuel : "";
    record(account.id, {
      type,
      amount: n(amount),
      // Today keeps the time, so entries of one day stay in order.
      date: date === todayLocalISO() ? undefined : date,
      description:
        note.trim() ||
        (type === "payment"
          ? `Payment received (${method})`
          : label
            ? `${litres ? `${litres} L ` : ""}${label}`
            : "Purchase"),
      ...(type === "payment"
        ? { method }
        : { fuel: label || undefined, litres: n(litres) || undefined }),
    });
    toastSuccess(type === "payment" ? "Payment saved." : "Purchase saved.");
    onDone();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      className="mt-3 space-y-3 rounded-lg bg-gray-50 p-3 dark:bg-gray-900/40"
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {type === "purchase" ? (
          <>
            <Field label="Fuel">
              <select
                className={inputClass}
                value={fuel}
                onChange={(e) => {
                  setFuel(e.target.value);
                  fill(e.target.value, litres);
                }}
              >
                <option value="">Other goods</option>
                {fuels.activeFuelTypes.map((f) => (
                  <option key={f.name} value={f.name}>
                    {fuels.labelOf(f.name) || f.name}
                  </option>
                ))}
              </select>
            </Field>
            {fuel && (
              <Field
                label="Litres"
                hint={
                  price ? `${currency} ${formatNumber(price, 2)} a litre` : ""
                }
              >
                <input
                  className={inputClass}
                  inputMode="decimal"
                  value={litres}
                  onChange={(e) => {
                    setLitres(e.target.value);
                    fill(fuel, e.target.value);
                  }}
                />
              </Field>
            )}
          </>
        ) : (
          <Field label="Paid by">
            <select
              className={inputClass}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
        )}
        <Field label={`Amount (${currency})`}>
          <input
            className={inputClass}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Date">
          <input
            type="date"
            className={inputClass}
            value={date}
            max={todayLocalISO()}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Note">
          <input
            className={inputClass}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      {n(amount) > 0 && (
        <p
          role="status"
          className={`text-sm ${over ? "text-red-700 dark:text-red-400" : "text-gray-700 dark:text-gray-200"}`}
        >
          {after < 0
            ? `After this ${account.customerName} has paid ${currency} ${formatNumber(-after, 2)} ahead.`
            : `After this ${account.customerName} owes ${currency} ${formatNumber(after, 2)}.`}
          {over &&
            ` That is over the limit of ${currency} ${formatNumber(account.creditLimit, 2)}.`}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary">
          {type === "payment"
            ? "Save payment"
            : over
              ? "Save anyway"
              : "Save purchase"}
        </button>
        <button type="button" className="btn btn-outline" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function CreditAccounts({
  prefill,
  onPrefillUsed,
  onPortal,
  onReminders,
  onStatement,
}: {
  prefill: CreditPrefill | null;
  onPrefillUsed: () => void;
  onPortal: (id: string) => void;
  onReminders: () => void;
  onStatement: (id: string) => void;
}) {
  const { accounts, entries, aging, setAccounts, setEntries, record, remove } =
    useCreditBook();
  const currency = getCurrencySymbol();
  const money = (v: number) => `${currency} ${formatNumber(v, 2)}`;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<{
    id: string;
    what: "payment" | "purchase" | "history";
    amount?: string;
  } | null>(null);
  const [deleting, setDeleting] = useState<CreditAccount | null>(null);
  const [undoing, setUndoing] = useState<CreditEntry | null>(null);

  // A payment sent here from Live Transactions goes to the payer's account.
  useEffect(() => {
    if (!prefill) return;
    const match = accounts.find(
      (a) =>
        samePhone(a.phone, prefill.phone) ||
        samePhone(a.phone, prefill.customerName) ||
        sameCustomer(a.customerName, prefill.customerName),
    );
    if (match) {
      setSearch(match.customerName);
      setOpen({
        id: match.id,
        what: prefill.amount ? "payment" : "history",
        amount: prefill.amount ? String(prefill.amount) : undefined,
      });
    } else
      setForm({
        ...BLANK,
        customerName: prefill.customerName || "",
        phone: prefill.phone || "",
      });
    onPrefillUsed();
  }, [prefill, accounts, onPrefillUsed]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts
      .filter((a) => {
        const g = aging.get(a.id);
        if (filter === "owing" && !(a.balanceUsed > 0)) return false;
        if (filter === "overdue" && !(g && g.overdue > 0)) return false;
        if (
          filter === "over" &&
          !(a.creditLimit > 0 && a.balanceUsed > a.creditLimit)
        )
          return false;
        if (filter === "closed" && a.status === "active") return false;
        return (
          !q ||
          a.customerName.toLowerCase().includes(q) ||
          a.phone.includes(q) ||
          a.vehicleReg.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.balanceUsed - a.balanceUsed);
  }, [accounts, aging, filter, search]);

  const owed = accounts.reduce((s, a) => s + Math.max(0, a.balanceUsed), 0);
  const ahead = accounts.reduce((s, a) => s - Math.min(0, a.balanceUsed), 0);
  const late = [...aging.values()].filter((g) => g.overdue > 0);

  const save = () => {
    if (!form) return;
    const name = form.customerName.trim();
    if (!name) return toastError("Enter the customer's name.");
    const twin = accounts.find(
      (a) => a.id !== editing && sameCustomer(a.customerName, name),
    );
    if (twin) return toastError(`${twin.customerName} already has an account.`);
    const details = {
      customerName: name,
      phone: form.phone.trim(),
      email: form.email.trim(),
      vehicleReg: form.vehicleReg.trim().toUpperCase(),
      creditLimit: Math.max(0, n(form.creditLimit)),
      paymentTerms: Math.max(0, Math.round(n(form.paymentTerms))),
      notes: form.notes.trim(),
    };
    if (editing)
      setAccounts((list) =>
        (list || []).map((a) => (a.id === editing ? { ...a, ...details } : a)),
      );
    else {
      const id = `ca_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setAccounts((list) => [
        {
          ...details,
          id,
          balanceUsed: 0,
          status: "active",
          totalPayments: 0,
          totalPurchases: 0,
          lastPayment: "",
          createdDate: todayLocalISO(),
        },
        ...(list || []),
      ]);
      if (n(form.opening) > 0)
        record(id, {
          type: "purchase",
          amount: n(form.opening),
          description: "Opening balance",
        });
    }
    toastSuccess(editing ? "Account changed." : `Account made for ${name}.`);
    setForm(null);
    setEditing(null);
  };

  const field = (key: keyof typeof BLANK) => ({
    className: inputClass,
    value: form?.[key] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => (f ? { ...f, [key]: e.target.value } : f)),
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Accounts" value={accounts.length} />
        <Stat
          label="Owed to you"
          value={money(owed)}
          tone={owed > 0 ? "warn" : "plain"}
          note={ahead > 0 ? `${money(ahead)} paid ahead` : undefined}
        />
        <Stat
          label="Overdue"
          value={money(late.reduce((s, g) => s + g.overdue, 0))}
          tone={late.length ? "bad" : "good"}
          note={`${late.length} account${late.length === 1 ? "" : "s"}`}
        />
        <Stat
          label="Limits together"
          value={money(accounts.reduce((s, a) => s + a.creditLimit, 0))}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <input
            aria-label="Search accounts"
            placeholder="Name, phone or vehicle"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} pl-9`}
          />
        </div>
        <select
          aria-label="Show"
          className={`${inputClass} !w-auto`}
          value={filter}
          onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}
        >
          {Object.entries(FILTERS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`credit-accounts-${todayLocalISO()}.csv`, [
              [
                "Customer",
                "Phone",
                "Vehicle",
                "Owes",
                "Overdue",
                "Limit",
                "Terms (days)",
                "Last payment",
                "Status",
              ],
              ...shown.map((a) => [
                a.customerName,
                a.phone,
                a.vehicleReg,
                a.balanceUsed,
                aging.get(a.id)?.overdue || 0,
                a.creditLimit,
                a.paymentTerms,
                a.lastPayment,
                a.status,
              ]),
            ])
          }
        >
          CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditing(null);
            setForm(BLANK);
          }}
        >
          <Plus size={16} /> New Account
        </button>
      </div>

      {form && (
        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h3 className="font-semibold">
            {editing ? "Change account" : "New credit account"}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Customer name *">
              <input {...field("customerName")} data-names="off" />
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
            <Field label={`Credit limit (${currency})`} hint="0 means no limit">
              <input {...field("creditLimit")} inputMode="decimal" />
            </Field>
            <Field label="Days to pay">
              <input {...field("paymentTerms")} inputMode="numeric" />
            </Field>
            {!editing && (
              <Field label="Already owes" hint="From before this account">
                <input {...field("opening")} inputMode="decimal" />
              </Field>
            )}
            <Field label="Notes">
              <input {...field("notes")} />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              {editing ? "Save changes" : "Create account"}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => {
                setForm(null);
                setEditing(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {accounts.length === 0 && !form && (
        <Empty>
          No credit accounts yet. Make one for each customer who pays later.
        </Empty>
      )}
      {accounts.length > 0 && shown.length === 0 && (
        <Empty>No account matches.</Empty>
      )}

      <ul className="space-y-3">
        {shown.map((a) => {
          const g = aging.get(a.id)!;
          const used = a.creditLimit
            ? (Math.max(0, a.balanceUsed) / a.creditLimit) * 100
            : 0;
          const mine = entries.filter((t) => t.accountId === a.id);
          const is = (what: string) => open?.id === a.id && open.what === what;
          const toggle = (what: "payment" | "purchase" | "history") =>
            setOpen(is(what) ? null : { id: a.id, what });
          return (
            <li key={a.id} className="card" data-account={a.customerName}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                    {a.customerName}
                    {a.status !== "active" && (
                      <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-800 dark:bg-gray-600 dark:text-white">
                        {a.status}
                      </span>
                    )}
                    {g.overdue > 0 && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800">
                        {money(g.overdue)} overdue, {g.oldestDays} days
                      </span>
                    )}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {[a.phone, a.vehicleReg, `${a.paymentTerms} days to pay`]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  {a.notes && (
                    <p className="text-sm italic text-gray-600 dark:text-gray-300">
                      {a.notes}
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p
                    className={`text-lg font-bold tabular-nums ${a.balanceUsed > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}
                  >
                    {money(Math.abs(a.balanceUsed))}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-300">
                    {a.balanceUsed < 0 ? "paid ahead" : "owes"}
                  </p>
                </div>
              </div>
              {a.creditLimit > 0 && (
                <div className="mt-2">
                  <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      className={`h-full ${used > 90 ? "bg-red-500" : used > 70 ? "bg-amber-500" : "bg-emerald-500"}`}
                      style={{ width: `${Math.min(100, used)}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                    {money(Math.max(0, a.creditLimit - a.balanceUsed))} left of{" "}
                    {money(a.creditLimit)}
                  </p>
                </div>
              )}
              {Math.abs(g.unlisted) >= 0.01 && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
                  <span>
                    The purchases and payments listed come to {money(g.ledger)},
                    so {money(Math.abs(g.unlisted))} is not explained.
                  </span>
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => {
                      // Only the list changes; the balance stays as it is.
                      setEntries((txns) => [
                        {
                          id: `ctx_open_${a.id}_${Date.now()}`,
                          accountId: a.id,
                          type: g.unlisted > 0 ? "purchase" : "payment",
                          amount: Math.abs(g.unlisted),
                          description: "Balance brought forward",
                          date: a.createdDate || todayLocalISO(),
                          recordedBy: "System",
                        },
                        ...(txns || []),
                      ]);
                      toastSuccess("Added to the list as brought forward.");
                    }}
                  >
                    List it as brought forward
                  </button>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary !py-1.5 !text-sm"
                  onClick={() => toggle("payment")}
                >
                  Record payment
                </button>
                {a.status === "active" && (
                  <button
                    type="button"
                    className="btn btn-outline !py-1.5 !text-sm"
                    onClick={() => toggle("purchase")}
                  >
                    <Plus size={14} /> Purchase
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() => toggle("history")}
                >
                  <History size={14} /> History ({mine.length})
                </button>
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() => onStatement(a.id)}
                >
                  <FileText size={14} /> Statement
                </button>
                {a.balanceUsed > 0 && (
                  <>
                    <button
                      type="button"
                      className="btn btn-outline !py-1.5 !text-sm"
                      onClick={() =>
                        navigateToTab("livetransaction", {
                          phone: a.phone,
                          amount: a.balanceUsed,
                          account_reference: a.customerName,
                          transaction_desc: `Credit payment, ${a.customerName}`,
                          openStkPush: true,
                        } satisfies StkPushPrefill)
                      }
                    >
                      <Smartphone size={14} /> Collect by M-PESA
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline !py-1.5 !text-sm"
                      onClick={onReminders}
                    >
                      <BellRing size={14} /> Remind
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline !py-1.5 !text-sm"
                      onClick={() =>
                        navigateToTab("invoice", {
                          customerName: a.customerName,
                          amount: a.balanceUsed,
                          description: "Outstanding credit balance",
                        } satisfies InvoicePrefill)
                      }
                    >
                      Invoice
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() => onPortal(a.id)}
                >
                  <Link2 size={14} /> Account page
                </button>
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() => {
                    setEditing(a.id);
                    setForm({
                      customerName: a.customerName,
                      phone: a.phone,
                      email: a.email || "",
                      vehicleReg: a.vehicleReg,
                      creditLimit: String(a.creditLimit),
                      paymentTerms: String(a.paymentTerms),
                      opening: "",
                      notes: a.notes,
                    });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  <Pencil size={14} /> Edit
                </button>
                <select
                  aria-label={`Status of ${a.customerName}`}
                  className={`${inputClass} !w-auto !py-1.5`}
                  value={a.status}
                  onChange={(e) =>
                    setAccounts((list) =>
                      (list || []).map((x) =>
                        x.id === a.id
                          ? {
                              ...x,
                              status: e.target.value as CreditAccount["status"],
                            }
                          : x,
                      ),
                    )
                  }
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                  <option value="blacklisted">Blacklisted</option>
                </select>
                <button
                  type="button"
                  aria-label={`Delete ${a.customerName}`}
                  className="btn btn-outline !py-1.5 !text-sm text-red-700 dark:text-red-400"
                  onClick={() => setDeleting(a)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {(is("payment") || is("purchase")) && (
                <EntryForm
                  key={`${open!.what}-${open!.amount}`}
                  account={a}
                  type={open!.what as "payment" | "purchase"}
                  preset={open!.amount}
                  onDone={() => setOpen(null)}
                />
              )}
              {is("history") &&
                (mine.length === 0 ? (
                  <p className="mt-3 text-sm">Nothing recorded yet.</p>
                ) : (
                  <ul className="mt-3 max-h-72 divide-y divide-gray-200 overflow-y-auto text-sm dark:divide-gray-700">
                    {[...mine]
                      .sort((x, y) =>
                        String(y.date).localeCompare(String(x.date)),
                      )
                      .map((t) => (
                        <li key={t.id} className="flex items-center gap-3 py-2">
                          <span className="w-24 shrink-0">
                            {recordDay(t.date || t.createdAt)}
                          </span>
                          <span className="min-w-0 flex-1">
                            {t.description ||
                              (t.type === "payment" ? "Payment" : "Purchase")}
                            {t.recordedBy && (
                              <span className="block text-xs text-gray-600 dark:text-gray-300">
                                by {t.recordedBy}
                              </span>
                            )}
                          </span>
                          <span
                            className={`tabular-nums ${t.type === "payment" ? "text-emerald-700 dark:text-emerald-400" : ""}`}
                          >
                            {t.type === "payment" ? "−" : ""}
                            {money(t.amount)}
                          </span>
                          <button
                            type="button"
                            aria-label="Delete entry"
                            className="p-1 text-red-600"
                            onClick={() => setUndoing(t)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </li>
                      ))}
                  </ul>
                ))}
            </li>
          );
        })}
      </ul>

      {deleting && (
        <Ask
          title={`Delete ${deleting.customerName}?`}
          yes="Delete account"
          onNo={() => setDeleting(null)}
          onYes={() => {
            setAccounts((list) =>
              (list || []).filter((a) => a.id !== deleting.id),
            );
            setEntries((txns) =>
              (txns || []).filter((t) => t.accountId !== deleting.id),
            );
            toastSuccess("Account deleted.");
            setDeleting(null);
          }}
        >
          The account and all its purchases and payments are deleted for good.
          {deleting.balanceUsed > 0 &&
            ` ${deleting.customerName} still owes ${money(deleting.balanceUsed)}.`}
        </Ask>
      )}
      {undoing && (
        <Ask
          title="Delete this entry?"
          yes="Delete entry"
          onNo={() => setUndoing(null)}
          onYes={() => {
            remove(undoing);
            toastSuccess("Entry deleted and the balance corrected.");
            setUndoing(null);
          }}
        >
          {undoing.description}, {money(undoing.amount)}. The balance changes
          with it.
        </Ask>
      )}
    </div>
  );
}
