/**
 * Station Access: the station for somebody without an account of their own.
 *
 * Every figure comes from the station's records on the server, each time it is
 * looked at, and only the sections that the owner opened are sent at all. What
 * somebody wants changed is asked for and waits for the station.
 */
import {
  BadgeCheck,
  BarChart3,
  Boxes,
  CalendarDays,
  Clock,
  CreditCard,
  Droplets,
  FileText,
  Fuel,
  Gauge,
  Home,
  LogOut,
  MessageSquarePlus,
  Phone,
  Printer,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Smartphone,
  Truck,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ElementType,
  type ReactNode,
} from "react";
import { AskChange } from "@/react-app/components/access/AskChange";
import {
  DataTable,
  type Column,
} from "@/react-app/components/access/DataTable";
import { Empty, Stat } from "@/react-app/components/ui/Bits";
import { SectionNav } from "@/react-app/components/ui/SectionNav";
import { getFuelLabel, normalizeFuelType } from "@/react-app/config/pricing";
import {
  accessModeLabel,
  resolveAccessMode,
  resolveCapabilities,
} from "@/react-app/lib/access-mode";
import { kindsFor } from "@/react-app/lib/change-kinds";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { resolveVisibleTabIds } from "@/react-app/lib/member-portal-tabs";
import type { StationAccessSession } from "@/react-app/lib/station-access-code-service";
import {
  askChange,
  type StationSnapshot,
} from "@/react-app/lib/station-snapshot-service";
import { whatsappLink } from "@/react-app/lib/mini-site-service";
import { printElement } from "@/react-app/lib/unified-print";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
const day = (v?: string) =>
  v && !Number.isNaN(Date.parse(v))
    ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString(
        "en-GB",
        { day: "numeric", month: "short", year: "numeric" },
      )
    : v || "";
const time = (v?: string) =>
  v && v.length > 10 && !Number.isNaN(Date.parse(v))
    ? new Date(v).toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
const litres = (n: number) =>
  `${n.toLocaleString("en", { maximumFractionDigits: 1 })} L`;
const SHIFT_WORDS: Record<string, string> = {
  scheduled: "Planned",
  active: "At work",
  completed: "Worked",
  absent: "Absent",
  cancelled: "Cancelled",
};

/** Sold on each day, as bars that say their figure. */
function DayBars({
  days,
  money,
}: {
  days: Array<{ day: string; amount: number }>;
  money: (n: number) => string;
}) {
  const top = Math.max(1, ...days.map((d) => d.amount));
  const [at, setAt] = useState(days.length - 1);
  const d = days[at];
  return (
    <figure>
      <figcaption className="mb-2 text-sm text-gray-700 dark:text-gray-200">
        {d && (
          <>
            {day(d.day)}: <b>{money(d.amount)}</b>
          </>
        )}
      </figcaption>
      <div className="flex h-28 items-end gap-1">
        {days.map((x, i) => (
          <button
            key={x.day}
            type="button"
            aria-label={`${day(x.day)}: ${money(x.amount)}`}
            onMouseEnter={() => setAt(i)}
            onFocus={() => setAt(i)}
            onClick={() => setAt(i)}
            className="flex h-full min-w-0 flex-1 items-end"
          >
            <span
              className={`w-full rounded-t ${i === at ? "bg-amber-500" : "bg-emerald-700 dark:bg-emerald-600"}`}
              style={{ height: `${Math.max(2, (x.amount / top) * 100)}%` }}
            />
          </button>
        ))}
      </div>
    </figure>
  );
}

interface View {
  id: string;
  /** Any of these sections opens it. */
  tabs: string[];
  label: string;
  icon: ElementType;
  body: ReactNode;
}

export default function MemberPortal({
  session,
  snapshot: s,
  snapshotLoading,
  dataSource = "none",
  deniedReason = "",
  onRefresh,
  onLogout,
}: {
  session: StationAccessSession;
  snapshot: StationSnapshot | null;
  snapshotLoading: boolean;
  /** "live" is the station's own records; "snapshot" is what was last read. */
  dataSource?: "live" | "snapshot" | "none";
  /** Set when the link or sign-in was refused. */
  deniedReason?: string;
  onRefresh: () => void;
  onLogout: () => void;
}) {
  const [at, setAt] = useState("home");
  const page = useRef<HTMLElement>(null);
  const mode = resolveAccessMode(session);
  const caps = resolveCapabilities(mode, {
    tabs: session.scopeTabs ?? [],
    capabilities: session.scopeCapabilities ?? [],
  });
  const tabs = useMemo(
    () => s?.allowedTabs || resolveVisibleTabIds(session),
    [s?.allowedTabs, session],
  );
  const mayAsk = caps.includes("suggest") || caps.includes("edit");
  const mayExport = caps.includes("export");

  // The server refuses a link that ran out; the clock only says it in time.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const left = session.grantExpiresAt
    ? Math.ceil((session.grantExpiresAt - now) / 60_000)
    : null;
  const over = left !== null && left <= 0;

  const symbol = s ? getCurrencySymbol(s.currency) : "";
  const money = (n: number | null | undefined) =>
    `${symbol} ${(Number(n) || 0).toLocaleString("en", { maximumFractionDigits: 2 })}`;
  const sum = (n: number) => money(n);

  const views = useMemo<View[]>(() => {
    if (!s) return [];
    const table = <T,>(
      name: string,
      rows: T[] | undefined,
      columns: Column<T>[],
      empty: string,
    ) => (
      <DataTable
        key={name}
        name={`${s.stationName} ${name}`}
        rows={rows || []}
        columns={columns}
        empty={empty}
        file={mayExport}
      />
    );
    const f = s.sales;
    const all: View[] = [
      {
        id: "sales",
        tabs: ["sales", "reports", "analytics", "fuelsalesreport"],
        label: "Sales",
        icon: BarChart3,
        body: (
          <>
            {f && (
              <div className={`${box} space-y-4`}>
                <DayBars days={f.days} money={money} />
                {f.mix.length > 0 && (
                  <ul className="space-y-2 text-sm">
                    {f.mix.map((m) => {
                      const part = f.month ? (m.amount / f.month) * 100 : 0;
                      return (
                        <li key={m.fuel}>
                          <span className="flex flex-wrap justify-between gap-x-3">
                            <span>{getFuelLabel(m.fuel)}</span>
                            <span>
                              {litres(m.litres)}, <b>{money(m.amount)}</b> (
                              {Math.round(part)}%)
                            </span>
                          </span>
                          <span
                            aria-hidden
                            className="mt-1 block h-1.5 rounded bg-gray-200 dark:bg-gray-700"
                          >
                            <span
                              className="block h-full rounded bg-amber-500"
                              style={{ width: `${part}%` }}
                            />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
            {table(
              "shifts",
              s.savedShifts,
              [
                { label: "Day", of: (r) => r.date, show: (r) => day(r.date) },
                { label: "Shift", of: (r) => r.shift },
                {
                  label: "Litres",
                  of: (r) => r.litres,
                  show: (r) => litres(r.litres),
                  number: true,
                  total: litres,
                },
                {
                  label: "Sold",
                  of: (r) => r.amount,
                  show: (r) => money(r.amount),
                  number: true,
                  total: sum,
                },
                {
                  label: "M-PESA",
                  of: (r) => r.till,
                  show: (r) => money(r.till),
                  number: true,
                  total: sum,
                },
                {
                  label: "Spent",
                  of: (r) => r.expenses,
                  show: (r) => money(r.expenses),
                  number: true,
                  total: sum,
                },
              ],
              "No shift was saved yet.",
            )}
          </>
        ),
      },
      {
        id: "pos",
        tabs: ["pos", "sales"],
        label: "Till",
        icon: ShoppingCart,
        body: table(
          "till sales",
          s.recentSales,
          [
            { label: "Receipt", of: (r) => r.invoice || "" },
            {
              label: "When",
              of: (r) => r.date || "",
              show: (r) => `${day(r.date)} ${time(r.date)}`,
            },
            { label: "Fuel", of: (r) => r.fuel || "" },
            {
              label: "Litres",
              of: (r) => r.litres || 0,
              show: (r) => litres(r.litres || 0),
              number: true,
              total: litres,
            },
            { label: "Paid", of: (r) => r.payment || "" },
            {
              label: "Total",
              of: (r) => r.total || 0,
              show: (r) => money(r.total),
              number: true,
              total: sum,
            },
          ],
          "No till sale yet. Sales of the pumps are under Sales.",
        ),
      },
      {
        id: "stock",
        tabs: ["inventory", "pos"],
        label: "Tanks and pumps",
        icon: Droplets,
        body: (
          <>
            {s.tankLevels.length > 0 ? (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {s.tankLevels.map((t) => (
                  <li key={t.fuel} className={box}>
                    <p className="text-sm text-gray-700 dark:text-gray-200">
                      {getFuelLabel(t.fuel)}
                    </p>
                    <p className="text-xl font-bold text-gray-900 dark:text-white">
                      {litres(t.closing)}
                    </p>
                    <p className="text-xs text-gray-600 dark:text-gray-300">
                      Measured {day(t.date)}
                      {t.water ? `, ${t.water} mm water` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No tank was measured yet.</Empty>
            )}
            {s.pumps.length > 0 && (
              <p className={`${box} text-sm`}>
                {s.pumps
                  .map(
                    (p) =>
                      `${getFuelLabel(p.fuel)}: ${p.count} ${p.count === 1 ? "pump" : "pumps"}`,
                  )
                  .join(", ")}
              </p>
            )}
          </>
        ),
      },
      {
        id: "delivery",
        tabs: ["offloading", "delivery"],
        label: "Fuel deliveries",
        icon: Truck,
        body: table(
          "fuel deliveries",
          s.offloading,
          [
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            { label: "Truck", of: (r) => r.truck || "" },
            { label: "Fuel", of: (r) => r.fuel || "" },
            {
              label: "Litres",
              of: (r) => r.litres || 0,
              show: (r) => litres(r.litres || 0),
              number: true,
              total: litres,
            },
          ],
          "No delivery was written down yet.",
        ),
      },
      {
        id: "invoice",
        tabs: ["invoice"],
        label: "Invoices",
        icon: FileText,
        body: table(
          "invoices",
          s.invoices,
          [
            { label: "Number", of: (r) => r.number || "" },
            { label: "Customer", of: (r) => r.customer || "" },
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            { label: "Status", of: (r) => r.status || "" },
            {
              label: "Total",
              of: (r) => r.total || 0,
              show: (r) => money(r.total),
              number: true,
              total: sum,
            },
          ],
          "No invoice yet.",
        ),
      },
      {
        id: "credit",
        tabs: ["credit"],
        label: "Who owes",
        icon: CreditCard,
        body: table(
          "customers who owe",
          s.creditAccounts,
          [
            { label: "Customer", of: (r) => r.name },
            { label: "Status", of: (r) => r.status || "" },
            {
              label: "Limit",
              of: (r) => r.limit,
              show: (r) => (r.limit ? money(r.limit) : ""),
              number: true,
            },
            {
              label: "Owes",
              of: (r) => r.balance,
              show: (r) => money(r.balance),
              number: true,
              total: sum,
            },
          ],
          "Nobody buys on credit.",
        ),
      },
      {
        id: "customers",
        tabs: ["customers"],
        label: "Customers",
        icon: Users,
        body: table(
          "customers",
          s.customers,
          [
            { label: "Name", of: (r) => r.name },
            {
              label: "Phone",
              of: (r) => r.phone || "",
              show: (r) =>
                r.phone ? (
                  <a className="underline" href={`tel:${r.phone}`}>
                    {r.phone}
                  </a>
                ) : (
                  ""
                ),
            },
            { label: "Email", of: (r) => r.email || "" },
          ],
          "No customer was written down yet.",
        ),
      },
      {
        id: "mpesa",
        tabs: ["mpesa", "livetransaction"],
        label: "M-PESA",
        icon: Smartphone,
        body: table(
          "payments",
          s.payments,
          [
            {
              label: "When",
              of: (r) => r.date || "",
              show: (r) => `${day(r.date)} ${time(r.date)}`,
            },
            { label: "Code", of: (r) => r.ref || "" },
            { label: "From", of: (r) => r.origin || "" },
            { label: "Status", of: (r) => r.status || "" },
            {
              label: "Amount",
              of: (r) => r.amount || 0,
              show: (r) => money(r.amount),
              number: true,
              total: sum,
            },
          ],
          "No payment was read yet.",
        ),
      },
      {
        id: "expenses",
        tabs: ["expenses"],
        label: "Spending",
        icon: Wallet,
        body: table(
          "spending",
          s.expenses,
          [
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            { label: "For", of: (r) => r.category.replace(/_/g, " ") },
            { label: "What", of: (r) => r.description || "" },
            {
              label: "Amount",
              of: (r) => r.amount,
              show: (r) => money(r.amount),
              number: true,
              total: sum,
            },
          ],
          "Nothing was spent yet.",
        ),
      },
      {
        id: "suppliers",
        tabs: ["suppliers"],
        label: "Suppliers",
        icon: Boxes,
        body: table(
          "suppliers",
          s.purchases,
          [
            { label: "Name", of: (r) => r.name || "" },
            {
              label: "What",
              of: (r) => (r.type === "supplier" ? "Supplier" : "Order"),
            },
            { label: "Status", of: (r) => r.status || "" },
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            {
              label: "Amount",
              of: (r) => r.amount || 0,
              show: (r) => money(r.amount),
              number: true,
            },
          ],
          "No supplier yet.",
        ),
      },
      {
        id: "team",
        tabs: ["team", "shifts", "payroll"],
        label: "Team and shifts",
        icon: CalendarDays,
        body: (
          <>
            {table(
              "shift plan",
              s.plan,
              [
                { label: "Day", of: (r) => r.date, show: (r) => day(r.date) },
                { label: "Name", of: (r) => r.name },
                {
                  label: "Time",
                  of: (r) => r.start,
                  show: (r) => `${r.start} to ${r.end}`,
                },
                { label: "Pump", of: (r) => r.pump },
                {
                  label: "",
                  of: (r) => SHIFT_WORDS[r.status] || r.status,
                },
              ],
              "No shift is planned.",
            )}
            {(s.shifts || []).length > 0 &&
              table(
                "workers",
                s.shifts,
                [
                  { label: "Name", of: (r) => r.name || "" },
                  { label: "Job", of: (r) => r.role || "" },
                  { label: "Phone", of: (r) => r.phone || "" },
                  {
                    label: "",
                    of: (r) => (r.active === false ? "Not working" : ""),
                  },
                ],
                "",
              )}
            {!(s.shifts || []).length &&
              s.employees.length > 0 &&
              table(
                "workers",
                s.employees,
                [
                  { label: "Name", of: (r) => r.name },
                  { label: "Job", of: (r) => r.role },
                ],
                "",
              )}
          </>
        ),
      },
      {
        id: "quality",
        tabs: ["quality"],
        label: "Fuel quality",
        icon: BadgeCheck,
        body: table(
          "fuel tests",
          s.quality,
          [
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            { label: "Fuel", of: (r) => r.fuel || "" },
            { label: "Test", of: (r) => r.testType || "" },
            { label: "Reading", of: (r) => r.result || "" },
            { label: "Result", of: (r) => r.status || "" },
          ],
          "No test was written down yet.",
        ),
      },
      {
        id: "repairs",
        tabs: ["maintenance"],
        label: "Repairs",
        icon: Wrench,
        body: table(
          "repairs",
          s.maintenance,
          [
            {
              label: "Day",
              of: (r) => r.date || "",
              show: (r) => day(r.date),
            },
            { label: "What", of: (r) => r.equipment || "" },
            { label: "Work", of: (r) => r.title || "" },
            { label: "Status", of: (r) => (r.status || "").replace("_", " ") },
            {
              label: "Cost",
              of: (r) => r.cost || 0,
              show: (r) => money(r.cost),
              number: true,
              total: sum,
            },
          ],
          "No repair was written down yet.",
        ),
      },
      {
        id: "contacts",
        tabs: ["communication"],
        label: "Contacts",
        icon: Phone,
        body: table(
          "contacts",
          s.contacts,
          [
            { label: "Name", of: (r) => r.name || "" },
            {
              label: "Phone",
              of: (r) => r.phone || "",
              show: (r) =>
                r.phone ? (
                  <a className="underline" href={`tel:${r.phone}`}>
                    {r.phone}
                  </a>
                ) : (
                  ""
                ),
            },
            { label: "Email", of: (r) => r.email || "" },
          ],
          "No contact yet.",
        ),
      },
      {
        id: "permits",
        tabs: ["regional", "reports"],
        label: "Permits",
        icon: Receipt,
        body: table(
          "permits",
          s.permits,
          [
            { label: "Permit", of: (r) => r.name },
            { label: "Ends", of: (r) => r.ends, show: (r) => day(r.ends) },
            {
              label: "",
              of: (r) => (r.ends < (s.today || "") ? "Has run out" : "Valid"),
            },
          ],
          "No permit was written down.",
        ),
      },
    ];
    return all.filter((v) => v.tabs.some((t) => tabs.includes(t)));
    // `money` changes with the currency only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, tabs, mayExport, symbol]);

  const kinds = kindsFor(tabs).filter((k) => k !== "contact");
  const waiting = (s?.requests || []).filter(
    (r) => r.status === "waiting" && Date.parse(r.until) > now,
  ).length;
  const nav = [
    { id: "home", label: "Overview", icon: Home },
    ...(mayAsk
      ? [
          {
            id: "ask",
            label: "Ask for a change",
            icon: MessageSquarePlus,
            badge: waiting,
          },
        ]
      : []),
    ...views.map(({ id, label, icon }) => ({ id, label, icon })),
  ];
  const view = views.find((v) => v.id === at);
  const f = s?.sales;
  const more = f && f.weekBefore ? (f.week / f.weekBefore - 1) * 100 : null;
  const mine = s?.mine || [];
  const next = mine
    .filter(
      (x) =>
        x.status === "active" ||
        (x.status === "scheduled" && x.date >= (s?.today || "")),
    )
    .sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const official = (name: string) => {
    const k = normalizeFuelType(name);
    return s?.epra && (k === "petrol" || k === "diesel" || k === "kerosene")
      ? s.epra[k]
      : undefined;
  };

  return (
    <div className="min-h-screen bg-gray-100 pb-10 text-gray-900 dark:bg-gray-950 dark:text-white">
      <header className="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-900">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          {s?.logo ? (
            <img
              src={s.logo}
              alt=""
              className="h-12 w-12 rounded-lg bg-white object-contain"
            />
          ) : (
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-amber-400 text-slate-950">
              <Fuel size={24} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-lg font-bold">
              {s?.stationName || "Station Access"}
            </h1>
            <p className="break-words text-sm text-gray-700 dark:text-gray-300">
              {session.memberName || "Visitor"}
              {session.memberRole && `, ${session.memberRole}`}.{" "}
              {mode === "read"
                ? "You can look."
                : "You can look and ask for changes."}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              onClick={onRefresh}
              disabled={snapshotLoading}
              aria-label="Look again"
            >
              <RefreshCw
                size={15}
                className={snapshotLoading ? "animate-spin" : ""}
              />
            </button>
            {mayExport && s && (
              <button
                type="button"
                className="btn btn-outline btn-sm !w-auto"
                aria-label="Print this page"
                onClick={() =>
                  page.current &&
                  void printElement(page.current, {
                    title: `${s.stationName}, ${nav.find((n) => n.id === at)?.label || ""}`,
                  })
                }
              >
                <Printer size={15} />
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline btn-sm !w-auto"
              onClick={onLogout}
            >
              <LogOut size={15} /> Leave
            </button>
          </div>
        </div>
        <p
          role="status"
          className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-3 text-xs text-gray-700 dark:text-gray-300"
        >
          {s && (
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${dataSource === "live" ? "bg-emerald-500" : "bg-amber-500"}`}
              />
              {dataSource === "live"
                ? `The station's own records, ${time(new Date(s.updatedAt).toISOString())}`
                : `No connection. As it was at ${time(new Date(s.updatedAt).toISOString())}`}
            </span>
          )}
          {left !== null && !over && (
            <span className="flex items-center gap-1">
              <Clock size={12} /> Open for{" "}
              {left < 120
                ? `${left} more minutes`
                : left < 2880
                  ? `${Math.round(left / 60)} more hours`
                  : `${Math.round(left / 1440)} more days`}
            </span>
          )}
          <span>{accessModeLabel(mode)}</span>
        </p>
      </header>

      <main ref={page} className="mx-auto max-w-6xl space-y-4 px-4 py-4">
        {over || deniedReason ? (
          <section className={`${box} space-y-2 text-sm`} role="alert">
            <h2 className="text-base font-semibold">
              You can no longer open this station
            </h2>
            <p>
              {deniedReason || "The time of this link is over."} Ask the station
              for a new link.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={onLogout}
            >
              Sign in with a name instead
            </button>
          </section>
        ) : !s ? (
          <div className={`${box} text-sm`} role="status">
            {snapshotLoading ? (
              <div className="space-y-3" aria-label="Reading the records">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse rounded-lg bg-gray-200 dark:bg-gray-700"
                  />
                ))}
              </div>
            ) : (
              <>
                <p className="mb-3">
                  The station&apos;s records could not be read. Check your
                  internet.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onRefresh}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <SectionNav
              label="Station"
              items={nav}
              active={nav.some((n) => n.id === at) ? at : "home"}
              onChange={setAt}
            />
            {at === "ask" && mayAsk ? (
              <AskChange
                kinds={kinds}
                fuels={s.fuelPrices.map((p) => p.label)}
                customers={s.creditAccounts
                  .filter((c) => c.status !== "fuel statement")
                  .map((c) => c.name)}
                requests={s.requests || []}
                minutes={s.waitMinutes || 30}
                station={s.stationName}
                send={async (kind, data) => {
                  const wrong = await askChange(
                    session.pass
                      ? { pass: session.pass }
                      : {
                          code: session.grantCode || "",
                          grantId:
                            session.grantId ||
                            session.accessCodeId.replace(/^grant_/, ""),
                        },
                    kind,
                    data,
                  );
                  if (!wrong) onRefresh();
                  return wrong;
                }}
              />
            ) : view ? (
              <section aria-label={view.label} className="space-y-4">
                <h2 className="text-lg font-semibold">{view.label}</h2>
                {view.body}
              </section>
            ) : (
              <>
                {(f ||
                  tabs.includes("credit") ||
                  tabs.includes("expenses")) && (
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    {f && (
                      <>
                        <Stat label="Sold today" value={money(f.today)} />
                        <Stat
                          label="The last 7 days"
                          value={money(f.week)}
                          note={
                            more !== null
                              ? `${Math.abs(Math.round(more))}% ${more >= 0 ? "more" : "less"} than the week before`
                              : undefined
                          }
                        />
                        <Stat
                          label="This month"
                          value={money(f.month)}
                          note={litres(f.litresMonth)}
                        />
                      </>
                    )}
                    {tabs.includes("credit") && (
                      <Stat
                        label="Customers owe"
                        value={money(s.reportKpis?.totalDebt)}
                        tone="warn"
                      />
                    )}
                    {!f && tabs.includes("expenses") && (
                      <Stat
                        label="Spent"
                        value={money(s.reportKpis?.totalExpenses)}
                      />
                    )}
                  </div>
                )}
                {s.fuelPrices.length > 0 && (
                  <section aria-label="Prices" className={box}>
                    <h2 className="mb-2 font-semibold">Prices today</h2>
                    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {s.fuelPrices.map((p) => {
                        const o = official(p.label);
                        return (
                          <li key={p.label} className="text-sm">
                            <span className="text-gray-700 dark:text-gray-200">
                              {p.label}
                            </span>
                            <span className="block text-xl font-bold tabular-nums">
                              {p.price > 0 ? money(p.price) : "No price yet"}
                            </span>
                            {o !== undefined && p.price > 0 && (
                              <span
                                className={`text-xs ${p.price > o ? "text-red-700 dark:text-red-400" : "text-gray-600 dark:text-gray-300"}`}
                              >
                                {p.price === o
                                  ? `EPRA's price for ${s.epra!.town}`
                                  : `EPRA for ${s.epra!.town}: ${money(o)}`}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
                <div className="grid gap-4 lg:grid-cols-2">
                  {f && f.lastShift && (
                    <section aria-label="Sold each day" className={box}>
                      <h2 className="mb-2 font-semibold">The last 14 days</h2>
                      <DayBars days={f.days} money={money} />
                    </section>
                  )}
                  <section aria-label="Your shifts" className={box}>
                    <h2 className="mb-2 font-semibold">Your shifts</h2>
                    {next.length ? (
                      <ul className="divide-y divide-gray-200 text-sm dark:divide-gray-700">
                        {next.slice(0, 7).map((x) => (
                          <li
                            key={`${x.date}${x.start}`}
                            className="flex flex-wrap justify-between gap-x-3 py-2"
                          >
                            <span>{day(x.date)}</span>
                            <span>
                              {x.start} to {x.end}
                              {x.pump && `, ${x.pump}`}
                              {x.status === "active" && ", at work now"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty>
                        No shift is planned for {session.memberName || "you"}.
                      </Empty>
                    )}
                  </section>
                  {s.tankLevels.length > 0 && (
                    <section aria-label="Tanks" className={box}>
                      <h2 className="mb-2 font-semibold">In the tanks</h2>
                      <ul className="space-y-1 text-sm">
                        {s.tankLevels.map((t) => (
                          <li
                            key={t.fuel}
                            className="flex justify-between gap-3"
                          >
                            <span>{getFuelLabel(t.fuel)}</span>
                            <b className="tabular-nums">{litres(t.closing)}</b>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {(s.stationPhone || s.stationLocation) && (
                    <section aria-label="Station" className={box}>
                      <h2 className="mb-2 flex items-center gap-2 font-semibold">
                        <Gauge size={16} /> The station
                      </h2>
                      <p className="text-sm">{s.stationLocation}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {s.stationPhone && (
                          <>
                            <a
                              className="btn btn-outline btn-sm !w-auto"
                              href={`tel:${s.stationPhone}`}
                            >
                              <Phone size={14} /> Call
                            </a>
                            <a
                              className="btn btn-outline btn-sm !w-auto"
                              target="_blank"
                              rel="noreferrer"
                              href={whatsappLink(s.stationPhone)}
                            >
                              WhatsApp
                            </a>
                          </>
                        )}
                      </div>
                    </section>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
