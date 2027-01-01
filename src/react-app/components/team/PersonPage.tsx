/* One person: how to reach them, what they did this month, their shifts, their
 * leave and whether they can sign in. */
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  KeyRound,
  MessageSquare,
  Pencil,
  Phone,
  Trash2,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { Stat } from "@/react-app/components/ui/Bits";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { sameName } from "@/react-app/lib/names";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { useStations } from "@/react-app/context/StationContext";
import {
  leaveUsed,
  minutesLate,
  startingLeaveTypes,
  workedHours,
  type LeaveType,
  type StaffMember,
  type WorkerResult,
} from "@/react-app/lib/team";
import { formatNumber } from "@/react-app/utils/formatUtils";

const SAY = {
  scheduled: "Planned",
  active: "At work",
  completed: "Worked",
  absent: "Absent",
};
const dayOf = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

export default function PersonPage({
  person: m,
  now,
  result: r,
  book,
  currency,
  today,
  onBack,
  onEdit,
  onRemove,
  onRota,
  onLeave,
  onAccess,
}: {
  person: StaffMember;
  now: string;
  result?: WorkerResult;
  book: ReturnType<typeof useStaff>;
  currency: string;
  today: string;
  onBack: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onRota: () => void;
  onLeave: () => void;
  onAccess?: () => void;
}) {
  const { currentStation } = useStations();
  const { team } = usePermissions();
  const { data: savedTypes } = useCloudKV<LeaveType[]>(
    "leave_types_data",
    book.stationId,
    [],
  );
  const types =
    Array.isArray(savedTypes) && savedTypes.length
      ? savedTypes.filter(Boolean)
      : startingLeaveTypes(currentStation?.country || "KE");
  const shifts = book.shifts
    .filter((s) => sameName("staff", s.employeeName, m.name))
    .sort((a, b) =>
      `${b.date}${b.startTime}`.localeCompare(`${a.date}${a.startTime}`),
    );
  const next = shifts.filter((s) => s.date >= today).reverse();
  const past = shifts.filter((s) => s.date < today).slice(0, 8);
  const signIn = (Array.isArray(team) ? team : []).find(
    (t: any) =>
      sameName("staff", t.username, m.name) ||
      (!!m.email &&
        String(t.email || "").toLowerCase() === m.email.toLowerCase()),
  ) as { role?: string } | undefined;
  const year = today.slice(0, 4);
  const act = (
    icon: ReactNode,
    label: string,
    run: () => void,
    say?: string,
  ) => (
    <button
      type="button"
      className="btn btn-outline btn-sm"
      aria-label={say}
      onClick={run}
    >
      {icon} {label}
    </button>
  );
  const head = "mb-1 text-sm font-semibold text-gray-900 dark:text-white";
  const line =
    "flex justify-between gap-3 border-t border-gray-100 py-1.5 first:border-0 dark:border-gray-700";

  return (
    <article
      aria-label={m.name}
      className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 text-sm dark:border-gray-700 dark:bg-gray-800"
    >
      <button
        type="button"
        className="btn btn-outline btn-sm lg:hidden"
        onClick={onBack}
      >
        <ArrowLeft size={14} /> All people
      </button>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-xl font-bold text-gray-900 dark:text-white">
            {m.name}
          </h3>
          <p className="text-gray-700 dark:text-gray-200">
            {[m.role, now].filter(Boolean).join(", ")}
          </p>
        </div>
        <div className="flex gap-2">
          {act(<Pencil size={14} />, "Change", onEdit, `Change ${m.name}`)}
          {m.worker &&
            act(<Trash2 size={14} />, "Remove", onRemove, `Remove ${m.name}`)}
        </div>
      </header>
      <div className="flex flex-wrap gap-2">
        {m.phone && (
          <>
            {act(
              <Phone size={14} />,
              "Call",
              () =>
                navigateToTab("communication", {
                  subTab: "calls",
                  call: m.phone,
                }),
              `Call ${m.name}`,
            )}
            {act(
              <MessageSquare size={14} />,
              "Write",
              () =>
                navigateToTab("communication", {
                  subTab: "messages",
                  prefill: {
                    customer: m.name,
                    phone: m.phone,
                    email: m.email,
                  },
                }),
              `Write to ${m.name}`,
            )}
          </>
        )}
        {act(<Clock size={14} />, "Plan a shift", onRota)}
        {act(<CalendarDays size={14} />, "Leave", onLeave)}
        {act(<Wallet size={14} />, "Payroll", () =>
          navigateToTab("payroll", { subTab: "employees", search: m.name }),
        )}
        {onAccess && act(<KeyRound size={14} />, "Sign-in", onAccess)}
      </div>

      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <Stat
          label="Shifts this month"
          value={r ? `${r.worked} of ${r.planned}` : 0}
        />
        <Stat label="Hours" value={r ? r.hours.toFixed(1) : 0} />
        <Stat
          label="Absent, late"
          value={`${r?.absent || 0}, ${r?.late || 0}`}
          tone={r?.absent || r?.late ? "warn" : "good"}
        />
        <Stat
          label="Sold"
          value={`${currency} ${formatNumber(r?.amount || 0, 0)}`}
        />
      </div>

      <section>
        <h4 className={head}>Details</h4>
        <dl>
          {(
            [
              ["Phone", m.phone || "None"],
              ["Email", m.email || "None"],
              ["Started", m.joined || "Not written down"],
              ["In an emergency", m.worker?.emergency || "Nobody written down"],
              ["Payroll", m.payrollId ? "Yes" : "Not in Payroll yet"],
              [
                "Can sign in",
                signIn ? `Yes, as ${signIn.role || "member"}` : "No",
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className={line}>
              <dt className="text-gray-600 dark:text-gray-300">{k}</dt>
              <dd className="min-w-0 break-words text-right font-medium text-gray-900 dark:text-white">
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section>
        <h4 className={head}>Shifts</h4>
        {!shifts.length && (
          <p className="text-gray-600 dark:text-gray-300">None yet.</p>
        )}
        <ul>
          {[...next, ...past].map((s) => (
            <li key={s.id} className={line}>
              <span className="text-gray-900 dark:text-white">
                {dayOf(s.date)}, {s.startTime} to {s.endTime}
                {s.pumpAssigned && `, ${s.pumpAssigned}`}
              </span>
              <span className="text-right text-gray-600 dark:text-gray-300">
                {SAY[s.status]}
                {workedHours(s) > 0 && `, ${workedHours(s).toFixed(1)} h`}
                {minutesLate(s) > 0 && `, ${minutesLate(s)} min late`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h4 className={head}>Leave in {year}</h4>
        <ul>
          {types.map((t) => {
            const u = leaveUsed(book.leave, m.name, t.id, t.name, year);
            return (
              <li key={t.id} className={line}>
                <span className="text-gray-900 dark:text-white">{t.name}</span>
                <span className="text-right text-gray-600 dark:text-gray-300">
                  {Math.max(0, t.entitlementDays - u.taken)} of{" "}
                  {t.entitlementDays} days left
                  {u.waiting > 0 && `, ${u.waiting} asked`}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </article>
  );
}
