/* Expenses: what was typed here, together with the expenses of the shifts, fuel
 * deliveries and maintenance jobs. Kept in `expenses_data`; the others are read
 * from their own tabs by lib/spending. */
import {
  Check,
  Download,
  ExternalLink,
  FileText,
  Pencil,
  Plus,
  Receipt,
  Repeat,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import TakenOut from "@/react-app/components/expenses/TakenOut";
import ToCheck from "@/react-app/components/expenses/ToCheck";
import PeriodPicker from "@/react-app/components/PeriodPicker";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useReportPeriod } from "@/react-app/hooks/useReportPeriod";
import {
  useSubTabDeepLink,
  type SubTabPayload,
} from "@/react-app/hooks/useSubTabDeepLink";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { emit } from "@/react-app/lib/automation-engine";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  switchToTab,
  type ExpensePrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { openPrivateFile } from "@/react-app/lib/private-files";
import { findCopy, unclear } from "@/react-app/lib/expense-check";
import {
  allSpending,
  CATEGORIES,
  categoryLabel,
  doubtful,
  fullExpense,
  SOURCE_LABELS,
  type Expense,
  type SpendSource,
  type Spending,
} from "@/react-app/lib/spending";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";
import { getSupabaseClient } from "@/supabase/client";

const METHODS = ["Cash", "M-PESA", "Bank Transfer", "Card", "Cheque"];
const TONES: Record<Expense["status"], string> = {
  pending: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-900",
  rejected: "bg-red-100 text-red-900",
};
const blank = () => ({
  date: todayLocalISO(),
  category: "other",
  description: "",
  amount: "",
  paymentMethod: "Cash",
  reference: "",
  vendor: "",
  receiptUrl: "",
  monthly: false,
});

export default function ExpenseTracker() {
  const { user } = useAuth();
  const { state } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol(currentStation?.currency);
  const money = (n: number) => `${currency} ${formatNumber(n, 2)}`;
  const { data, setData } = useCloudKV<Expense[]>(
    "expenses_data",
    stationId,
    [],
  );
  const { data: jobs } = useCloudKV<any[]>(
    "maintenance_records",
    stationId,
    [],
  );
  const { data: budget, setData: setBudget } = useCloudKV<number>(
    "expense_budget",
    stationId,
    0,
  );
  const [view, setView] = useState<"list" | "analytics">("list");
  const period = useReportPeriod();
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [source, setSource] = useState<SpendSource | "all">("all");
  const [status, setStatus] = useState("all");
  const [limit, setLimit] = useState(30);
  const [twin, setTwin] = useState<Spending | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [uploading, setUploading] = useState(false);
  const [newBudget, setNewBudget] = useState("");
  const receipt = useRef<HTMLInputElement>(null);
  const by = user?.name || user?.email?.split("@")[0] || "";

  // Payroll, Maintenance and others send a cost here to be recorded.
  const take = useCallback((payload: SubTabPayload) => {
    // A bar of the dashboard: the entries behind it.
    if (typeof payload.show === "string") {
      setView("list");
      setCategory(payload.show);
      setSource("all");
      setStatus("all");
      setSearch("");
      return;
    }
    const p = payload as ExpensePrefill;
    if (!p.amount && !p.description) return;
    setView("list");
    setEditing(null);
    setForm({
      ...blank(),
      category: CATEGORIES.some((c) => c.id === p.category)
        ? p.category!
        : "other",
      description: p.description || "",
      amount: p.amount ? String(p.amount) : "",
      paymentMethod: p.paymentMethod || "Bank Transfer",
      reference: p.reference || "",
    });
  }, []);
  useSubTabDeepLink("expenses", setView, take);

  const all = useMemo(
    () =>
      allSpending({
        expenses: data,
        history: state.salesHistory,
        deliveries: state.offloadingRecords,
        maintenance: jobs,
      }),
    [data, state.salesHistory, state.offloadingRecords, jobs],
  );
  const doubts = useMemo(() => doubtful(all), [all]);
  const inPeriod = all.filter(
    (s) => s.date >= period.from && s.date <= period.to,
  );
  const q = search.trim().toLowerCase();
  const shown = inPeriod.filter(
    (s) =>
      (category === "all" || s.category === category) &&
      (source === "all" || s.source === source) &&
      (status === "all" || s.expense?.status === status) &&
      (!q ||
        `${s.description} ${s.expense?.reference || ""} ${s.expense?.vendor || ""}`
          .toLowerCase()
          .includes(q)),
  );
  const sum = (l: Spending[]) => l.reduce((t, s) => t + s.amount, 0);
  const counted = inPeriod.filter((s) => s.counted);
  const fuel = inPeriod.filter((s) => s.source === "delivery");
  const pending = inPeriod.filter((s) => s.expense?.status === "pending");
  const loose = inPeriod.filter((s) => s.source === "maintenance");

  const thisMonth = todayLocalISO().slice(0, 7);
  const monthSpent = sum(
    all.filter((s) => s.counted && s.date.startsWith(thisMonth)),
  );
  const limitThisMonth = Number(budget) || 0;
  /** Monthly costs of last month that are not written down this month. */
  const due = useMemo(() => {
    const typed = all.flatMap((s) => (s.expense ? [s.expense] : []));
    const names = new Set(
      typed
        .filter((e) => e.date.startsWith(thisMonth))
        .map((e) => e.description.toLowerCase()),
    );
    const seen = new Set<string>();
    return typed.filter((e) => {
      const name = e.description.toLowerCase();
      if (!e.monthly || names.has(name) || seen.has(name)) return false;
      seen.add(name);
      return true;
    });
  }, [all, thisMonth]);

  const change = (id: string, d: Partial<Expense>) =>
    setData((list) =>
      (list || []).map((e) => (e.id === id ? { ...e, ...d } : e)),
    );
  const add = (d: Partial<Expense>) => {
    const e: Expense = {
      ...fullExpense({ ...d, id: "x" }),
      id: `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      stationId: stationId || "default",
      createdAt: new Date().toISOString(),
    };
    // A second tap, or another device, has written the same cost down.
    const has = (list: Expense[] | null) =>
      !!e.reference &&
      (list || []).some(
        (x) =>
          x.reference === e.reference &&
          x.date === e.date &&
          Math.abs(x.amount - e.amount) < 0.01,
      );
    if (has(data)) return;
    setData((list) => (has(list) ? list : [e, ...(list || [])]));
    emit({
      type: "expense:created",
      stationId: e.stationId,
      amount: e.amount,
      category: e.category,
    });
  };

  const save = (again = false) => {
    if (!form) return;
    const amount = Number(form.amount);
    const why = unclear(form.description);
    if (why) return toastError(`${why} Write it in words, like "Lunch".`);
    if (!(amount > 0)) return toastError("Enter the amount.");
    if (!form.date) return toastError("Enter the date.");
    if (form.date > todayLocalISO())
      return toastError("The date is after today.");
    const d = {
      ...form,
      amount,
      description: form.description.trim(),
      reference: form.reference.trim(),
      vendor: form.vendor.trim(),
      receiptUrl: form.receiptUrl || undefined,
    };
    const was = editing ? all.find((s) => s.id === editing) : null;
    const moved =
      !was ||
      was.amount !== amount ||
      was.date !== d.date ||
      was.words !== d.description;
    const copy =
      moved &&
      findCopy(
        d,
        all
          .filter((s) => s.expense?.status !== "rejected")
          .map((s) => ({
            ...s,
            description: s.words || s.description,
            reference: s.expense?.reference,
          })),
        editing,
      );
    if (copy && !again) return setTwin(copy);
    setTwin(null);
    if (editing) change(editing, { ...d, ...(copy && { checked: true }) });
    else
      add({
        ...d,
        status: "pending",
        approvedBy: "",
        ...(copy && { checked: true }),
      });
    toastSuccess(editing ? "Expense changed." : "Expense saved.");
    setForm(null);
    setEditing(null);
  };

  const attach = async (file?: File) => {
    if (!file) return;
    if (file.size > 20_000_000)
      return toastError("The receipt is bigger than 20 MB.");
    setUploading(true);
    try {
      const client = getSupabaseClient();
      const { data: auth } = await client.auth.getUser();
      if (!auth.user) throw new Error("Log in again to add the receipt.");
      const name = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
      const path = `documents/${auth.user.id}/receipts/${Date.now()}_${name}`;
      const { error } = await client.storage
        .from("fuelpro-files")
        .upload(path, file, { cacheControl: "3600", upsert: false });
      if (error) throw new Error(error.message);
      const url = client.storage.from("fuelpro-files").getPublicUrl(path)
        .data.publicUrl;
      setForm((f) => (f ? { ...f, receiptUrl: url } : f));
    } catch (e) {
      toastError(`The receipt was not saved: ${(e as Error).message}`);
    } finally {
      setUploading(false);
    }
  };

  const byCategory = CATEGORIES.map((c) => ({
    ...c,
    total: sum(counted.filter((s) => s.category === c.id)),
    count: counted.filter((s) => s.category === c.id).length,
  }))
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total);
  const months = [...new Set(all.map((s) => s.date.slice(0, 7)))]
    .filter(Boolean)
    .sort()
    .slice(-12)
    .map((m) => ({
      m,
      total: sum(all.filter((s) => s.counted && s.date.startsWith(m))),
      fuel: sum(
        all.filter((s) => s.source === "delivery" && s.date.startsWith(m)),
      ),
    }));
  const most = Math.max(1, ...months.map((m) => Math.max(m.total, m.fuel)));

  return (
    <div className="space-y-5" data-ux-surface="expenses">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <Receipt size={24} className="text-amber-600 dark:text-amber-400" />
            Expenses
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Written here, on the shift pages, and in other tabs.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setEditing(null);
            setForm(form ? null : blank());
          }}
        >
          <Plus size={16} /> Add Expense
        </button>
      </div>
      <SubTabBar
        tabs={[
          { id: "list", label: "Records", icon: FileText },
          { id: "analytics", label: "Analytics", icon: Receipt },
        ]}
        active={view}
        onChange={(id) => setView(id as typeof view)}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Expenses"
          value={money(sum(counted))}
          note={`${counted.length} in this period`}
        />
        <Stat
          label="Fuel bought"
          value={money(sum(fuel))}
          note="Not in expenses: it is a cost when sold"
        />
        <Stat
          label="Waiting for approval"
          value={money(sum(pending))}
          tone={pending.length ? "warn" : "good"}
          note={`${pending.length} to check`}
        />
        <Stat
          label="This month"
          value={money(monthSpent)}
          tone={limitThisMonth && monthSpent > limitThisMonth ? "bad" : "plain"}
          note={
            limitThisMonth
              ? monthSpent > limitThisMonth
                ? `${money(monthSpent - limitThisMonth)} over the budget`
                : `${money(limitThisMonth - monthSpent)} left of the budget`
              : "No budget set"
          }
        />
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
            {editing ? "Change expense" : "New expense"}
          </h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="What for" className="sm:col-span-2">
              <input
                autoFocus
                className={inputClass}
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </Field>
            <Field label={`Amount (${currency})`}>
              <input
                inputMode="decimal"
                className={inputClass}
                value={form.amount}
                onChange={(e) =>
                  setForm({
                    ...form,
                    amount: e.target.value.replace(/,/g, ""),
                  })
                }
              />
            </Field>
            <Field label="Date">
              <input
                type="date"
                className={inputClass}
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </Field>
            <Field label="Category">
              <select
                className={inputClass}
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Paid to">
              <input
                className={inputClass}
                value={form.vendor}
                onChange={(e) => setForm({ ...form, vendor: e.target.value })}
              />
            </Field>
            <Field label="Paid by">
              <select
                className={inputClass}
                value={form.paymentMethod}
                onChange={(e) =>
                  setForm({ ...form, paymentMethod: e.target.value })
                }
              >
                {[...new Set([...METHODS, form.paymentMethod])].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Receipt no. or M-PESA code">
              <input
                className={inputClass}
                value={form.reference}
                onChange={(e) =>
                  setForm({ ...form, reference: e.target.value })
                }
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.monthly}
                onChange={(e) =>
                  setForm({ ...form, monthly: e.target.checked })
                }
              />
              Comes back every month
            </label>
            <input
              ref={receipt}
              type="file"
              accept="image/*,application/pdf"
              className="hidden"
              aria-label="Receipt"
              data-intake="expense"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                void attach(f);
              }}
            />
            <button
              type="button"
              className="btn btn-outline"
              disabled={uploading}
              onClick={() => receipt.current?.click()}
            >
              <Upload size={16} />
              {uploading
                ? "Saving receipt"
                : form.receiptUrl
                  ? "Change receipt"
                  : "Add receipt"}
            </button>
            {form.receiptUrl && (
              <button
                type="button"
                className="text-sm underline"
                onClick={() => setForm({ ...form, receiptUrl: "" })}
              >
                Take receipt off
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={uploading}
            >
              {editing ? "Save changes" : "Save expense"}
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

      {view === "list" && (
        <ToCheck
          doubts={doubts}
          money={money}
          onChange={change}
          onDelete={(ids) =>
            setData((list) => (list || []).filter((e) => !ids.includes(e.id)))
          }
        />
      )}

      {due.length > 0 && view === "list" && (
        <div className="card space-y-2">
          <h3 className="flex items-center gap-2 font-semibold">
            <Repeat size={16} /> Monthly costs not written down yet this month
          </h3>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {due.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">{e.description}</span>
                <span className="tabular-nums">{money(e.amount)}</span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => {
                    add({
                      ...e,
                      date: todayLocalISO(),
                      status: "pending",
                      approvedBy: "",
                      reference: "",
                      receiptUrl: undefined,
                    });
                    toastSuccess(`${e.description} added for this month.`);
                  }}
                >
                  Add
                </button>
                <button
                  type="button"
                  className="p-2"
                  aria-label={`${e.description} no longer comes back every month`}
                  onClick={() => change(e.id, { monthly: false })}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === "analytics" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="card space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">By category</h3>
              <PeriodPicker value={period.period} onChange={period.setPeriod} />
            </div>
            {byCategory.length === 0 ? (
              <Empty>No expenses in this period.</Empty>
            ) : (
              byCategory.map((c) => (
                <div key={c.id}>
                  <div className="mb-1 flex justify-between gap-2 text-sm">
                    <span>
                      {c.label} ({c.count})
                    </span>
                    <span className="tabular-nums">
                      {money(c.total)},{" "}
                      {((c.total / sum(counted)) * 100).toFixed(0)}%
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      className="h-full bg-amber-500"
                      style={{
                        width: `${(c.total / byCategory[0].total) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </section>
          <section className="card space-y-3">
            <h3 className="font-semibold">By month</h3>
            {months.length === 0 ? (
              <Empty>Nothing yet.</Empty>
            ) : (
              months.map((m) => (
                <div key={m.m} className="text-sm">
                  <div className="mb-1 flex justify-between gap-2">
                    <span>{m.m}</span>
                    <span className="tabular-nums">
                      {money(m.total)}
                      {m.fuel > 0 && `, fuel ${money(m.fuel)}`}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
                    <div
                      className="h-full bg-amber-500"
                      style={{ width: `${(m.total / most) * 100}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </section>
          <form
            className="card flex flex-wrap items-end gap-2 lg:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(newBudget);
              if (newBudget.trim() === "" || !(n >= 0))
                return toastError("Enter an amount, or 0 for no budget.");
              setBudget(n);
              setNewBudget("");
              toastSuccess(n ? "Budget saved." : "No budget any more.");
            }}
          >
            <Field
              label={`Budget for a month (${currency})`}
              className="min-w-[12rem] flex-1"
            >
              <input
                inputMode="decimal"
                className={inputClass}
                placeholder={limitThisMonth ? String(limitThisMonth) : "0"}
                value={newBudget}
                onChange={(e) => setNewBudget(e.target.value)}
              />
            </Field>
            <button type="submit" className="btn btn-primary">
              Save budget
            </button>
          </form>
        </div>
      ) : (
        <div className="card space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
              />
              <input
                aria-label="Search expenses"
                placeholder="What, who or reference"
                className={`${inputClass} pl-9`}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <PeriodPicker value={period.period} onChange={period.setPeriod} />
            <select
              aria-label="Category"
              className={`${inputClass} !w-auto`}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="all">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              aria-label="From"
              className={`${inputClass} !w-auto`}
              value={source}
              onChange={(e) => setSource(e.target.value as typeof source)}
            >
              <option value="all">All tabs</option>
              {Object.entries(SOURCE_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Status"
              className={`${inputClass} !w-auto`}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="all">Any status</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!shown.length}
              onClick={() =>
                downloadCsv(`expenses-${period.from}-to-${period.to}.csv`, [
                  [
                    "Date",
                    "What",
                    "Category",
                    "From",
                    "Paid to",
                    "Paid by",
                    "Reference",
                    "Status",
                    "Amount",
                  ],
                  ...shown.map((s) => [
                    s.date,
                    s.description,
                    categoryLabel(s.category),
                    SOURCE_LABELS[s.source],
                    s.expense?.vendor,
                    s.expense?.paymentMethod,
                    s.expense?.reference,
                    s.expense?.status,
                    s.amount,
                  ]),
                ])
              }
            >
              <Download size={16} /> CSV
            </button>
          </div>
          {loose.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {loose.length} maintenance{" "}
              {loose.length === 1 ? "job is" : "jobs are"} not in the expenses
              yet: {money(sum(loose))}.
              <button
                type="button"
                className="underline"
                onClick={() => {
                  for (const s of loose)
                    add({
                      date: s.date,
                      category: s.category,
                      description: s.description,
                      amount: s.amount,
                      reference: s.id.replace(/^job-/, ""),
                      status: "approved",
                      approvedBy: by,
                    });
                  toastSuccess("Added to the expenses.");
                }}
              >
                Add them
              </button>
            </p>
          )}
          {shown.length === 0 ? (
            <Empty>
              {all.length
                ? `Nothing in this period. ${all.length} in all: choose Everything to see them.`
                : "Nothing spent yet. Add an expense, or write it on the shift page."}
            </Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {shown.slice(0, limit).map((s) => {
                const e = s.expense;
                return (
                  <li
                    key={`${s.source}-${s.id}`}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  >
                    <span className="min-w-[11rem] flex-1">
                      <span className="font-medium">
                        {s.description || "No description"}
                      </span>
                      <span className="block text-sm text-gray-600 dark:text-gray-300">
                        {[
                          s.date,
                          categoryLabel(s.category),
                          e ? e.vendor : SOURCE_LABELS[s.source],
                          e?.paymentMethod,
                          e?.reference,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    {e && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[e.status]}`}
                      >
                        {e.status}
                      </span>
                    )}
                    <span className="w-32 text-right font-bold tabular-nums">
                      {money(s.amount)}
                    </span>
                    <span className="flex">
                      {e ? (
                        <>
                          {e.status === "pending" && (
                            <>
                              <button
                                type="button"
                                className="p-2 text-emerald-700 dark:text-emerald-400"
                                aria-label={`Approve ${s.description}`}
                                onClick={() =>
                                  change(e.id, {
                                    status: "approved",
                                    approvedBy: by,
                                  })
                                }
                              >
                                <Check size={16} />
                              </button>
                              <button
                                type="button"
                                className="p-2 text-red-600"
                                aria-label={`Reject ${s.description}`}
                                onClick={() =>
                                  change(e.id, {
                                    status: "rejected",
                                    approvedBy: by,
                                  })
                                }
                              >
                                <X size={16} />
                              </button>
                            </>
                          )}
                          {e.receiptUrl && (
                            <button
                              type="button"
                              className="p-2"
                              aria-label={`Open the receipt of ${s.description}`}
                              onClick={() =>
                                void openPrivateFile(e.receiptUrl!).catch(() =>
                                  toastError(
                                    "The receipt could not be opened.",
                                  ),
                                )
                              }
                            >
                              <FileText size={16} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="p-2"
                            aria-label={`Change ${s.description}`}
                            onClick={() => {
                              setEditing(e.id);
                              setForm({
                                date: e.date,
                                category: e.category,
                                description: e.description,
                                amount: String(e.amount),
                                paymentMethod: e.paymentMethod,
                                reference: e.reference,
                                vendor: e.vendor || "",
                                receiptUrl: e.receiptUrl || "",
                                monthly: !!e.monthly,
                              });
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }}
                          >
                            <Pencil size={16} />
                          </button>
                          <button
                            type="button"
                            className="p-2 text-red-600"
                            aria-label={`Delete ${s.description}`}
                            onClick={() => setDeleting(e)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="p-2"
                          aria-label={`Open ${SOURCE_LABELS[s.source]} of ${s.date}`}
                          onClick={() => switchToTab(s.tab)}
                        >
                          <ExternalLink size={16} />
                        </button>
                      )}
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
      {view === "list" && (
        <TakenOut
          stationId={stationId}
          money={money}
          onExpense={(e) =>
            setData((l) => [e, ...(l || []).filter((x) => x.id !== e.id)])
          }
        />
      )}
      {twin && form && (
        <Ask
          title="Is this written down already?"
          yes="Save it as well"
          onNo={() => setTwin(null)}
          onYes={() => save(true)}
        >
          {SOURCE_LABELS[twin.source]} has &quot;{twin.description}&quot; of{" "}
          {money(twin.amount)} on {twin.date}. Save this only if it was paid a
          second time.
        </Ask>
      )}
      {deleting && (
        <Ask
          title="Delete this expense?"
          yes="Delete expense"
          onNo={() => setDeleting(null)}
          onYes={() => {
            setData((list) => (list || []).filter((e) => e.id !== deleting.id));
            setDeleting(null);
            toastSuccess("Expense deleted.");
          }}
        >
          {deleting.description}, {money(deleting.amount)}.
        </Ask>
      )}
    </div>
  );
}
