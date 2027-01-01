/* Everyone who works here, as cards: who is on now, who is away, and one page
 * per person with their shifts, leave and sales. */
import {
  CalendarDays,
  Clock,
  Download,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Trash2,
  Wallet,
} from "lucide-react";
import { useMemo, useState } from "react";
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
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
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
}: {
  book: ReturnType<typeof useStaff>;
  currency: string;
  onRota: (name: string) => void;
  onLeave: (name: string) => void;
}) {
  const { staff, shifts, leave, saveWorker, setWorkers } = book;
  const { state } = useFuel();
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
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
        (m) =>
          m.key !== form.of.key && m.name.toLowerCase() === name.toLowerCase(),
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

      {form && (
        <form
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
        <ul className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((m) => {
            const now = nowOf(m);
            const r = results.get(m.name);
            const isOpen = opened === m.key;
            return (
              <li key={m.key} className="card space-y-3">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 text-left"
                  onClick={() => setOpened(isOpen ? null : m.key)}
                >
                  <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gray-200 font-bold text-gray-900 dark:bg-gray-700 dark:text-white">
                    {m.name
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join("")
                      .toUpperCase()}
                    <span
                      className={`absolute bottom-0 right-0 h-3 w-3 rounded-full ${DOT[now.tone]}`}
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">
                      {m.name}
                    </span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {[m.role, now.label].filter(Boolean).join(", ")}
                    </span>
                  </span>
                </button>
                {isOpen && (
                  <div className="space-y-3 text-sm">
                    <dl className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ["Phone", m.phone],
                          ["Email", m.email],
                          ["Since", m.joined],
                          ["Emergency", m.worker?.emergency],
                          [
                            "Shifts this month",
                            r ? `${r.worked} of ${r.planned}` : "",
                          ],
                          ["Hours", r?.hours ? r.hours.toFixed(1) : ""],
                          ["Absent", r?.absent || ""],
                          ["Late", r?.late || ""],
                          [
                            "Sold",
                            r?.amount
                              ? `${currency} ${formatNumber(r.amount, 0)}`
                              : "",
                          ],
                          ["Payroll", m.payrollId ? "Yes" : "Not yet"],
                        ] as const
                      )
                        .filter(([, v]) => v)
                        .map(([k, v]) => (
                          <div key={k} className="min-w-0">
                            <dt className="text-xs text-gray-600 dark:text-gray-300">
                              {k}
                            </dt>
                            <dd className="break-words font-medium">{v}</dd>
                          </div>
                        ))}
                    </dl>
                    <div className="flex flex-wrap gap-1">
                      {m.phone && (
                        <>
                          <Act
                            icon={Phone}
                            label={`Call ${m.name}`}
                            onClick={() =>
                              navigateToTab("communication", {
                                subTab: "calls",
                                call: m.phone,
                              })
                            }
                          />
                          <Act
                            icon={MessageSquare}
                            label={`Write to ${m.name}`}
                            onClick={() =>
                              navigateToTab("communication", {
                                subTab: "messages",
                                prefill: {
                                  customer: m.name,
                                  phone: m.phone,
                                  email: m.email,
                                },
                              })
                            }
                          />
                        </>
                      )}
                      <Act
                        icon={Clock}
                        label={`Plan a shift for ${m.name}`}
                        onClick={() => onRota(m.name)}
                      />
                      <Act
                        icon={CalendarDays}
                        label={`Ask leave for ${m.name}`}
                        onClick={() => openLeave(m.name)}
                      />
                      <Act
                        icon={Wallet}
                        label={`Payroll of ${m.name}`}
                        onClick={() =>
                          navigateToTab("payroll", {
                            subTab: "employees",
                            search: m.name,
                          })
                        }
                      />
                      <Act
                        icon={Pencil}
                        label={`Change ${m.name}`}
                        onClick={() => {
                          setForm({ of: m, d: {} });
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      />
                      {m.worker && (
                        <Act
                          icon={Trash2}
                          label={`Remove ${m.name}`}
                          danger
                          onClick={() => setRemoving(m)}
                        />
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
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

function Act({
  icon: Icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ElementType;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={`rounded-lg p-2.5 hover:bg-gray-100 dark:hover:bg-gray-700 ${danger ? "text-red-600" : ""}`}
      onClick={onClick}
    >
      <Icon size={18} />
    </button>
  );
}
