/* Everyone who works here, as cards: who is on now, who is away, and one page
 * per person with their shifts, leave and sales. */
import { Download, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import PersonPage from "@/react-app/components/team/PersonPage";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { sameName } from "@/react-app/lib/names";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  onLeave,
  workerResults,
  type StaffMember,
  type Worker,
} from "@/react-app/lib/team";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

const ROLES = [
  "Attendant",
  "Cashier",
  "Supervisor",
  "Manager",
  "Accountant",
  "Cleaner",
  "Security",
  "Mechanic",
  "Driver",
];

export default function PeopleView({
  book,
  currency,
  onRota,
  onLeave: openLeave,
  onAccess,
  startWith,
}: {
  book: ReturnType<typeof useStaff>;
  currency: string;
  onRota: (name: string) => void;
  onLeave: (name: string) => void;
  onAccess?: () => void;
  startWith?: string;
}) {
  const { staff, shifts, leave, saveWorker, setWorkers } = book;
  const { state } = useFuel();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [opened, setOpened] = useState<string | null>(
    () => staff.find((m) => m.name === startWith)?.key ?? null,
  );
  const formAt = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<{
    of: Partial<StaffMember>;
    d: Partial<Worker>;
  } | null>(null);
  const [removing, setRemoving] = useState<StaffMember | null>(null);
  const today = todayLocalISO();
  const month = today.slice(0, 7);
  const results = useMemo(
    () =>
      new Map(
        workerResults(shifts, state.salesHistory, `${month}-01`, today).map(
          (r) => [r.name, r],
        ),
      ),
    [shifts, state.salesHistory, month, today],
  );
  const nowOf = (m: StaffMember) => {
    if (m.status === "suspended") return { label: "Suspended", tone: "bad" };
    if (onLeave(leave, m.name, today) || m.status === "on_leave")
      return { label: "On leave", tone: "warn" };
    const mine = shifts.filter((s) =>
      sameName("staff", s.employeeName, m.name),
    );
    if (mine.some((s) => s.status === "active"))
      return { label: "At work", tone: "good" };
    const next = mine
      .filter((s) => s.date >= today && s.status === "scheduled")
      .sort((a, b) =>
        `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`),
      )[0];
    return {
      label: next
        ? next.date === today
          ? `Today ${next.startTime}`
          : `Next ${next.date}`
        : "No shift planned",
      tone: "plain",
    };
  };
  const q = search.trim().toLowerCase();
  const shown = staff.filter(
    (m) =>
      (!role || m.role === role) &&
      (!q ||
        `${m.name} ${m.phone} ${m.role} ${m.email}`.toLowerCase().includes(q)),
  );
  const person = shown.find((m) => m.key === opened);
  const first = shown[0];
  // On a wide screen somebody is always open beside the list.
  const page = person || first;
  const atWork = staff.filter((m) => nowOf(m).label === "At work").length;
  const away = staff.filter((m) => nowOf(m).label === "On leave").length;
  const DOT: Record<string, string> = {
    good: "bg-emerald-500",
    warn: "bg-amber-500",
    bad: "bg-red-600",
    plain: "bg-gray-400",
  };

  const save = () => {
    if (!form) return;
    const name = (form.d.name ?? form.of.name ?? "").trim();
    if (!name) return toastError("Enter the name.");
    if (
      staff.some(
        (m) => m.key !== form.of.key && sameName("staff", m.name, name),
      )
    )
      return toastError(`${name} is in the list already.`);
    saveWorker(form.of, { ...form.d, name });
    setForm(null);
    toastSuccess("Saved.");
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="People" value={staff.length} />
        <Stat label="At work now" value={atWork} tone="good" />
        <Stat label="On leave" value={away} tone={away ? "warn" : "plain"} />
        <Stat
          label="Without a phone number"
          value={staff.filter((m) => !m.phone).length}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="Search staff"
          placeholder="Name, number or job"
          className={`${inputClass} min-w-[12rem] flex-1`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Job"
          className={`${inputClass} !w-auto`}
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="">Every job</option>
          {[...new Set(staff.map((m) => m.role).filter(Boolean))]
            .sort()
            .map((r) => (
              <option key={r}>{r}</option>
            ))}
        </select>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(`staff-${today}.csv`, [
              [
                "Name",
                "Job",
                "Phone",
                "Email",
                "Status",
                "Since",
                "In Payroll",
              ],
              ...shown.map((m) => [
                m.name,
                m.role,
                m.phone,
                m.email,
                nowOf(m).label,
                m.joined,
                m.payrollId ? "Yes" : "No",
              ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setForm({ of: {}, d: { role: "Attendant" } })}
        >
          <Plus size={16} /> Add person
        </button>
      </div>

      <div ref={formAt} />
      {form && (
        <form
          data-names="off"
          className="card space-y-3"
          aria-label="Person"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h3 className="font-semibold">
            {form.of.name ? `Change ${form.of.name}` : "Add person"}
          </h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ["name", "Name", "text"],
                ["phone", "Phone", "tel"],
                ["email", "Email", "email"],
              ] as const
            ).map(([k, label, mode]) => (
              <Field key={k} label={label}>
                <input
                  className={inputClass}
                  inputMode={mode}
                  value={String(form.d[k] ?? form.of[k] ?? "")}
                  onChange={(e) =>
                    setForm({ ...form, d: { ...form.d, [k]: e.target.value } })
                  }
                />
              </Field>
            ))}
            <Field label="Job">
              <input
                className={inputClass}
                list="jobs"
                value={form.d.role ?? form.of.role ?? ""}
                onChange={(e) =>
                  setForm({ ...form, d: { ...form.d, role: e.target.value } })
                }
              />
              <datalist id="jobs">
                {ROLES.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </Field>
            <Field label="Started on">
              <input
                type="date"
                className={inputClass}
                value={form.d.joinDate ?? form.of.joined ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    d: { ...form.d, joinDate: e.target.value },
                  })
                }
              />
            </Field>
            <Field label="Status">
              <select
                className={inputClass}
                value={form.d.status ?? form.of.status ?? "active"}
                onChange={(e) =>
                  setForm({
                    ...form,
                    d: {
                      ...form.d,
                      status: e.target.value as Worker["status"],
                    },
                  })
                }
              >
                <option value="active">Working</option>
                <option value="on_leave">On leave</option>
                <option value="suspended">Suspended</option>
              </select>
            </Field>
            <Field label="Call in an emergency">
              <input
                className={inputClass}
                value={form.d.emergency ?? form.of.worker?.emergency ?? ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    d: { ...form.d, emergency: e.target.value },
                  })
                }
              />
            </Field>
            {form.of.worker && !form.of.payrollId && (
              <Field label="Same person in Payroll">
                <select
                  className={inputClass}
                  value={form.d.payrollId ?? ""}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      d: { ...form.d, payrollId: e.target.value || undefined },
                    })
                  }
                >
                  <option value="">Not in Payroll</option>
                  {staff
                    .filter((m) => !m.worker)
                    .map((m) => (
                      <option key={m.key} value={m.payrollId}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
          </div>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save person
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

      {shown.length === 0 ? (
        <Empty>{staff.length ? "Nobody matches." : "Nobody here yet."}</Empty>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_1fr]">
          <ul
            aria-label="People"
            className={`divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800 ${person ? "hidden lg:block" : ""}`}
          >
            {shown.map((m) => {
              const now = nowOf(m);
              const on =
                person?.key === m.key || (!person && first?.key === m.key);
              return (
                <li key={m.key}>
                  <button
                    type="button"
                    aria-current={on || undefined}
                    className={`flex w-full items-center gap-3 border-l-4 px-3 py-2.5 text-left ${on ? "lg:border-amber-500 lg:bg-amber-50 lg:dark:bg-amber-500/10" : ""} border-transparent hover:bg-gray-50 dark:hover:bg-white/5`}
                    onClick={() => setOpened(m.key)}
                  >
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[now.tone]}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium text-gray-900 dark:text-white">
                        {m.name}
                      </span>
                      <span className="block text-xs text-gray-600 dark:text-gray-300">
                        {[m.role, now.label].filter(Boolean).join(", ")}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {page && (
            <div className={person ? "" : "hidden lg:block"}>
              <PersonPage
                key={page.key}
                person={page}
                now={nowOf(page).label}
                result={[...results.values()].find((r) =>
                  sameName("staff", r.name, page.name),
                )}
                book={book}
                currency={currency}
                today={today}
                onBack={() => setOpened(null)}
                onEdit={() => {
                  setForm({ of: page, d: {} });
                  formAt.current?.scrollIntoView({
                    behavior: "smooth",
                    block: "center",
                  });
                }}
                onRemove={() => setRemoving(page)}
                onRota={() => onRota(page.name)}
                onLeave={() => openLeave(page.name)}
                onAccess={onAccess}
              />
            </div>
          )}
        </div>
      )}
      {removing && (
        <Ask
          title={`Remove ${removing.name}?`}
          yes="Remove person"
          onNo={() => setRemoving(null)}
          onYes={() => {
            setWorkers((l) =>
              (l || []).filter((w) => w.id !== removing.worker!.id),
            );
            setRemoving(null);
            toastSuccess("Removed.");
          }}
        >
          Past shifts and leave stay.
          {removing.payrollId &&
            " They are in Payroll too, so they stay in this list until they are removed there."}
        </Ask>
      )}
    </div>
  );
}
