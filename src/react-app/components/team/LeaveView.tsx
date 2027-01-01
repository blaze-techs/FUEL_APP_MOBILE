/* Leave: who is away, who asks for it, and what each one has left. Kept in
 * `leave_requests_data` and `leave_types_data`. */
import { Check, Download, Pencil, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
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
import type { useStaff } from "@/react-app/hooks/useStaff";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  clashingLeave,
  leaveDays,
  leaveUsed,
  startingLeaveTypes,
  type LeaveRequest,
  type LeaveType,
} from "@/react-app/lib/team";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const TONES: Record<LeaveRequest["status"], string> = {
  pending: "bg-amber-100 text-amber-900",
  approved: "bg-emerald-100 text-emerald-900",
  rejected: "bg-red-100 text-red-900",
  cancelled: "bg-gray-200 text-gray-900",
};
const COUNTS = {
  all: "Every day",
  "no-sunday": "Not Sundays",
  weekdays: "Monday to Friday",
};
const id = (p: string) =>
  `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export default function LeaveView({
  book,
  startWith,
}: {
  book: ReturnType<typeof useStaff>;
  startWith?: string;
}) {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const { staff, leave, setLeave, shifts } = book;
  const { data: savedTypes, setData: setTypes } = useCloudKV<LeaveType[]>(
    "leave_types_data",
    book.stationId,
    [],
  );
  const types = useMemo(
    () =>
      Array.isArray(savedTypes) && savedTypes.length
        ? savedTypes.filter(Boolean)
        : startingLeaveTypes(currentStation?.country || "KE"),
    [savedTypes, currentStation?.country],
  );
  const today = todayLocalISO();
  const [year, setYear] = useState(today.slice(0, 4));
  const blank = (): Partial<LeaveRequest> => ({
    employeeName: startWith || "",
    typeId: types[0]?.id,
    startDate: today,
    endDate: today,
    reason: "",
  });
  const [form, setForm] = useState<Partial<LeaveRequest> | null>(
    startWith ? blank() : null,
  );
  const [kind, setKind] = useState<Partial<LeaveType> | null>(null);
  const [removing, setRemoving] = useState<LeaveRequest | null>(null);
  const [status, setStatus] = useState("all");

  const typeOf = (r: Partial<LeaveRequest>) =>
    types.find((t) => t.id === r.typeId) ||
    types.find((t) => t.name === r.typeName);
  const days = form
    ? leaveDays(form.startDate || "", form.endDate || "", typeOf(form)?.counts)
    : 0;
  const leftFor = (name: string, t: LeaveType) => {
    const u = leaveUsed(leave, name, t.id, t.name, year);
    return { ...u, left: t.entitlementDays - u.taken };
  };

  const save = () => {
    if (!form) return;
    const t = typeOf(form);
    if (!form.employeeName) return toastError("Choose the person.");
    if (!t) return toastError("Choose the kind of leave.");
    if (!form.startDate || !form.endDate || form.endDate < form.startDate)
      return toastError("The last day cannot be before the first.");
    if (!days) return toastError("There is no working day in this time.");
    const clash = clashingLeave(leave, form);
    if (clash)
      return toastError(
        `${form.employeeName} already has leave from ${clash.startDate} to ${clash.endDate}.`,
      );
    const full: LeaveRequest = {
      employeeId:
        staff.find((m) => m.name === form.employeeName)?.payrollId || "",
      reason: "",
      status: "pending",
      reviewedBy: "",
      reviewedAt: "",
      createdAt: new Date().toISOString(),
      stationId: book.stationId || "default",
      ...form,
      id: form.id || id("lr"),
      employeeName: form.employeeName,
      typeId: t.id,
      typeName: t.name,
      startDate: form.startDate,
      endDate: form.endDate,
      days,
    };
    setLeave((l) =>
      form.id
        ? (l || []).map((r) => (r.id === form.id ? full : r))
        : [full, ...(l || [])],
    );
    setForm(null);
    toastSuccess("Leave saved.");
  };
  const decide = (r: LeaveRequest, s: LeaveRequest["status"]) => {
    setLeave((l) =>
      (l || []).map((x) =>
        x.id === r.id
          ? {
              ...x,
              status: s,
              reviewedBy: user?.name || user?.email || "",
              reviewedAt: new Date().toISOString(),
            }
          : x,
      ),
    );
    const planned = shifts.filter(
      (x) =>
        x.status === "scheduled" &&
        sameCustomer(x.employeeName, r.employeeName) &&
        x.date >= r.startDate &&
        x.date <= r.endDate,
    );
    if (s === "approved" && planned.length)
      toastError(
        `${r.employeeName} is planned on ${planned.map((x) => x.date).join(", ")}. Find somebody else for it under Shifts.`,
      );
  };

  const shown = leave
    .filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (r.startDate.startsWith(year) || r.endDate?.startsWith(year)),
    )
    .sort(
      (a, b) =>
        Number(b.status === "pending") - Number(a.status === "pending") ||
        b.startDate.localeCompare(a.startDate),
    );
  const away = leave.filter(
    (r) =>
      r.status === "approved" &&
      r.startDate <= today &&
      (r.endDate || r.startDate) >= today,
  );
  const years = [
    ...new Set([
      today.slice(0, 4),
      ...leave.map((r) => r.startDate.slice(0, 4)),
    ]),
  ].sort();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Away today"
          value={away.length}
          note={away.map((r) => r.employeeName).join(", ")}
        />
        <Stat
          label="Waiting for an answer"
          value={leave.filter((r) => r.status === "pending").length}
          tone={leave.some((r) => r.status === "pending") ? "warn" : "good"}
        />
        <Stat
          label={`Days given in ${year}`}
          value={shown
            .filter((r) => r.status === "approved")
            .reduce((s, r) => s + (Number(r.days) || 0), 0)}
        />
        <Stat
          label="Next away"
          value={
            leave
              .filter((r) => r.status === "approved" && r.startDate > today)
              .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
              ?.startDate || "Nobody"
          }
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <select
          aria-label="Year"
          className={`${inputClass} !w-auto`}
          value={year}
          onChange={(e) => setYear(e.target.value)}
        >
          {years.map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <select
          aria-label="Answer"
          className={`${inputClass} !w-auto`}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="all">All leave</option>
          {Object.keys(TONES).map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`leave-${year}.csv`, [
              [
                "Who",
                "Kind",
                "From",
                "To",
                "Days",
                "Status",
                "Answered by",
                "Reason",
              ],
              ...shown.map((r) => [
                r.employeeName,
                r.typeName,
                r.startDate,
                r.endDate,
                r.days,
                r.status,
                r.reviewedBy,
                r.reason,
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setForm(form ? null : blank())}
        >
          <Plus size={16} /> Ask leave
        </button>
      </div>

      {form && (
        <form
          className="card space-y-3"
          aria-label="Leave"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="Person">
              <select
                className={inputClass}
                value={form.employeeName || ""}
                onChange={(e) =>
                  setForm({ ...form, employeeName: e.target.value })
                }
              >
                <option value="">Choose</option>
                {staff.map((m) => (
                  <option key={m.key}>{m.name}</option>
                ))}
              </select>
            </Field>
            <Field
              label="Kind"
              hint={
                form.employeeName && typeOf(form)
                  ? `${leftFor(form.employeeName, typeOf(form)!).left} days left in ${year}`
                  : undefined
              }
            >
              <select
                className={inputClass}
                value={typeOf(form)?.id || ""}
                onChange={(e) => setForm({ ...form, typeId: e.target.value })}
              >
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="First day">
              <input
                type="date"
                className={inputClass}
                value={form.startDate || ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    startDate: e.target.value,
                    endDate:
                      (form.endDate || "") < e.target.value
                        ? e.target.value
                        : form.endDate,
                  })
                }
              />
            </Field>
            <Field label="Last day" hint={`${days} days of leave`}>
              <input
                type="date"
                className={inputClass}
                min={form.startDate}
                value={form.endDate || ""}
                onChange={(e) => setForm({ ...form, endDate: e.target.value })}
              />
            </Field>
            <Field label="Reason">
              <input
                className={inputClass}
                value={form.reason || ""}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
              />
            </Field>
          </div>
          {form.employeeName &&
            typeOf(form) &&
            days > leftFor(form.employeeName, typeOf(form)!).left && (
              <p className="text-sm text-amber-800 dark:text-amber-300">
                That is more than what is left. It can still be saved and
                answered.
              </p>
            )}
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save leave
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="card">
        {shown.length === 0 ? (
          <Empty>No leave here.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {shown.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-[11rem] flex-1">
                  <span className="font-medium">{r.employeeName}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-300">
                    {[
                      `${r.typeName}, ${r.startDate} to ${r.endDate || r.startDate}`,
                      `${r.days} days`,
                      r.reason,
                      r.reviewedBy && `by ${r.reviewedBy}`,
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONES[r.status]}`}
                >
                  {r.status}
                </span>
                {r.status === "pending" ? (
                  <>
                    <button
                      type="button"
                      className="p-2 text-emerald-700 dark:text-emerald-400"
                      aria-label={`Approve the leave of ${r.employeeName}`}
                      onClick={() => decide(r, "approved")}
                    >
                      <Check size={18} />
                    </button>
                    <button
                      type="button"
                      className="p-2 text-red-600"
                      aria-label={`Refuse the leave of ${r.employeeName}`}
                      onClick={() => decide(r, "rejected")}
                    >
                      <X size={18} />
                    </button>
                    <button
                      type="button"
                      className="p-2"
                      aria-label={`Change the leave of ${r.employeeName}`}
                      onClick={() => setForm(r)}
                    >
                      <Pencil size={16} />
                    </button>
                  </>
                ) : (
                  r.status === "approved" &&
                  (r.endDate || r.startDate) >= today && (
                    <button
                      type="button"
                      className="text-sm underline"
                      onClick={() => decide(r, "cancelled")}
                    >
                      Cancel it
                    </button>
                  )
                )}
                <button
                  type="button"
                  className="p-2 text-red-600"
                  aria-label={`Delete the leave of ${r.employeeName}`}
                  onClick={() => setRemoving(r)}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {staff.length > 0 && (
        <section className="card overflow-x-auto">
          <h3 className="mb-2 font-semibold">Days left in {year}</h3>
          <table className="w-full min-w-[34rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="p-2 text-left">Person</th>
                {types.map((t) => (
                  <th key={t.id} className="p-2 text-right">
                    {t.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => (
                <tr
                  key={m.key}
                  className="border-b border-gray-100 dark:border-gray-700"
                >
                  <td className="p-2">{m.name}</td>
                  {types.map((t) => {
                    const u = leftFor(m.name, t);
                    return (
                      <td
                        key={t.id}
                        className={`p-2 text-right ${u.left < 0 ? "font-bold text-red-700 dark:text-red-400" : ""}`}
                      >
                        {u.left} of {t.entitlementDays}
                        {u.waiting > 0 && `, ${u.waiting} asked`}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">Kinds of leave</h3>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setKind({ counts: "all", entitlementDays: 0 })}
          >
            <Plus size={16} /> Add kind
          </button>
        </div>
        {kind && (
          <form
            className="flex flex-wrap items-end gap-3"
            aria-label="Kind of leave"
            onSubmit={(e) => {
              e.preventDefault();
              if (!kind.name?.trim()) return toastError("Enter the name.");
              const full: LeaveType = {
                allowCarryover: false,
                createdAt: new Date().toISOString(),
                stationId: book.stationId || "default",
                entitlementDays: 0,
                ...kind,
                id: kind.id || id("lt"),
                name: kind.name.trim(),
              };
              setTypes(
                types.some((t) => t.id === full.id)
                  ? types.map((t) => (t.id === full.id ? full : t))
                  : [...types, full],
              );
              setKind(null);
              toastSuccess("Saved.");
            }}
          >
            <Field label="Name of the kind" className="min-w-[12rem] flex-1">
              <input
                className={inputClass}
                value={kind.name || ""}
                onChange={(e) => setKind({ ...kind, name: e.target.value })}
              />
            </Field>
            <Field label="Days a year" className="w-28">
              <input
                className={inputClass}
                inputMode="numeric"
                value={kind.entitlementDays ?? ""}
                onChange={(e) =>
                  setKind({
                    ...kind,
                    entitlementDays: Number(e.target.value) || 0,
                  })
                }
              />
            </Field>
            <Field label="Days that count">
              <select
                className={inputClass}
                value={kind.counts || "all"}
                onChange={(e) =>
                  setKind({
                    ...kind,
                    counts: e.target.value as LeaveType["counts"],
                  })
                }
              >
                {Object.entries(COUNTS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <button type="submit" className="btn btn-primary">
              Save kind
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setKind(null)}
            >
              Cancel
            </button>
          </form>
        )}
        <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
          {types.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2">
              <span className="flex-1">
                {t.name}, {t.entitlementDays} days a year,{" "}
                {COUNTS[t.counts || "all"].toLowerCase()}
              </span>
              <button
                type="button"
                className="p-2"
                aria-label={`Change ${t.name}`}
                onClick={() => setKind(t)}
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="p-2 text-red-600 disabled:opacity-30"
                aria-label={`Delete ${t.name}`}
                disabled={types.length === 1}
                onClick={() => setTypes(types.filter((x) => x.id !== t.id))}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          Starts with what Kenya's Employment Act gives at least. Sick leave: 7
          days on full pay and 7 on half.
        </p>
      </section>
      {removing && (
        <Ask
          title="Delete this leave?"
          yes="Delete leave"
          onNo={() => setRemoving(null)}
          onYes={() => {
            setLeave((l) => (l || []).filter((r) => r.id !== removing.id));
            setRemoving(null);
          }}
        >
          {removing.employeeName}, {removing.startDate} to {removing.endDate}.
        </Ask>
      )}
    </div>
  );
}
