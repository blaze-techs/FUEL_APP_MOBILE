/* Projects & Time: what has to be done, by whom, the hours it takes, what it
 * costs, and the invoice for it. Sums are in lib/projects. */
import {
  Briefcase,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Pencil,
  Play,
  Plus,
  Receipt,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import SubTabBar from "@/react-app/components/SubTabBar";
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
import { usePeople } from "@/react-app/hooks/usePeople";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import {
  navigateToTab,
  type ExpensePrefill,
  type InvoicePrefill,
} from "@/react-app/lib/mpesa-integration-service";
import {
  fullEntry,
  fullProject,
  hoursOf,
  PRIORITY,
  projectTotals,
  STATUS,
  stopped,
  weekOf,
  type Project,
  type ProjectStatus,
  type TimeEntry,
} from "@/react-app/lib/projects";
import { fullExpense } from "@/react-app/lib/spending";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

type View = "projects" | "times" | "week" | "summary";
const list = (v: unknown): any[] => (Array.isArray(v) ? v.filter(Boolean) : []);
const hhmm = (h: number) => {
  const m = Math.round(h * 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
const TONES: Record<ProjectStatus, string> = {
  planned: "bg-gray-200 text-gray-900",
  in_progress: "bg-blue-100 text-blue-900",
  on_hold: "bg-amber-100 text-amber-900",
  completed: "bg-emerald-100 text-emerald-900",
};

export default function ProjectsTime() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol(currentStation?.currency);
  const money = (n: number) => `${currency} ${formatNumber(n, 0)}`;
  const { people } = usePeople();
  const { data: rawProjects, setData: setProjects } = useCloudKV<Project[]>(
    "projects_data",
    stationId,
    [],
  );
  const { data: rawTimes, setData: setTimes } = useCloudKV<TimeEntry[]>(
    "time_entries_data",
    stationId,
    [],
  );
  const { data: rawExpenses } = useCloudKV<any[]>(
    "expenses_data",
    stationId,
    [],
  );
  const projects = useMemo(
    () => list(rawProjects).map(fullProject),
    [rawProjects],
  );
  const times = useMemo(() => list(rawTimes).map(fullEntry), [rawTimes]);
  const spent = useMemo(
    () =>
      list(rawExpenses)
        .map(fullExpense)
        .filter((e) => e.status !== "rejected"),
    [rawExpenses],
  );
  const [view, setView] = useState<View>("projects");
  useSubTabDeepLink("projtime", setView);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("open");
  const [form, setForm] = useState<Partial<Project> | null>(null);
  const [entry, setEntry] = useState<Partial<TimeEntry> | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [task, setTask] = useState("");
  const [who, setWho] = useState("");
  const [ofProject, setOfProject] = useState("all");
  const [day, setDay] = useState(todayLocalISO());
  const [limit, setLimit] = useState(40);
  const [asking, setAsking] = useState<{
    title: string;
    yes: string;
    body: string;
    act: () => void;
  } | null>(null);
  const me = user?.name || user?.email?.split("@")[0] || "";
  const today = todayLocalISO();

  const running = times.filter((t) => t.status === "running");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!running.length) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running.length]);

  const totals = useMemo(
    () =>
      new Map(projects.map((p) => [p.id, projectTotals(p, times, spent, now)])),
    [projects, times, spent, now],
  );
  const change = (id: string, d: Partial<Project>) =>
    setProjects((l) => list(l).map((p) => (p.id === id ? { ...p, ...d } : p)));
  const changeTime = (id: string, d: Partial<TimeEntry>) =>
    setTimes((l) => list(l).map((t) => (t.id === id ? { ...t, ...d } : t)));

  const saveProject = () => {
    if (!form) return;
    if (!form.name?.trim()) return toastError("Enter the name.");
    if (form.dueDate && form.startDate && form.dueDate < form.startDate)
      return toastError("It cannot be due before it starts.");
    const full = fullProject({
      ...form,
      name: form.name.trim(),
      stationId: stationId || "default",
    });
    setProjects((l) =>
      form.id
        ? list(l).map((p) => (p.id === form.id ? { ...p, ...full } : p))
        : [full, ...list(l)],
    );
    setForm(null);
    toastSuccess("Project saved.");
  };

  const start = (p: Project) => {
    // One timer per person: the one before is stopped and kept.
    setTimes((l) => [
      fullEntry({
        projectId: p.id,
        projectName: p.name,
        person: me,
        status: "running",
        startedAt: new Date().toISOString(),
        stationId: stationId || "default",
      }),
      ...list(l).map((t) =>
        t.status === "running" && (t.person || me) === me
          ? stopped(fullEntry(t))
          : t,
      ),
    ]);
    if (p.status === "planned") change(p.id, { status: "in_progress" });
    setNow(Date.now());
  };
  const stop = (t: TimeEntry) => {
    const s = stopped(t);
    changeTime(t.id, s);
    toastSuccess(`${hhmm(s.hours)} on ${t.projectName}.`);
  };
  const saveEntry = () => {
    if (!entry) return;
    const p = projects.find((x) => x.id === entry.projectId);
    if (!p) return toastError("Choose the project.");
    const hours = Number(entry.hours);
    if (!(hours > 0 && hours <= 24))
      return toastError("Enter the hours, up to 24 for a day.");
    const full = fullEntry({
      ...entry,
      hours,
      projectName: p.name,
      person: entry.person || me,
      status: "stopped",
      stationId: stationId || "default",
    });
    const sameDay = times
      .filter(
        (t) =>
          t.id !== entry.id &&
          t.date === full.date &&
          (t.person || "") === full.person,
      )
      .reduce((s, t) => s + hoursOf(t), 0);
    if (sameDay + hours > 24)
      return toastError(
        `${full.person || "This person"} would have ${hhmm(sameDay + hours)} on that day.`,
      );
    setTimes((l) =>
      entry.id
        ? list(l).map((t) => (t.id === entry.id ? { ...t, ...full } : t))
        : [full, ...list(l)],
    );
    setEntry(null);
    toastSuccess("Hours saved.");
  };

  const invoice = (p: Project) => {
    const t = totals.get(p.id)!;
    if (!t.unbilled) return toastError("No billable hours without an invoice.");
    if (!p.rate)
      return toastError("Enter the price of an hour in the project first.");
    navigateToTab("invoice", {
      customerName: p.customerName,
      description: p.name,
      items: [
        {
          desc: `${p.name}: work`,
          qty: Math.round(t.unbilled * 100) / 100,
          price: p.rate,
        },
      ],
      targetDocumentType: "invoice",
    } satisfies InvoicePrefill);
    setTimes((l) =>
      list(l).map((x) =>
        x.projectId === p.id && x.billable !== false && x.status !== "running"
          ? { ...x, invoiced: true }
          : x,
      ),
    );
  };

  const q = search.trim().toLowerCase();
  const shown = projects.filter(
    (p) =>
      (status === "all" ||
        (status === "open" ? p.status !== "completed" : p.status === status)) &&
      (!q ||
        `${p.name} ${p.customerName} ${p.team.join(" ")} ${p.description}`
          .toLowerCase()
          .includes(q)),
  );
  const order = { urgent: 0, high: 1, medium: 2, low: 3 };
  shown.sort(
    (a, b) =>
      Number(totals.get(b.id)!.late) - Number(totals.get(a.id)!.late) ||
      order[a.priority] - order[b.priority] ||
      (a.dueDate || "9").localeCompare(b.dueDate || "9"),
  );
  const shownTimes = times
    .filter(
      (t) =>
        (ofProject === "all" || t.projectId === ofProject) &&
        (!q ||
          `${t.projectName} ${t.person || ""} ${t.note}`
            .toLowerCase()
            .includes(q)),
    )
    .sort(
      (a, b) =>
        Number(b.status === "running") - Number(a.status === "running") ||
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt),
    );
  const week = weekOf(day);
  const workers = [
    ...new Set(
      times
        .filter((t) => week.includes(t.date))
        .map((t) => t.person || "Not said"),
    ),
  ].sort();
  const hoursAt = (person: string, d?: string) =>
    times
      .filter(
        (t) =>
          (t.person || "Not said") === person &&
          (d ? t.date === d : week.includes(t.date)),
      )
      .reduce((s, t) => s + hoursOf(t, now), 0);
  const open = projects.filter((p) => p.status !== "completed");
  const all = [...totals.values()];
  const sum = (f: (t: (typeof all)[number]) => number) =>
    all.reduce((s, t) => s + f(t), 0);

  return (
    <div className="space-y-5" data-ux-surface="projects">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="flex items-center gap-2 text-2xl font-bold">
          <Briefcase size={24} className="text-amber-600 dark:text-amber-400" />
          Projects & Time
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-outline"
            disabled={!projects.length}
            onClick={() =>
              setEntry({ date: today, billable: true, person: me })
            }
          >
            <Clock size={16} /> Add hours
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              setForm({
                status: "planned",
                priority: "medium",
                startDate: today,
              })
            }
          >
            <Plus size={16} /> Add project
          </button>
        </div>
      </div>
      <SubTabBar
        tabs={[
          { id: "projects", label: "Projects", icon: Briefcase },
          { id: "times", label: "Hours", icon: Clock },
          { id: "week", label: "Week", icon: CalendarDays },
          { id: "summary", label: "Summary", icon: FileText },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />

      {running.map((t) => (
        <div
          key={t.id}
          className="card flex flex-wrap items-center gap-3"
          role="status"
        >
          <span className="text-xl font-bold tabular-nums">
            {hhmm(hoursOf(t, now))}
          </span>
          <span className="min-w-0 flex-1">
            {t.projectName}
            {t.person && (
              <span className="text-gray-600 dark:text-gray-300">
                , {t.person}
              </span>
            )}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => stop(t)}
          >
            <Square size={14} /> Stop
          </button>
        </div>
      ))}

      {form && (
        <form
          className="card space-y-3"
          aria-label="Project"
          onSubmit={(e) => {
            e.preventDefault();
            saveProject();
          }}
        >
          <h3 className="font-semibold">
            {form.id ? "Change project" : "New project"}
          </h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Name" className="sm:col-span-2">
              <input
                autoFocus
                className={inputClass}
                value={form.name || ""}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Status">
              <select
                className={inputClass}
                value={form.status}
                onChange={(e) =>
                  setForm({ ...form, status: e.target.value as ProjectStatus })
                }
              >
                {Object.entries(STATUS).map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select
                className={inputClass}
                value={form.priority}
                onChange={(e) =>
                  setForm({
                    ...form,
                    priority: e.target.value as Project["priority"],
                  })
                }
              >
                {Object.entries(PRIORITY).map(([id, l]) => (
                  <option key={id} value={id}>
                    {l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Starts">
              <input
                type="date"
                className={inputClass}
                value={form.startDate || ""}
                onChange={(e) =>
                  setForm({ ...form, startDate: e.target.value })
                }
              />
            </Field>
            <Field label="Due">
              <input
                type="date"
                className={inputClass}
                value={form.dueDate || ""}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              />
            </Field>
            <Field label={`Budget (${currency})`}>
              <input
                inputMode="decimal"
                className={inputClass}
                defaultValue={form.budget || ""}
                onChange={(e) =>
                  setForm({ ...form, budget: Number(e.target.value) || 0 })
                }
              />
            </Field>
            <Field label="Hours expected">
              <input
                inputMode="decimal"
                className={inputClass}
                defaultValue={form.estimatedHours || ""}
                onChange={(e) =>
                  setForm({
                    ...form,
                    estimatedHours: Number(e.target.value) || 0,
                  })
                }
              />
            </Field>
            <Field label="Customer, if any">
              <input
                className={inputClass}
                list="project-people"
                value={form.customerName || ""}
                onChange={(e) =>
                  setForm({ ...form, customerName: e.target.value })
                }
              />
            </Field>
            <Field label={`Price of an hour (${currency})`}>
              <input
                inputMode="decimal"
                className={inputClass}
                defaultValue={form.rate || ""}
                onChange={(e) =>
                  setForm({ ...form, rate: Number(e.target.value) || 0 })
                }
              />
            </Field>
            <Field label="Team, with commas" className="sm:col-span-2">
              <input
                className={inputClass}
                defaultValue={(form.team || []).join(", ")}
                onChange={(e) =>
                  setForm({
                    ...form,
                    team: e.target.value
                      .split(",")
                      .map((t) => t.trim())
                      .filter(Boolean),
                  })
                }
              />
            </Field>
            <Field label="Description" className="sm:col-span-2 lg:col-span-4">
              <textarea
                rows={2}
                className={inputClass}
                value={form.description || ""}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </Field>
          </div>
          <datalist id="project-people">
            {people.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save project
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

      {entry && (
        <form
          className="card space-y-3"
          aria-label="Hours"
          onSubmit={(e) => {
            e.preventDefault();
            saveEntry();
          }}
        >
          <h3 className="font-semibold">
            {entry.id ? "Change hours" : "Add hours"}
          </h3>
          <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Field label="Project">
              <select
                className={inputClass}
                value={entry.projectId || ""}
                onChange={(e) =>
                  setEntry({ ...entry, projectId: e.target.value })
                }
              >
                <option value="">Choose</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Who">
              <input
                className={inputClass}
                list="workers"
                value={entry.person || ""}
                onChange={(e) => setEntry({ ...entry, person: e.target.value })}
              />
              <datalist id="workers">
                {people
                  .filter((p) => p.groups.includes("staff"))
                  .map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
              </datalist>
            </Field>
            <Field label="Day">
              <input
                type="date"
                max={today}
                className={inputClass}
                value={entry.date || ""}
                onChange={(e) => setEntry({ ...entry, date: e.target.value })}
              />
            </Field>
            <Field label="Hours worked">
              <input
                inputMode="decimal"
                className={inputClass}
                defaultValue={entry.hours || ""}
                onChange={(e) =>
                  setEntry({ ...entry, hours: Number(e.target.value) })
                }
              />
            </Field>
            <Field label="What was done">
              <input
                className={inputClass}
                value={entry.note || ""}
                onChange={(e) => setEntry({ ...entry, note: e.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={entry.billable !== false}
              onChange={(e) =>
                setEntry({ ...entry, billable: e.target.checked })
              }
            />
            The customer pays for it
          </label>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary">
              Save hours
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setEntry(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {(view === "projects" || view === "times") && (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Search projects"
            placeholder="Project, person, customer"
            className={`${inputClass} min-w-[12rem] flex-1`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {view === "projects" ? (
            <select
              aria-label="Which projects"
              className={`${inputClass} !w-auto`}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="open">Not done</option>
              <option value="all">All</option>
              {Object.entries(STATUS).map(([id, l]) => (
                <option key={id} value={id}>
                  {l}
                </option>
              ))}
            </select>
          ) : (
            <>
              <select
                aria-label="Project"
                className={`${inputClass} !w-auto`}
                value={ofProject}
                onChange={(e) => setOfProject(e.target.value)}
              >
                <option value="all">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-outline"
                disabled={!shownTimes.length}
                onClick={() =>
                  downloadCsv(`hours-${today}.csv`, [
                    [
                      "Day",
                      "Project",
                      "Who",
                      "Hours",
                      "Paid by customer",
                      "On invoice",
                      "What",
                    ],
                    ...shownTimes.map((t) => [
                      t.date,
                      t.projectName,
                      t.person,
                      hoursOf(t).toFixed(2),
                      t.billable ? "Yes" : "No",
                      t.invoiced ? "Yes" : "No",
                      t.note,
                    ]),
                  ])
                }
              >
                <Download size={16} /> CSV
              </button>
            </>
          )}
        </div>
      )}

      {view === "projects" &&
        (shown.length === 0 ? (
          <Empty>
            {projects.length ? "Nothing matches." : "No projects yet."}
          </Empty>
        ) : (
          <div className="grid items-start gap-3 lg:grid-cols-2">
            {shown.map((p) => {
              const t = totals.get(p.id)!;
              const mine = running.find((r) => r.projectId === p.id);
              const isOpen = opened === p.id;
              return (
                <article key={p.id} className="card space-y-2">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="font-semibold">{p.name}</h3>
                      <p
                        className={`text-sm ${t.late ? "text-red-700 dark:text-red-400" : "text-gray-600 dark:text-gray-300"}`}
                      >
                        {[
                          p.customerName,
                          p.dueDate &&
                            `${t.late ? "late, due" : "due"} ${p.dueDate}`,
                          p.priority !== "medium" &&
                            `${PRIORITY[p.priority].toLowerCase()} priority`,
                          p.team.join(", "),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </div>
                    <select
                      aria-label={`Status of ${p.name}`}
                      className={`rounded-full border-0 px-2 py-1 text-xs font-semibold ${TONES[p.status]}`}
                      value={p.status}
                      onChange={(e) =>
                        change(p.id, {
                          status: e.target.value as ProjectStatus,
                        })
                      }
                    >
                      {Object.entries(STATUS).map(([id, l]) => (
                        <option key={id} value={id}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div
                    className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700"
                    role="progressbar"
                    aria-label={`${p.name} done`}
                    aria-valuenow={t.progress}
                  >
                    <div
                      className="h-full bg-amber-500"
                      style={{ width: `${t.progress}%` }}
                    />
                  </div>
                  <p className="text-sm tabular-nums">
                    {t.progress}% done, {hhmm(t.hours)}
                    {p.estimatedHours ? ` of ${p.estimatedHours}h` : ""}
                    {p.budget
                      ? `, ${money(t.cost)} of ${money(p.budget)} spent`
                      : t.cost
                        ? `, ${money(t.cost)} spent`
                        : ""}
                    {p.budget > 0 && t.left < 0 && (
                      <strong className="text-red-700 dark:text-red-400">
                        {" "}
                        over the budget
                      </strong>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {mine ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => stop(mine)}
                      >
                        <Square size={14} /> Stop
                      </button>
                    ) : (
                      p.status !== "completed" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => start(p)}
                        >
                          <Play size={14} /> Start timer
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      aria-expanded={isOpen}
                      onClick={() => setOpened(isOpen ? null : p.id)}
                    >
                      Tasks{" "}
                      {p.tasks!.length
                        ? `(${p.tasks!.filter((x) => x.done).length} of ${p.tasks!.length})`
                        : ""}
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        navigateToTab("expenses", {
                          category: "other",
                          description: p.name,
                          reference: p.id,
                        } satisfies ExpensePrefill)
                      }
                    >
                      <Receipt size={14} /> Add cost
                    </button>
                    {t.unbilled > 0 && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => invoice(p)}
                      >
                        <FileText size={14} /> Invoice {hhmm(t.unbilled)}
                      </button>
                    )}
                    <button
                      type="button"
                      className="p-2"
                      aria-label={`Change ${p.name}`}
                      onClick={() => {
                        setForm(p);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="p-2 text-red-600"
                      aria-label={`Delete ${p.name}`}
                      onClick={() =>
                        setAsking({
                          title: "Delete this project?",
                          yes: "Delete project",
                          body: `${p.name}, with ${hhmm(t.hours)} of work. Its costs stay in Expenses.`,
                          act: () => {
                            setProjects((l) =>
                              list(l).filter((x) => x.id !== p.id),
                            );
                            setTimes((l) =>
                              list(l).filter((x) => x.projectId !== p.id),
                            );
                          },
                        })
                      }
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  {isOpen && (
                    <div className="space-y-2">
                      {p.description && (
                        <p className="text-sm">{p.description}</p>
                      )}
                      {p.tasks!.map((x) => (
                        <div key={x.id} className="flex items-center gap-2">
                          <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={x.done}
                              onChange={() =>
                                change(p.id, {
                                  tasks: p.tasks!.map((y) =>
                                    y.id === x.id ? { ...y, done: !y.done } : y,
                                  ),
                                })
                              }
                            />
                            <span
                              className={
                                x.done ? "line-through opacity-70" : ""
                              }
                            >
                              {x.title}
                              {x.who ? `, ${x.who}` : ""}
                            </span>
                          </label>
                          <button
                            type="button"
                            className="p-1 text-red-600"
                            aria-label={`Delete the task ${x.title}`}
                            onClick={() =>
                              change(p.id, {
                                tasks: p.tasks!.filter((y) => y.id !== x.id),
                              })
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                      <form
                        className="flex flex-wrap gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!task.trim()) return;
                          change(p.id, {
                            tasks: [
                              ...p.tasks!,
                              {
                                id: `t_${Date.now()}`,
                                title: task.trim(),
                                done: false,
                                ...(who && { who }),
                              },
                            ],
                          });
                          setTask("");
                        }}
                      >
                        <input
                          aria-label="New task"
                          placeholder="New task"
                          className={`${inputClass} min-w-[10rem] flex-1`}
                          value={task}
                          onChange={(e) => setTask(e.target.value)}
                        />
                        {p.team.length > 0 && (
                          <select
                            aria-label="Who does it"
                            className={`${inputClass} !w-auto`}
                            value={who}
                            onChange={(e) => setWho(e.target.value)}
                          >
                            <option value="">Anyone</option>
                            {p.team.map((n) => (
                              <option key={n}>{n}</option>
                            ))}
                          </select>
                        )}
                        <button
                          type="submit"
                          className="btn btn-outline btn-sm"
                        >
                          Add task
                        </button>
                      </form>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ))}

      {view === "times" && (
        <div className="card space-y-2">
          {shownTimes.length === 0 ? (
            <Empty>No hours yet.</Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {shownTimes.slice(0, limit).map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center gap-3 py-2"
                >
                  <span className="min-w-[10rem] flex-1">
                    <span className="font-medium">{t.projectName}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-300">
                      {[
                        t.date,
                        t.person,
                        t.note,
                        !t.billable && "not paid by the customer",
                        t.invoiced && "on an invoice",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </span>
                  <span className="font-bold tabular-nums">
                    {hhmm(hoursOf(t, now))}
                  </span>
                  {t.status === "running" ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => stop(t)}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="p-2"
                      aria-label={`Change the hours of ${t.date} on ${t.projectName}`}
                      onClick={() => {
                        setEntry(t);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Delete the hours of ${t.date} on ${t.projectName}`}
                    onClick={() =>
                      setAsking({
                        title: "Delete these hours?",
                        yes: "Delete hours",
                        body: `${hhmm(hoursOf(t))} on ${t.projectName}, ${t.date}.`,
                        act: () =>
                          setTimes((l) => list(l).filter((x) => x.id !== t.id)),
                      })
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {shownTimes.length > limit && (
            <button
              type="button"
              className="btn btn-outline w-full"
              onClick={() => setLimit(limit + 40)}
            >
              Show more ({shownTimes.length - limit} left)
            </button>
          )}
        </div>
      )}

      {view === "week" && (
        <div className="card space-y-3">
          <div className="flex items-center justify-between gap-2">
            {([-7, 7] as const).map((n) => (
              <button
                key={n}
                type="button"
                className={`p-2 ${n > 0 ? "order-3" : ""}`}
                aria-label={n < 0 ? "Week before" : "Week after"}
                disabled={n > 0 && week.includes(today)}
                onClick={() => {
                  const d = new Date(`${week[0]}T12:00:00`);
                  d.setDate(d.getDate() + n);
                  setDay(d.toISOString().slice(0, 10));
                }}
              >
                {n < 0 ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
              </button>
            ))}
            <h3 className="order-2 font-semibold">
              {week[0]} to {week[6]}
            </h3>
          </div>
          {workers.length === 0 ? (
            <Empty>No hours in this week.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    <th className="p-2 text-left">Who</th>
                    {week.map((d) => (
                      <th key={d} className="p-2 text-right">
                        {new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", {
                          weekday: "short",
                          day: "numeric",
                        })}
                      </th>
                    ))}
                    <th className="p-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {workers.map((w) => (
                    <tr
                      key={w}
                      className="border-b border-gray-100 dark:border-gray-700"
                    >
                      <td className="p-2">{w}</td>
                      {week.map((d) => (
                        <td key={d} className="p-2 text-right">
                          {hoursAt(w, d) ? hoursAt(w, d).toFixed(1) : ""}
                        </td>
                      ))}
                      <td className="p-2 text-right font-bold">
                        {hoursAt(w).toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {view === "summary" && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Not done"
              value={open.length}
              note={`${all.filter((t) => t.late).length} late`}
              tone={all.some((t) => t.late) ? "warn" : "plain"}
            />
            <Stat label="Hours in all" value={hhmm(sum((t) => t.hours))} />
            <Stat
              label="To put on invoices"
              value={money(
                projects.reduce(
                  (s, p) => s + totals.get(p.id)!.unbilled * (p.rate || 0),
                  0,
                ),
              )}
              note={hhmm(sum((t) => t.unbilled))}
            />
            <Stat
              label="Spent"
              value={money(sum((t) => t.cost))}
              note={`of ${money(projects.reduce((s, p) => s + p.budget, 0))} budget`}
            />
          </div>
          <div className="card overflow-x-auto">
            {projects.length === 0 ? (
              <Empty>No projects yet.</Empty>
            ) : (
              <table className="w-full min-w-[40rem] text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-gray-200 text-left dark:border-gray-700">
                    {[
                      "Project",
                      "Status",
                      "Done",
                      "Hours",
                      "Worth",
                      "Spent",
                      "Worth less spent",
                    ].map((h, i) => (
                      <th
                        key={h}
                        className={`p-2 ${i > 1 ? "text-right" : ""}`}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => {
                    const t = totals.get(p.id)!;
                    return (
                      <tr
                        key={p.id}
                        className="border-b border-gray-100 dark:border-gray-700"
                      >
                        <td className="p-2">{p.name}</td>
                        <td className="p-2">{STATUS[p.status]}</td>
                        <td className="p-2 text-right">{t.progress}%</td>
                        <td className="p-2 text-right">{t.hours.toFixed(1)}</td>
                        <td className="p-2 text-right">{money(t.worth)}</td>
                        <td className="p-2 text-right">{money(t.cost)}</td>
                        <td className="p-2 text-right font-semibold">
                          {money(t.worth - t.cost)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      {asking && (
        <Ask
          title={asking.title}
          yes={asking.yes}
          onNo={() => setAsking(null)}
          onYes={() => {
            asking.act();
            setAsking(null);
          }}
        >
          {asking.body}
        </Ask>
      )}
    </div>
  );
}
