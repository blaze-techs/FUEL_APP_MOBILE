/* The shift plan of a week: who works when and on which pump, signing in and
 * out, and last week again with one press. Kept in `shift_data`. */
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  LogIn,
  LogOut,
  Plus,
  Trash2,
  UserX,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Empty, Field, inputClass, Stat } from "@/react-app/components/ui/Bits";
import { useFuel } from "@/react-app/context/FuelContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import type { useStaff } from "@/react-app/hooks/useStaff";
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { Board } from "@/react-app/components/team/RotaBoard";
import { weekOf } from "@/react-app/lib/projects";
import { shiftPumpsByFuel } from "@/react-app/lib/shift-totals";
import {
  minutesLate,
  plannedHours,
  SHIFT_TIMES,
  shiftProblem,
  workedHours,
  type Shift,
} from "@/react-app/lib/team";
import { toastError, toastSuccess, toastWarning } from "@/react-app/lib/toast";

const STATUS: Record<Shift["status"], [string, string]> = {
  scheduled: ["Planned", "bg-gray-200 text-gray-900"],
  active: ["At work", "bg-emerald-100 text-emerald-900"],
  completed: ["Done", "bg-blue-100 text-blue-900"],
  absent: ["Absent", "bg-red-100 text-red-900"],
};
const newId = () =>
  `shift_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDateISO(d);
};
const dayName = (d: string, long = false) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
    weekday: long ? "long" : "short",
    day: "numeric",
    month: "short",
  });

interface Plan {
  who: string;
  type: Shift["shiftType"];
  start: string;
  end: string;
  pump: string;
  days: string[];
  notes: string;
}

export default function RotaView({
  book,
  startWith,
}: {
  book: ReturnType<typeof useStaff>;
  startWith?: string;
}) {
  const { staff, shifts, setShifts, leave, saveWorker } = book;
  const { state } = useFuel();
  const { data: handovers, setData: setHandovers } = useCloudKV<
    Array<{
      id: string;
      note: string;
      fromShift: string;
      toShift: string;
      acknowledged: boolean;
    }>
  >("shift_handovers", book.stationId, []);
  const today = todayLocalISO();
  const [day, setDay] = useState(today);
  const week = weekOf(day);
  const blank = (d = day): Plan => ({
    who: startWith || "",
    type: "day",
    start: SHIFT_TIMES.day.start,
    end: SHIFT_TIMES.day.end,
    pump: "",
    days: [d < today ? today : d],
    notes: "",
  });
  const [plan, setPlan] = useState<Plan | null>(startWith ? blank() : null);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"board" | "days">("board");
  const [chosen, setChosen] = useState("");

  const pumps = useMemo(
    () =>
      [
        ...new Set(
          Object.values(shiftPumpsByFuel(state as any)).flatMap((l) =>
            (l as any[]).map((p) => String(p?.name || p?.id || "")),
          ),
        ),
      ].filter(Boolean),
    [state.fuelPumpsByType, state.pmsPumps, state.agoPumps], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const inWeek = shifts.filter((s) => week.includes(s.date));
  const ofDay = (d: string) =>
    shifts
      .filter((s) => s.date === d)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const change = (id: string, d: Partial<Shift>) =>
    setShifts((l) =>
      (l || []).map((s) => (s.id === id ? ({ ...s, ...d } as Shift) : s)),
    );

  const save = () => {
    if (!plan) return;
    if (!plan.who) return toastError("Choose who works.");
    if (!plan.days.length) return toastError("Choose at least one day.");
    const person = staff.find((m) => m.name === plan.who);
    const made: Shift[] = [];
    const wrong: string[] = [];
    for (const d of plan.days) {
      const s = {
        employeeName: plan.who,
        role: person?.role || "",
        date: d,
        startTime: plan.start,
        endTime: plan.end,
        shiftType: plan.type,
        pumpAssigned: plan.pump,
        status: "scheduled" as const,
        notes: plan.notes.trim(),
      };
      const why = shiftProblem(s, [...shifts, ...made], leave);
      if (why) wrong.push(why);
      else made.push({ ...s, id: newId() });
    }
    if (made.length) {
      setShifts((l) => [...made, ...(l || [])]);
      // Commissions and the nozzle report read the workers from this list.
      if (person && !person.worker) saveWorker(person, {});
      toastSuccess(
        `${made.length} ${made.length === 1 ? "shift" : "shifts"} planned.`,
      );
    }
    if (wrong.length) toastError([...new Set(wrong)].join(" "));
    else setPlan(null);
  };

  const copyWeek = () => {
    const made: Shift[] = [];
    let left = 0;
    for (const d of week) {
      if (d < today) continue;
      for (const s of ofDay(addDays(d, -7))) {
        const next = {
          ...s,
          id: newId(),
          date: d,
          status: "scheduled" as const,
          checkIn: undefined,
          checkOut: undefined,
        };
        if (shiftProblem(next, [...shifts, ...made], leave)) left++;
        else made.push(next);
      }
    }
    if (!made.length)
      return toastWarning("Nothing to copy from the week before.");
    setShifts((l) => [...made, ...(l || [])]);
    toastSuccess(
      `${made.length} shifts copied${left ? `, ${left} left out: on leave, or planned already` : ""}.`,
    );
  };

  const names = [...new Set(inWeek.map((s) => s.employeeName))].sort();
  const open = (handovers || []).filter((h) => h && !h.acknowledged);

  const shiftCard = (s: Shift) => (
    <div
      key={s.id}
      className="rounded-lg border border-gray-200 p-2 text-sm dark:border-gray-700"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-medium">{s.employeeName}</span>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[s.status][1]}`}
        >
          {STATUS[s.status][0]}
        </span>
      </div>
      <p className="text-gray-600 dark:text-gray-300">
        {[
          `${s.startTime} to ${s.endTime}`,
          s.pumpAssigned,
          minutesLate(s) ? `${minutesLate(s)} min late` : "",
          s.status === "completed" && `${workedHours(s).toFixed(1)} h`,
          s.notes,
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      <div className="flex flex-wrap gap-1 pt-1">
        {s.status === "scheduled" && s.date <= today && (
          <>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              aria-label={`${s.employeeName} ${s.date === today ? "came in" : "worked as planned"}`}
              onClick={() =>
                change(
                  s.id,
                  s.date === today
                    ? {
                        status: "active",
                        checkIn: new Date().toISOString(),
                      }
                    : { status: "completed" },
                )
              }
            >
              <LogIn size={14} /> {s.date === today ? "In" : "Worked"}
            </button>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              aria-label={`${s.employeeName} is absent on ${s.date}`}
              onClick={() => change(s.id, { status: "absent" })}
            >
              <UserX size={14} /> Absent
            </button>
          </>
        )}
        {s.status === "active" && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            aria-label={`${s.employeeName} went home`}
            onClick={() =>
              change(s.id, {
                status: "completed",
                checkOut: new Date().toISOString(),
              })
            }
          >
            <LogOut size={14} /> Out
          </button>
        )}
        {s.status === "absent" && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => change(s.id, { status: "scheduled" })}
          >
            Not absent
          </button>
        )}
        {s.status === "scheduled" && (
          <button
            type="button"
            className="p-1.5 text-red-600"
            aria-label={`Delete the shift of ${s.employeeName} on ${s.date}`}
            onClick={() =>
              setShifts((l) => (l || []).filter((x) => x.id !== s.id))
            }
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="At work now"
          value={shifts.filter((s) => s.status === "active").length}
          tone="good"
        />
        <Stat label="Planned today" value={ofDay(today).length} />
        <Stat
          label="Hours this week"
          value={inWeek
            .filter((s) => s.status !== "absent")
            .reduce((t, s) => t + plannedHours(s), 0)
            .toFixed(0)}
        />
        <Stat
          label="Absent this week"
          value={inWeek.filter((s) => s.status === "absent").length}
          tone={inWeek.some((s) => s.status === "absent") ? "warn" : "plain"}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="p-2"
          aria-label="Week before"
          onClick={() => setDay(addDays(day, -7))}
        >
          <ChevronLeft size={20} />
        </button>
        <span className="font-semibold">
          {dayName(week[0])} to {dayName(week[6])}
        </span>
        <button
          type="button"
          className="p-2"
          aria-label="Week after"
          onClick={() => setDay(addDays(day, 7))}
        >
          <ChevronRight size={20} />
        </button>
        {!week.includes(today) && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => setDay(today)}
          >
            This week
          </button>
        )}
        <span className="flex-1" />
        <button type="button" className="btn btn-outline" onClick={copyWeek}>
          <Copy size={16} /> Copy the week before
        </button>
        <button
          type="button"
          className="btn btn-outline"
          disabled={!inWeek.length}
          onClick={() =>
            downloadCsv(`shifts-${week[0]}.csv`, [
              [
                "Day",
                "Who",
                "Shift",
                "From",
                "To",
                "Pump",
                "Status",
                "In",
                "Out",
                "Hours",
                "Minutes late",
                "Note",
              ],
              ...inWeek
                .sort((a, b) =>
                  `${a.date}${a.startTime}`.localeCompare(
                    `${b.date}${b.startTime}`,
                  ),
                )
                .map((s) => [
                  s.date,
                  s.employeeName,
                  SHIFT_TIMES[s.shiftType].label,
                  s.startTime,
                  s.endTime,
                  s.pumpAssigned,
                  STATUS[s.status][0],
                  s.checkIn
                    ? new Date(s.checkIn).toLocaleTimeString("en-GB")
                    : "",
                  s.checkOut
                    ? new Date(s.checkOut).toLocaleTimeString("en-GB")
                    : "",
                  workedHours(s).toFixed(2),
                  minutesLate(s) || "",
                  s.notes,
                ]),
            ])
          }
        >
          <Download size={16} /> CSV
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setPlan(plan ? null : blank())}
        >
          <Plus size={16} /> Plan shifts
        </button>
      </div>

      {plan && (
        <form
          className="card space-y-3"
          aria-label="Plan shifts"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Who works">
              <select
                className={inputClass}
                value={plan.who}
                onChange={(e) => setPlan({ ...plan, who: e.target.value })}
              >
                <option value="">Choose</option>
                {staff
                  .filter((m) => m.status !== "suspended")
                  .map((m) => (
                    <option key={m.key} value={m.name}>
                      {m.name}
                      {m.role ? `, ${m.role}` : ""}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Shift">
              <select
                className={inputClass}
                value={plan.type}
                onChange={(e) => {
                  const type = e.target.value as Shift["shiftType"];
                  setPlan({
                    ...plan,
                    type,
                    start: SHIFT_TIMES[type].start,
                    end: SHIFT_TIMES[type].end,
                  });
                }}
              >
                {Object.entries(SHIFT_TIMES).map(([id, t]) => (
                  <option key={id} value={id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Pump"
              hint="The sales of this pump count for this person."
            >
              <input
                className={inputClass}
                list="rota-pumps"
                placeholder="Any"
                value={plan.pump}
                onChange={(e) => setPlan({ ...plan, pump: e.target.value })}
              />
              <datalist id="rota-pumps">
                {pumps.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Field>
            <Field label="From">
              <input
                type="time"
                className={inputClass}
                value={plan.start}
                onChange={(e) => setPlan({ ...plan, start: e.target.value })}
              />
            </Field>
            <Field label="To">
              <input
                type="time"
                className={inputClass}
                value={plan.end}
                onChange={(e) => setPlan({ ...plan, end: e.target.value })}
              />
            </Field>
            <Field label="Note">
              <input
                className={inputClass}
                value={plan.notes}
                onChange={(e) => setPlan({ ...plan, notes: e.target.value })}
              />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Days</legend>
            <div className="flex flex-wrap gap-2">
              {[...new Set([...plan.days, ...week.filter((d) => d >= today)])]
                .sort()
                .map((d) => (
                  <label
                    key={d}
                    className="flex items-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600"
                  >
                    <input
                      type="checkbox"
                      checked={plan.days.includes(d)}
                      onChange={() =>
                        setPlan({
                          ...plan,
                          days: plan.days.includes(d)
                            ? plan.days.filter((x) => x !== d)
                            : [...plan.days, d],
                        })
                      }
                    />
                    {dayName(d)}
                  </label>
                ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save shifts
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setPlan(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div
        role="group"
        aria-label="How to show the week"
        className="hidden gap-1 md:flex"
      >
        {(
          [
            ["board", "By person"],
            ["days", "By day"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            className={`min-h-9 rounded-lg px-3 text-sm ${mode === id ? "bg-gray-200 font-semibold text-gray-900 dark:bg-gray-700 dark:text-white" : "text-gray-700 dark:text-gray-200"}`}
            onClick={() => setMode(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === "board" && (
        <Board
          book={book}
          week={week}
          today={today}
          onPlan={(who, d) => setPlan({ ...blank(d), who })}
          onOpen={setChosen}
        />
      )}
      {chosen && shifts.some((s) => s.id === chosen) && (
        <div className="card hidden md:block">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold">
              {dayName(shifts.find((s) => s.id === chosen)!.date, true)}
            </h3>
            <button
              type="button"
              className="p-2"
              aria-label="Close the shift"
              onClick={() => setChosen("")}
            >
              <X size={16} />
            </button>
          </div>
          {shiftCard(shifts.find((s) => s.id === chosen)!)}
        </div>
      )}
      <div
        className={`grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4 ${mode === "board" ? "md:hidden" : ""}`}
      >
        {week.map((d) => {
          const mine = ofDay(d);
          return (
            <section
              key={d}
              aria-label={dayName(d, true)}
              className={`card space-y-2 ${d === today ? "!border-amber-500" : ""}`}
            >
              <h3 className="flex items-center justify-between text-sm font-semibold">
                {dayName(d, true)}
                {d >= today && (
                  <button
                    type="button"
                    className="p-1"
                    aria-label={`Plan a shift on ${dayName(d)}`}
                    onClick={() => setPlan(blank(d))}
                  >
                    <Plus size={16} />
                  </button>
                )}
              </h3>
              {mine.length === 0 ? (
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Nobody
                </p>
              ) : (
                mine.map(shiftCard)
              )}
            </section>
          );
        })}
      </div>

      {names.length > 0 && (
        <div
          className={`card overflow-x-auto ${mode === "board" ? "md:hidden" : ""}`}
        >
          <table className="w-full min-w-[40rem] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className="p-2 text-left">Hours planned</th>
                {week.map((d) => (
                  <th key={d} className="p-2 text-right">
                    {dayName(d)}
                  </th>
                ))}
                <th className="p-2 text-right">Week</th>
              </tr>
            </thead>
            <tbody>
              {names.map((n) => {
                const mine = inWeek.filter(
                  (s) => s.employeeName === n && s.status !== "absent",
                );
                const sum = mine.reduce((t, s) => t + plannedHours(s), 0);
                return (
                  <tr
                    key={n}
                    className="border-b border-gray-100 dark:border-gray-700"
                  >
                    <td className="p-2">{n}</td>
                    {week.map((d) => {
                      const h = mine
                        .filter((s) => s.date === d)
                        .reduce((t, s) => t + plannedHours(s), 0);
                      return (
                        <td key={d} className="p-2 text-right">
                          {h ? h.toFixed(1) : ""}
                        </td>
                      );
                    })}
                    <td
                      className={`p-2 text-right font-bold ${sum > 52 ? "text-red-700 dark:text-red-400" : ""}`}
                    >
                      {sum.toFixed(1)}
                      {sum > 52 && (
                        <span className="sr-only"> more than 52 hours</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="p-2 text-xs text-gray-600 dark:text-gray-300">
            Red: more than 52 hours in the week, the usual most in Kenya.
          </p>
        </div>
      )}

      <section className="card space-y-3">
        <h3 className="font-semibold">Notes for the next shift</h3>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            const on = shifts.find((s) => s.status === "active");
            setHandovers((l) => [
              ...(l || []),
              {
                id: `ho_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                note: note.trim(),
                fromShift: on ? SHIFT_TIMES[on.shiftType].label : "",
                toShift: "",
                acknowledged: false,
              },
            ]);
            setNote("");
          }}
        >
          <input
            aria-label="Note for the next shift"
            className={`${inputClass} min-w-[12rem] flex-1`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button type="submit" className="btn btn-outline">
            Leave note
          </button>
        </form>
        {open.length === 0 ? (
          <Empty>Nothing open.</Empty>
        ) : (
          <ul className="space-y-2">
            {open.map((h) => (
              <li key={h.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={false}
                    onChange={() =>
                      setHandovers((l) =>
                        (l || []).map((x) =>
                          x.id === h.id ? { ...x, acknowledged: true } : x,
                        ),
                      )
                    }
                  />
                  {h.note}
                  {h.fromShift && (
                    <span className="text-gray-600 dark:text-gray-300">
                      , from {h.fromShift}
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
