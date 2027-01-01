/* The week as a board: a line for each person, a column for each day. An empty
 * place plans a shift there; a shift opens what can be done with it. */
import { Plus } from "lucide-react";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { groupKey } from "@/react-app/lib/names";
import {
  onLeave,
  plannedHours,
  type Shift,
  type StaffMember,
} from "@/react-app/lib/team";

const LOOK: Record<Shift["status"], string> = {
  scheduled: "bg-sky-100 text-sky-950",
  active: "bg-emerald-200 text-emerald-950",
  completed: "bg-gray-200 text-gray-900",
  absent: "bg-red-200 text-red-950 line-through",
};
const SAY: Record<Shift["status"], string> = {
  scheduled: "planned",
  active: "at work",
  completed: "done",
  absent: "absent",
};
/** The usual most hours in a week in Kenya. */
const MOST = 52;

export function Board({
  book,
  week,
  today,
  onPlan,
  onOpen,
}: {
  book: ReturnType<typeof useStaff>;
  week: string[];
  today: string;
  onPlan: (who: string, day: string) => void;
  onOpen: (id: string) => void;
}) {
  const { staff, shifts, leave } = book;
  const inWeek = shifts.filter((s) => week.includes(s.date));
  const key = (n: string) => groupKey("staff", n);
  const known = new Set(staff.map((m) => key(m.name)));
  // Somebody who left still has shifts in an older week.
  const gone = [
    ...new Map(
      inWeek
        .filter((s) => s.employeeName && !known.has(key(s.employeeName)))
        .map((s) => [key(s.employeeName), s.employeeName]),
    ).values(),
  ];
  const people: Array<Pick<StaffMember, "name" | "role"> & { gone?: boolean }> =
    [
      ...staff.filter((m) => m.status !== "suspended"),
      ...gone.map((name) => ({ name, role: "", gone: true })),
    ];
  if (!people.length) return null;
  const th =
    "sticky top-0 z-10 bg-gray-100 p-2 text-left text-xs font-semibold text-gray-800 dark:bg-gray-900 dark:text-gray-100";
  return (
    <div className="hidden overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800 md:block">
      <table className="w-full min-w-[56rem] table-fixed text-sm">
        <thead>
          <tr>
            <th className={`${th} w-44`}>Person</th>
            {week.map((d) => (
              <th
                key={d}
                className={`${th} ${d === today ? "!bg-amber-200 !text-amber-950" : ""}`}
              >
                {new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                })}
              </th>
            ))}
            <th className={`${th} w-16 !text-right`}>Hours</th>
          </tr>
        </thead>
        <tbody>
          {people.map((m) => {
            const mine = inWeek.filter(
              (s) => key(s.employeeName) === key(m.name),
            );
            const hours = mine
              .filter((s) => s.status !== "absent")
              .reduce((n, s) => n + plannedHours(s), 0);
            return (
              <tr
                key={m.name}
                className="border-t border-gray-200 align-top dark:border-gray-700"
              >
                <th scope="row" className="p-2 text-left">
                  <span className="block break-words font-medium text-gray-900 dark:text-white">
                    {m.name}
                  </span>
                  <span className="block text-xs font-normal text-gray-600 dark:text-gray-300">
                    {m.gone ? "Not in the team now" : m.role}
                  </span>
                </th>
                {week.map((d) => {
                  const day = mine
                    .filter((s) => s.date === d)
                    .sort((a, b) => a.startTime.localeCompare(b.startTime));
                  const off = onLeave(leave, m.name, d);
                  return (
                    <td key={d} className="p-1">
                      {off && (
                        <span className="mb-1 block rounded bg-amber-100 px-1.5 py-1 text-xs text-amber-950">
                          {off.typeName || "Leave"}
                        </span>
                      )}
                      {day.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => onOpen(s.id)}
                          aria-label={`${m.name}, ${d}, ${s.startTime} to ${s.endTime}, ${SAY[s.status]}`}
                          className={`mb-1 block w-full rounded px-1.5 py-1 text-left text-xs tabular-nums ${LOOK[s.status]}`}
                        >
                          {s.startTime} to {s.endTime}
                          {s.pumpAssigned && (
                            <span className="block truncate">
                              {s.pumpAssigned}
                            </span>
                          )}
                        </button>
                      ))}
                      {!off && !day.length && !m.gone && d >= today && (
                        <button
                          type="button"
                          aria-label={`Plan ${m.name} on ${d}`}
                          onClick={() => onPlan(m.name, d)}
                          className="flex h-9 w-full items-center justify-center rounded border border-dashed border-gray-300 text-gray-500 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-400 dark:hover:bg-gray-700"
                        >
                          <Plus size={14} />
                        </button>
                      )}
                    </td>
                  );
                })}
                <td
                  className={`p-2 text-right font-semibold tabular-nums ${hours > MOST ? "text-red-700 dark:text-red-400" : "text-gray-900 dark:text-white"}`}
                >
                  {hours ? hours.toFixed(0) : ""}
                  {hours > MOST && (
                    <span className="sr-only"> more than {MOST} hours</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="p-2 text-xs text-gray-600 dark:text-gray-300">
        Press a plus to plan, or a shift to change it. Red hours are more than{" "}
        {MOST} in the week, the usual most in Kenya.
      </p>
    </div>
  );
}
