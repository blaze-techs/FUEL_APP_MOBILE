/* Complaints, kept until they are solved, with what was done about each. */
import {
  Check,
  Download,
  MessageSquareWarning,
  Plus,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { todayLocalISO } from "@/react-app/lib/dates";
import { emitFeatureEvent } from "@/react-app/lib/feature-events";
import { daysSince, downloadCsv } from "@/react-app/lib/forecourt-features";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

interface Complaint {
  id: string;
  date: string;
  customer: string;
  phone?: string;
  subject: string;
  severity: "low" | "medium" | "high";
  resolved: boolean;
  resolvedOn?: string;
  outcome?: string;
}
const ORDER = { high: 0, medium: 1, low: 2 };
const TONE = {
  high: "bg-red-100 text-red-800",
  medium: "bg-amber-100 text-amber-900",
  low: "bg-gray-200 text-gray-800",
};
const BLANK = {
  customer: "",
  phone: "",
  subject: "",
  severity: "medium" as Complaint["severity"],
};

export default function CustomerComplaintsLog() {
  const { currentStation } = useStations();
  const { data, setData: setItems } = useCloudKV<Complaint[]>(
    "customer_complaints",
    currentStation?.id,
    [],
  );
  const items = useMemo(() => (Array.isArray(data) ? data : []), [data]);
  const { customers } = useCustomerDebts();
  const [form, setForm] = useState(BLANK);
  const [show, setShow] = useState<"open" | "solved" | "all">("open");
  const [solving, setSolving] = useState<{
    id: string;
    outcome: string;
  } | null>(null);

  const open = items.filter((c) => !c.resolved);
  const shown = items
    .filter((c) => show === "all" || c.resolved === (show === "solved"))
    .sort(
      (a, b) =>
        Number(a.resolved) - Number(b.resolved) ||
        ORDER[a.severity] - ORDER[b.severity] ||
        b.date.localeCompare(a.date),
    );
  const change = (c: Complaint, d: Partial<Complaint>) => {
    setItems((list) =>
      (list || []).map((x) => (x.id === c.id ? { ...x, ...d } : x)),
    );
    emitFeatureEvent({
      type: d.resolved ? "complaint.resolved" : "complaint.opened",
      payload: {
        complaintId: c.id,
        customer: c.customer,
        severity: c.severity,
      },
    });
  };
  const add = () => {
    if (!form.subject.trim()) return toastError("Write what is wrong.");
    setItems((list) => [
      {
        ...form,
        id: `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        date: todayLocalISO(),
        customer: form.customer.trim() || "Not named",
        phone: form.phone.trim(),
        subject: form.subject.trim(),
        resolved: false,
      },
      ...(list || []),
    ]);
    setForm(BLANK);
    toastSuccess("Complaint saved.");
  };

  return (
    <section className="space-y-4">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <MessageSquareWarning size={18} /> Complaints
      </h3>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat
          label="Open"
          value={open.length}
          tone={open.length ? "warn" : "good"}
        />
        <Stat
          label="Open for over a week"
          value={open.filter((c) => (daysSince(c.date) ?? 0) > 7).length}
        />
        <Stat label="Solved" value={items.length - open.length} />
      </div>
      <form
        className="card grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Field label="Customer">
          <input
            className={inputClass}
            list="complaint-customers"
            value={form.customer}
            onChange={(e) => {
              const c = customers.find((x) => x.name === e.target.value);
              setForm({
                ...form,
                customer: e.target.value,
                phone: c?.phone || form.phone,
              });
            }}
          />
          <datalist id="complaint-customers">
            {customers.map((c) => (
              <option key={c.name} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Phone">
          <input
            className={inputClass}
            inputMode="tel"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </Field>
        <Field label="What is wrong">
          <input
            className={inputClass}
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
          />
        </Field>
        <Field label="How serious">
          <select
            className={inputClass}
            value={form.severity}
            onChange={(e) =>
              setForm({
                ...form,
                severity: e.target.value as Complaint["severity"],
              })
            }
          >
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </select>
        </Field>
        <button type="submit" className="btn btn-primary">
          <Plus size={16} /> Save complaint
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Show"
          className={`${inputClass} !w-auto`}
          value={show}
          onChange={(e) => setShow(e.target.value as typeof show)}
        >
          <option value="open">Open</option>
          <option value="solved">Solved</option>
          <option value="all">All</option>
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`complaints-${todayLocalISO()}.csv`, [
              [
                "Date",
                "Customer",
                "Phone",
                "Complaint",
                "How serious",
                "Solved",
                "What was done",
              ],
              ...shown.map((c) => [
                c.date,
                c.customer,
                c.phone,
                c.subject,
                c.severity,
                c.resolvedOn || (c.resolved ? "Yes" : ""),
                c.outcome,
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
      </div>
      {shown.length === 0 ? (
        <Empty>{show === "open" ? "No open complaints." : "None."}</Empty>
      ) : (
        <ul className="card divide-y divide-gray-200 dark:divide-gray-700">
          {shown.map((c) => (
            <li key={c.id} className="py-3">
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE[c.severity]}`}
                >
                  {c.severity}
                </span>
                <span className="min-w-[10rem] flex-1">
                  <span className="font-medium">{c.subject}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {[c.customer, c.phone, c.date].filter(Boolean).join(", ")}
                    {c.resolved &&
                      `. Solved${c.resolvedOn ? ` ${c.resolvedOn}` : ""}${c.outcome ? `: ${c.outcome}` : ""}`}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-outline !py-1.5 !text-sm"
                  onClick={() =>
                    c.resolved
                      ? change(c, { resolved: false, resolvedOn: undefined })
                      : setSolving({ id: c.id, outcome: "" })
                  }
                >
                  <Check size={14} /> {c.resolved ? "Open again" : "Solved"}
                </button>
                <button
                  type="button"
                  aria-label="Delete complaint"
                  className="p-2 text-red-600"
                  onClick={() =>
                    setItems((list) =>
                      (list || []).filter((x) => x.id !== c.id),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
              {solving?.id === c.id && (
                <form
                  className="mt-2 flex flex-wrap items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    change(c, {
                      resolved: true,
                      resolvedOn: todayLocalISO(),
                      outcome: solving.outcome.trim(),
                    });
                    setSolving(null);
                  }}
                >
                  <Field label="What was done" className="min-w-[14rem] flex-1">
                    <input
                      autoFocus
                      className={inputClass}
                      value={solving.outcome}
                      onChange={(e) =>
                        setSolving({ id: c.id, outcome: e.target.value })
                      }
                    />
                  </Field>
                  <button type="submit" className="btn btn-primary">
                    Mark solved
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
