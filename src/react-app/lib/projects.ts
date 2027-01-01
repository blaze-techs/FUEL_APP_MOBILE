/** Projects and the hours worked on them: totals, costs and timers. */
import { localDateISO, todayLocalISO } from "@/react-app/lib/dates";

export type ProjectStatus = "planned" | "in_progress" | "on_hold" | "completed";
export type Priority = "low" | "medium" | "high" | "urgent";
export const STATUS: Record<ProjectStatus, string> = {
  planned: "Planned",
  in_progress: "In progress",
  on_hold: "On hold",
  completed: "Done",
};
export const PRIORITY: Record<Priority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export interface Task {
  id: string;
  title: string;
  done: boolean;
  who?: string;
}
export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  priority: Priority;
  budget: number;
  customerId: string;
  customerName: string;
  team: string[];
  startDate: string;
  dueDate: string;
  estimatedHours: number;
  notes: string;
  createdAt: string;
  stationId: string;
  /** Price of an hour for the customer. */
  rate?: number;
  tasks?: Task[];
}
export interface TimeEntry {
  id: string;
  projectId: string;
  projectName: string;
  date: string;
  hours: number;
  note: string;
  billable: boolean;
  status: "running" | "stopped";
  startedAt?: string;
  accumulatedMs?: number;
  createdAt: string;
  stationId: string;
  person?: string;
  /** Put on an invoice already. */
  invoiced?: boolean;
}

const num = (v: unknown) => Math.max(0, Number(v) || 0);
const id = (p: string) =>
  `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export function fullProject(p: any): Project {
  return {
    ...p,
    id: p?.id || id("proj"),
    name: p?.name || "",
    description: p?.description || "",
    status: p?.status in STATUS ? p.status : "planned",
    priority: p?.priority in PRIORITY ? p.priority : "medium",
    budget: num(p?.budget),
    customerId: p?.customerId || "",
    customerName: p?.customerName || "",
    team: Array.isArray(p?.team) ? p.team.filter(Boolean).map(String) : [],
    startDate: p?.startDate || todayLocalISO(),
    dueDate: p?.dueDate || "",
    estimatedHours: num(p?.estimatedHours),
    notes: p?.notes || "",
    createdAt: p?.createdAt || new Date().toISOString(),
    stationId: p?.stationId || "default",
    rate: num(p?.rate),
    tasks: Array.isArray(p?.tasks) ? p.tasks : [],
  };
}
export function fullEntry(t: any): TimeEntry {
  return {
    ...t,
    id: t?.id || id("tm"),
    projectId: t?.projectId || "",
    projectName: t?.projectName || "",
    date: t?.date || todayLocalISO(),
    hours: num(t?.hours),
    note: t?.note || "",
    billable: t?.billable !== false,
    status: t?.status === "running" && t?.startedAt ? "running" : "stopped",
    createdAt: t?.createdAt || new Date().toISOString(),
    stationId: t?.stationId || "default",
  };
}

/** A forgotten timer stops counting: nobody works more than this at once. */
export const LONGEST_TIMER_HOURS = 16;

/** Hours of an entry; a running one counts up to now. */
export function hoursOf(t: TimeEntry, now = Date.now()): number {
  const before = num(t.accumulatedMs) / 3_600_000;
  if (t.status !== "running" || !t.startedAt) return t.hours;
  const since = (now - new Date(t.startedAt).getTime()) / 3_600_000;
  return (
    t.hours + before + Math.min(LONGEST_TIMER_HOURS, Math.max(0, since || 0))
  );
}
/** The entry as it is kept when its timer is stopped. */
export function stopped(t: TimeEntry, now = Date.now()): TimeEntry {
  return {
    ...t,
    status: "stopped",
    hours: Math.round(hoursOf(t, now) * 100) / 100,
    startedAt: undefined,
    accumulatedMs: undefined,
  };
}

export function projectTotals(
  p: Project,
  entries: TimeEntry[],
  spent: Array<{ amount: number; reference?: string; description: string }>,
  now = Date.now(),
) {
  const mine = entries.filter((t) => t.projectId === p.id);
  const hours = mine.reduce((s, t) => s + hoursOf(t, now), 0);
  const billable = mine
    .filter((t) => t.billable)
    .reduce((s, t) => s + hoursOf(t, now), 0);
  const unbilled = mine
    .filter((t) => t.billable && !t.invoiced && t.status === "stopped")
    .reduce((s, t) => s + t.hours, 0);
  const cost = spent
    .filter((e) => e.reference === p.id)
    .reduce((s, e) => s + e.amount, 0);
  const tasks = p.tasks || [];
  const done = tasks.filter((t) => t.done).length;
  return {
    hours,
    billable,
    unbilled,
    worth: billable * (p.rate || 0),
    cost,
    left: p.budget ? p.budget - cost : 0,
    /** By tasks when there are any, else by hours. */
    progress:
      p.status === "completed"
        ? 100
        : tasks.length
          ? Math.round((done / tasks.length) * 100)
          : p.estimatedHours
            ? Math.min(99, Math.round((hours / p.estimatedHours) * 100))
            : 0,
    late:
      p.status !== "completed" && !!p.dueDate && p.dueDate < todayLocalISO(),
  };
}

/** Monday to Sunday of the week of a day. */
export function weekOf(day: string): string[] {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(d);
    x.setDate(d.getDate() + i);
    return localDateISO(x);
  });
}
