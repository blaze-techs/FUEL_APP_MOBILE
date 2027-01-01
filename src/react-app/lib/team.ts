/**
 * The staff of a station: one list of people, their shifts, their leave and
 * what they sold. Team Manager, Payroll and the phone all read it from here.
 *
 * Payroll and the shift plan each kept their own list of workers, so a worker
 * added in one was missing in the other.
 */
import { groupKey, rightName, sameName } from "@/react-app/lib/names";
import { localDateISO } from "@/react-app/lib/dates";
import { shiftPumpsByFuel } from "@/react-app/lib/shift-totals";

// ---- People ----------------------------------------------------------------

/** An entry of `shift_employees`. */
export interface Worker {
  id: string;
  name: string;
  phone: string;
  role: string;
  hourlyRate: number;
  status: "active" | "on_leave" | "suspended";
  joinDate: string;
  email?: string;
  /** Their entry in Payroll, when the names are not the same. */
  payrollId?: string;
  emergency?: string;
  notes?: string;
}
export interface StaffMember {
  key: string;
  name: string;
  phone: string;
  email: string;
  role: string;
  status: Worker["status"];
  joined: string;
  worker?: Worker;
  /** Id of the Payroll entry. */
  payrollId?: string;
}

const text = (v: unknown) => String(v ?? "").trim();
const list = (v: unknown): any[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : [];

export const payrollName = (e: any): string =>
  text(
    e?.full_name ||
      e?.fullName ||
      e?.name ||
      `${text(e?.first_name || e?.firstName)} ${text(e?.last_name || e?.lastName)}`,
  );
export const payrollKey = (e: any): string =>
  text(e?.employeeId || e?.employee_id || e?.id || payrollName(e));

export function fullWorker(w: any): Worker {
  return {
    ...w,
    id: text(w?.id) || `emp_${text(w?.name)}`,
    name: text(w?.name),
    phone: text(w?.phone),
    role: text(w?.role),
    hourlyRate: Math.max(0, Number(w?.hourlyRate) || 0),
    status: ["active", "on_leave", "suspended"].includes(w?.status)
      ? w.status
      : "active",
    joinDate: text(w?.joinDate),
  };
}

export function joinStaff(workers: unknown, payroll: unknown): StaffMember[] {
  const paid = list(payroll)
    .map((e) => ({ e, name: payrollName(e), id: payrollKey(e) }))
    .filter((p) => p.name);
  const used = new Set<string>();
  const out: StaffMember[] = list(workers)
    .map(fullWorker)
    .filter((w) => w.name)
    .map((w) => {
      const p = paid.find(
        (x) =>
          !used.has(x.id) &&
          (w.payrollId
            ? x.id === w.payrollId
            : sameName("staff", x.name, w.name)),
      );
      if (p) used.add(p.id);
      return {
        key: w.id,
        name: w.name,
        phone: w.phone || text(p?.e.phone),
        email: text(w.email) || text(p?.e.email),
        role: w.role || text(p?.e.role),
        status: w.status,
        joined: w.joinDate || text(p?.e.employmentDate || p?.e.employment_date),
        worker: w,
        payrollId: p?.id,
      };
    });
  for (const p of paid)
    if (!used.has(p.id))
      out.push({
        key: `pay:${p.id}`,
        name: p.name,
        phone: text(p.e.phone),
        email: text(p.e.email),
        role: text(p.e.role),
        status: "active",
        joined: text(p.e.employmentDate || p.e.employment_date),
        payrollId: p.id,
      });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ---- Shifts ----------------------------------------------------------------

/** An entry of `shift_data`. */
export interface Shift {
  id: string;
  employeeName: string;
  role: string;
  date: string;
  startTime: string;
  endTime: string;
  shiftType: "morning" | "afternoon" | "day" | "night" | "custom";
  pumpAssigned: string;
  status: "scheduled" | "active" | "completed" | "absent";
  notes: string;
  checkIn?: string;
  checkOut?: string;
}
export const SHIFT_TIMES = {
  day: { label: "Day", start: "06:00", end: "18:00" },
  night: { label: "Night", start: "18:00", end: "06:00" },
  morning: { label: "Morning", start: "06:00", end: "14:00" },
  afternoon: { label: "Afternoon", start: "14:00", end: "22:00" },
  custom: { label: "Other times", start: "08:00", end: "17:00" },
} as const;

export function fullShift(s: any): Shift {
  return {
    ...s,
    id: text(s?.id),
    employeeName: text(s?.employeeName),
    role: text(s?.role),
    date: text(s?.date),
    startTime: text(s?.startTime),
    endTime: text(s?.endTime),
    shiftType: s?.shiftType in SHIFT_TIMES ? s.shiftType : "custom",
    pumpAssigned: text(s?.pumpAssigned),
    status: ["scheduled", "active", "completed", "absent"].includes(s?.status)
      ? s.status
      : "scheduled",
    notes: text(s?.notes),
  };
}

const at = (date: string, time: string): number =>
  new Date(
    `${date}T${/^\d{2}:\d{2}$/.test(time) ? time : "00:00"}:00`,
  ).getTime();
/** From and to, in milliseconds. A shift that ends before it starts goes past midnight. */
export function shiftSpan(s: Pick<Shift, "date" | "startTime" | "endTime">) {
  const from = at(s.date, s.startTime);
  let to = at(s.date, s.endTime);
  if (to <= from) {
    const d = new Date(to);
    d.setDate(d.getDate() + 1);
    to = d.getTime();
  }
  return { from, to };
}
export const plannedHours = (s: Shift) => {
  const { from, to } = shiftSpan(s);
  return Number.isFinite(to - from) ? (to - from) / 3_600_000 : 0;
};
/** From the clock when they signed in and out, else as planned; none when absent. */
export function workedHours(s: Shift): number {
  if (s.status === "absent" || s.status === "scheduled") return 0;
  if (s.checkIn && s.checkOut) {
    const h =
      (new Date(s.checkOut).getTime() - new Date(s.checkIn).getTime()) /
      3_600_000;
    // A sign-out forgotten for days is not three days of work.
    return h > 0 ? Math.min(h, 24) : 0;
  }
  return s.status === "completed" ? plannedHours(s) : 0;
}
/** Minutes late, after ten minutes of grace. */
export function minutesLate(s: Shift): number {
  if (!s.checkIn) return 0;
  const late = (new Date(s.checkIn).getTime() - shiftSpan(s).from) / 60_000;
  return late > 10 && late < 12 * 60 ? Math.round(late) : 0;
}

// ---- Leave -----------------------------------------------------------------

export interface LeaveType {
  id: string;
  name: string;
  entitlementDays: number;
  allowCarryover: boolean;
  createdAt: string;
  stationId: string;
  /** Which days count: every day, not Sundays, or Monday to Friday. */
  counts?: "all" | "no-sunday" | "weekdays";
}
export interface LeaveRequest {
  id: string;
  employeeName: string;
  employeeId: string;
  typeId: string;
  typeName: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  reviewedBy: string;
  reviewedAt: string;
  createdAt: string;
  stationId: string;
}

/** Kenya's Employment Act 2007, sections 28 to 30: the least a worker gets. */
export const LEAVE_BY_LAW: Record<
  string,
  Array<
    Pick<LeaveType, "name" | "entitlementDays" | "allowCarryover" | "counts">
  >
> = {
  KE: [
    {
      name: "Annual leave",
      entitlementDays: 21,
      allowCarryover: true,
      counts: "no-sunday",
    },
    {
      name: "Sick leave",
      entitlementDays: 14,
      allowCarryover: false,
      counts: "all",
    },
    {
      name: "Maternity leave",
      entitlementDays: 90,
      allowCarryover: false,
      counts: "all",
    },
    {
      name: "Paternity leave",
      entitlementDays: 14,
      allowCarryover: false,
      counts: "all",
    },
  ],
};
export function startingLeaveTypes(country: string): LeaveType[] {
  return (LEAVE_BY_LAW[country] || LEAVE_BY_LAW.KE).map((t, i) => ({
    ...t,
    id: `lt_law_${i}`,
    createdAt: "",
    stationId: "default",
  }));
}

export function leaveDays(
  from: string,
  to: string,
  counts: LeaveType["counts"] = "all",
): number {
  if (!from || !to || to < from) return 0;
  const d = new Date(`${from}T12:00:00`);
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const day = localDateISO(d);
    if (day > to) break;
    const w = d.getDay();
    if (
      counts === "all" ||
      (counts === "no-sunday" ? w !== 0 : w !== 0 && w !== 6)
    )
      n++;
    d.setDate(d.getDate() + 1);
  }
  return n;
}
const overlaps = (a1: string, a2: string, b1: string, b2: string) =>
  a1 <= b2 && b1 <= a2;
export const onLeave = (leave: LeaveRequest[], name: string, day: string) =>
  leave.find(
    (l) =>
      l.status === "approved" &&
      sameName("staff", l.employeeName, name) &&
      l.startDate <= day &&
      (l.endDate || l.startDate) >= day,
  );
/** Another request of the same person over the same days. */
export const clashingLeave = (
  leave: LeaveRequest[],
  r: Partial<LeaveRequest>,
) =>
  leave.find(
    (l) =>
      l.id !== r.id &&
      (l.status === "approved" || l.status === "pending") &&
      sameName("staff", l.employeeName, r.employeeName) &&
      overlaps(
        l.startDate,
        l.endDate || l.startDate,
        r.startDate || "",
        r.endDate || r.startDate || "",
      ),
  );
/** Days taken and waiting of one kind in a year. */
export function leaveUsed(
  leave: LeaveRequest[],
  name: string,
  typeId: string,
  typeName: string,
  year: string,
) {
  const mine = leave.filter(
    (l) =>
      sameName("staff", l.employeeName, name) &&
      (l.typeId === typeId || l.typeName === typeName) &&
      l.startDate.startsWith(year),
  );
  const sum = (s: LeaveRequest["status"]) =>
    mine
      .filter((l) => l.status === s)
      .reduce((t, l) => t + (Number(l.days) || 0), 0);
  return { taken: sum("approved"), waiting: sum("pending") };
}

/** Why a shift cannot be planned, or "". */
export function shiftProblem(
  s: Omit<Shift, "id"> & { id?: string },
  shifts: Shift[],
  leave: LeaveRequest[],
): string {
  const away = onLeave(leave, s.employeeName, s.date);
  if (away) return `${s.employeeName} is on leave until ${away.endDate}.`;
  const a = shiftSpan(s);
  const twice = shifts.find((x) => {
    if (
      x.id === s.id ||
      x.status === "absent" ||
      !sameName("staff", x.employeeName, s.employeeName)
    )
      return false;
    const b = shiftSpan(x);
    return a.from < b.to && b.from < a.to;
  });
  if (twice)
    return `${s.employeeName} already works ${twice.startTime} to ${twice.endTime} on ${twice.date}.`;
  return "";
}

// ---- What each of them did -------------------------------------------------

export interface WorkerResult {
  name: string;
  planned: number;
  worked: number;
  absent: number;
  late: number;
  hours: number;
  litres: number;
  amount: number;
}

const samePump = (said: string, pump: any): boolean => {
  const norm = (v: unknown) =>
    text(v)
      .toLowerCase()
      .replace(/pump|nozzle|no\.?|[^a-z0-9]/g, "");
  const s = norm(said);
  return (
    !!s && [pump?.id, pump?.name, pump?.nozzleNo].some((v) => norm(v) === s)
  );
};

/**
 * From the shift plan and the saved sales: a worker on a pump gets what that
 * pump sold in that shift. Two on the same pump share it.
 */
export function workerResults(
  shifts: Shift[],
  history: Record<string, any> | undefined,
  from: string,
  to: string,
): WorkerResult[] {
  const by = new Map<string, WorkerResult>();
  const inTime = shifts.filter((s) => s.date >= from && s.date <= to);
  for (const s of inTime) {
    if (!s.employeeName) continue;
    const r =
      by.get(groupKey("staff", s.employeeName)) ??
      ({
        name: rightName("staff", s.employeeName),
        planned: 0,
        worked: 0,
        absent: 0,
        late: 0,
        hours: 0,
        litres: 0,
        amount: 0,
      } satisfies WorkerResult);
    by.set(groupKey("staff", s.employeeName), r);
    r.planned += 1;
    if (s.status === "absent") {
      r.absent += 1;
      continue;
    }
    if (s.status !== "scheduled") r.worked += 1;
    if (minutesLate(s)) r.late += 1;
    r.hours += workedHours(s);
    if (!s.pumpAssigned || /^any$/i.test(s.pumpAssigned)) continue;
    const night = s.shiftType === "night" || s.startTime >= "17:00";
    const entry = history?.[`${s.date}_${night ? "Night" : "Day"}`];
    if (!entry) continue;
    const mates = inTime.filter(
      (x) =>
        x.date === s.date &&
        x.pumpAssigned === s.pumpAssigned &&
        x.status !== "absent" &&
        (x.shiftType === "night" || x.startTime >= "17:00") === night,
    ).length;
    for (const pumps of Object.values(shiftPumpsByFuel(entry)))
      for (const p of pumps as any[])
        if (s.pumpAssigned.split(",").some((n) => samePump(n, p))) {
          r.litres += (Number(p.salesL) || 0) / mates;
          r.amount += (Number(p.salesKsh) || 0) / mates;
        }
  }
  return [...by.values()].sort(
    (a, b) => b.amount - a.amount || a.name.localeCompare(b.name),
  );
}

// ---- Today, and who covers what -------------------------------------------

const isNight = (s: Pick<Shift, "shiftType" | "startTime">) =>
  s.shiftType === "night" || s.startTime >= "17:00";

export interface DayCover {
  day: string;
  daytime: number;
  night: number;
  /** Names of people away. */
  away: string[];
  /** Pumps that somebody had in these weeks, without a person on this day. */
  openPumps: string[];
}
export function coverOf(
  shifts: Shift[],
  leave: LeaveRequest[],
  staff: StaffMember[],
  days: string[],
  pumps: string[],
): DayCover[] {
  const used = pumps.filter((p) =>
    shifts.some((s) => s.pumpAssigned.split(",").some((x) => x.trim() === p)),
  );
  return days.map((day) => {
    const on = shifts.filter((s) => s.date === day && s.status !== "absent");
    return {
      day,
      daytime: on.filter((s) => !isNight(s)).length,
      night: on.filter(isNight).length,
      away: staff.filter((m) => onLeave(leave, m.name, day)).map((m) => m.name),
      openPumps: on.length
        ? used.filter(
            (p) =>
              !on.some((s) =>
                s.pumpAssigned.split(",").some((x) => x.trim() === p),
              ),
          )
        : [],
    };
  });
}

/** Signed in and never out: the planned end was hours ago. */
export const forgotten = (shifts: Shift[], now = Date.now()): Shift[] =>
  shifts.filter(
    (s) => s.status === "active" && now - shiftSpan(s).to > 3 * 3_600_000,
  );
/** Should be here, and did not sign in: ten minutes of grace. */
export const missing = (shifts: Shift[], now = Date.now()): Shift[] =>
  shifts.filter((s) => {
    const { from, to } = shiftSpan(s);
    return s.status === "scheduled" && now - from > 600_000 && now < to;
  });
/** Planned, over, and nobody said whether they came. */
export const unanswered = (shifts: Shift[], now = Date.now()): Shift[] =>
  shifts.filter(
    (s) =>
      s.status === "scheduled" &&
      shiftSpan(s).to < now &&
      now - shiftSpan(s).to < 14 * 86_400_000,
  );
