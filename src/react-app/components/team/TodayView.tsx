/* Today at the station: who is here, who should be, what waits for an answer,
 * and whether the next days are covered. */
import {
  AlarmClockOff,
  CalendarDays,
  Check,
  LogIn,
  LogOut,
  Phone,
  SpellCheck,
  UserX,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Empty } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { alike } from "@/react-app/lib/names";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import { shiftPumpsByFuel } from "@/react-app/lib/shift-totals";
import {
  coverOf,
  forgotten,
  minutesLate,
  missing,
  onLeave,
  shiftSpan,
  unanswered,
  type Shift,
} from "@/react-app/lib/team";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

export const pumpNames = (state: unknown): string[] =>
  [
    ...new Set(
      Object.values(shiftPumpsByFuel(state as any)).flatMap((l) =>
        (l as any[]).map((p) => String(p?.name || p?.id || "")),
      ),
    ),
  ].filter(Boolean);

const clock = (iso: string | undefined) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const since = (iso: string | undefined, now: number) => {
  if (!iso) return "";
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

function Lane({
  title,
  count,
  tone = "border-gray-300 dark:border-gray-600",
  children,
}: {
  title: string;
  count?: number;
  tone?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`rounded-xl border-l-4 bg-white p-4 shadow-sm dark:bg-gray-800 ${tone}`}
    >
      <h3 className="mb-2 flex items-center justify-between font-semibold text-gray-900 dark:text-white">
        {title}
        {count !== undefined && (
          <span className="text-sm font-normal tabular-nums text-gray-600 dark:text-gray-300">
            {count}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

export default function TodayView({
  book,
  onRota,
  onPerson,
}: {
  book: ReturnType<typeof useStaff>;
  onRota: (name?: string) => void;
  onPerson: (name: string) => void;
}) {
  const { staff, shifts, leave, changeShift, decideLeave } = book;
  const { state } = useFuel();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const today = todayLocalISO();
  const open = forgotten(shifts, now);
  const here = shifts.filter((s) => s.status === "active" && !open.includes(s));
  const late = missing(shifts, now);
  const later = shifts
    .filter(
      (s) =>
        s.status === "scheduled" &&
        s.date === today &&
        !late.includes(s) &&
        shiftSpan(s).to > now,
    )
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const old = unanswered(shifts, now);
  const asks = leave.filter((l) => l.status === "pending");
  const away = staff.filter((m) => onLeave(leave, m.name, today));
  const phoneOf = (name: string) => staff.find((m) => m.name === name)?.phone;
  const pumps = useMemo(
    () => pumpNames(state),
    [state.fuelPumpsByType, state.pmsPumps, state.agoPumps], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const week = useMemo(() => {
    const d = new Date(`${today}T12:00:00`);
    const days = Array.from({ length: 7 }, (_, i) =>
      localDateISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i)),
    );
    return coverOf(shifts, leave, staff, days, pumps);
  }, [today, shifts, leave, staff, pumps]);
  const twins = useMemo(() => {
    const out: string[] = [];
    staff.forEach((a, i) =>
      staff.slice(i + 1).forEach((b) => {
        if (alike("staff", a.name, b.name)) out.push(`${a.name}, ${b.name}`);
      }),
    );
    return out;
  }, [staff]);

  const comeIn = (s: Shift) => {
    changeShift(s.id, {
      status: "active",
      checkIn: new Date().toISOString(),
    });
    toastSuccess(`${s.employeeName} is here.`);
  };
  const who = (name: string, note: ReactNode) => (
    <button
      type="button"
      className="min-w-0 flex-1 basis-36 text-left"
      onClick={() => onPerson(name)}
    >
      <span className="block break-words text-sm font-medium text-gray-900 underline-offset-2 hover:underline dark:text-white">
        {name}
      </span>
      <span className="block text-xs text-gray-600 dark:text-gray-300">
        {note}
      </span>
    </button>
  );
  const line =
    "flex flex-wrap items-center gap-2 border-t border-gray-100 py-2 first:border-0 dark:border-gray-700";

  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Lane title="Here now" count={here.length} tone="border-emerald-500">
          {here.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Nobody has signed in.
            </p>
          ) : (
            <ul>
              {here.map((s) => (
                <li key={s.id} className={line}>
                  {who(
                    s.employeeName,
                    [
                      `since ${clock(s.checkIn)}, ${since(s.checkIn, now)}`,
                      s.pumpAssigned,
                      minutesLate(s) ? `${minutesLate(s)} min late` : "",
                    ]
                      .filter(Boolean)
                      .join(", "),
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    aria-label={`${s.employeeName} went home`}
                    onClick={() =>
                      changeShift(s.id, {
                        status: "completed",
                        checkOut: new Date().toISOString(),
                      })
                    }
                  >
                    <LogOut size={14} /> Out
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Lane>

        <Lane
          title="Should be here"
          count={late.length}
          tone={late.length ? "border-red-500" : undefined}
        >
          {late.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Everybody who is planned now has signed in.
            </p>
          ) : (
            <ul>
              {late.map((s) => (
                <li key={s.id} className={line}>
                  {who(
                    s.employeeName,
                    `from ${s.startTime}${s.pumpAssigned ? `, ${s.pumpAssigned}` : ""}`,
                  )}
                  {phoneOf(s.employeeName) && (
                    <a
                      className="btn btn-outline btn-sm"
                      href={`tel:${phoneOf(s.employeeName)}`}
                      aria-label={`Call ${s.employeeName}`}
                    >
                      <Phone size={14} />
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    aria-label={`${s.employeeName} came in`}
                    onClick={() => comeIn(s)}
                  >
                    <LogIn size={14} /> In
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    aria-label={`${s.employeeName} is absent`}
                    onClick={() => changeShift(s.id, { status: "absent" })}
                  >
                    <UserX size={14} /> Absent
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Lane>

        <Lane title="Later today" count={later.length}>
          {later.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">
              Nobody else is planned today.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => onRota()}
              >
                Plan shifts
              </button>
            </p>
          ) : (
            <ul>
              {later.map((s) => (
                <li key={s.id} className={line}>
                  {who(
                    s.employeeName,
                    `${s.startTime} to ${s.endTime}${s.pumpAssigned ? `, ${s.pumpAssigned}` : ""}`,
                  )}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    aria-label={`${s.employeeName} came in early`}
                    onClick={() => comeIn(s)}
                  >
                    <LogIn size={14} /> In
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Lane>
      </div>

      {(asks.length > 0 ||
        open.length > 0 ||
        old.length > 0 ||
        twins.length > 0) && (
        <Lane
          title="Waits for you"
          count={asks.length + open.length + old.length + twins.length}
          tone="border-amber-500"
        >
          <ul>
            {asks.map((r) => (
              <li key={r.id} className={line}>
                <CalendarDays size={16} className="shrink-0 text-amber-600" />
                {who(
                  r.employeeName,
                  `asks ${r.typeName}, ${r.startDate}${r.endDate && r.endDate !== r.startDate ? ` to ${r.endDate}` : ""}, ${r.days} ${r.days === 1 ? "day" : "days"}${r.reason ? `. ${r.reason}` : ""}`,
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  aria-label={`Allow the leave of ${r.employeeName}`}
                  onClick={() => {
                    const planned = decideLeave(r, "approved");
                    if (planned.length)
                      toastError(
                        `${r.employeeName} is planned on ${planned.join(", ")}. Find somebody else.`,
                      );
                    else toastSuccess("Leave allowed.");
                  }}
                >
                  <Check size={14} /> Allow
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Refuse the leave of ${r.employeeName}`}
                  onClick={() => decideLeave(r, "rejected")}
                >
                  <X size={14} /> Refuse
                </button>
              </li>
            ))}
            {open.map((s) => (
              <li key={s.id} className={line}>
                <AlarmClockOff size={16} className="shrink-0 text-amber-600" />
                {who(
                  s.employeeName,
                  `signed in on ${s.date} at ${clock(s.checkIn)} and never out`,
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() =>
                    changeShift(s.id, {
                      status: "completed",
                      checkOut: new Date(shiftSpan(s).to).toISOString(),
                    })
                  }
                >
                  <LogOut size={14} /> Went home at {s.endTime}
                </button>
              </li>
            ))}
            {old.slice(0, 8).map((s) => (
              <li key={s.id} className={line}>
                <UserX size={16} className="shrink-0 text-amber-600" />
                {who(
                  s.employeeName,
                  `${s.date}, ${s.startTime} to ${s.endTime}. Did they come?`,
                )}
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`${s.employeeName} worked on ${s.date}`}
                  onClick={() => changeShift(s.id, { status: "completed" })}
                >
                  Worked
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`${s.employeeName} was absent on ${s.date}`}
                  onClick={() => changeShift(s.id, { status: "absent" })}
                >
                  Absent
                </button>
              </li>
            ))}
            {old.length > 8 && (
              <li className={line}>
                <span className="flex-1 text-sm">
                  And {old.length - 8} more shifts without an answer.
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() =>
                    old.forEach((s) =>
                      changeShift(s.id, { status: "completed" }),
                    )
                  }
                >
                  All worked as planned
                </button>
              </li>
            )}
            {twins.map((t) => (
              <li key={t} className={line}>
                <SpellCheck size={16} className="shrink-0 text-amber-600" />
                <span className="min-w-0 flex-1 basis-36 text-sm text-gray-900 dark:text-white">
                  {t}: one person written in two ways?
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => navigateToTab("settings", { subTab: "names" })}
                >
                  Look at the names
                </button>
              </li>
            ))}
          </ul>
        </Lane>
      )}

      <Lane title="The next seven days">
        {staff.length === 0 ? (
          <Empty>Add the people who work here first.</Empty>
        ) : (
          <ol className="grid grid-cols-1 gap-2 sm:grid-cols-4 xl:grid-cols-7">
            {week.map((d) => {
              const none = !d.daytime && !d.night;
              return (
                <li
                  key={d.day}
                  className={`rounded-lg border p-2 text-sm ${none ? "border-red-500" : "border-gray-200 dark:border-gray-700"}`}
                >
                  <p className="font-semibold text-gray-900 dark:text-white">
                    {new Date(`${d.day}T12:00:00`).toLocaleDateString("en-GB", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    })}
                  </p>
                  {none ? (
                    <p className="text-red-700 dark:text-red-400">
                      Nobody planned
                    </p>
                  ) : (
                    <p className="text-gray-700 dark:text-gray-200">
                      {d.daytime} by day, {d.night} at night
                    </p>
                  )}
                  {d.openPumps.length > 0 && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      Without a person: {d.openPumps.join(", ")}
                    </p>
                  )}
                  {d.away.length > 0 && (
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Away: {d.away.join(", ")}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </Lane>
      {away.length > 0 && (
        <p className="text-sm text-gray-700 dark:text-gray-200">
          On leave today: {away.map((m) => m.name).join(", ")}.
        </p>
      )}
    </div>
  );
}
