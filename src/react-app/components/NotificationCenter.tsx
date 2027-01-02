import {
  ALERT_KEY,
  ALERT_MARKS_KEY,
  type AlertMarks,
  type AlertPrefs,
  sortAlerts,
  wantsAlert,
  withMarks,
  withoutMark,
} from "@/react-app/lib/alert-prefs";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useChangeRequests } from "@/react-app/hooks/useChangeRequests";
import { CHANGE_RULES, statusOf } from "@/react-app/lib/change-kinds";
import { paperLine } from "@/react-app/lib/customer-uploads";
import {
  openCustomerPaper,
  useCustomerInbox,
} from "@/react-app/hooks/useCustomerInbox";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { namesWaiting, onNames } from "@/react-app/lib/names";
import { setOpenAlerts } from "@/react-app/lib/open-alerts";
import {
  AGREEMENTS_KEY,
  agreementState,
  normalizeAgreements,
} from "@/react-app/lib/agreements-service";
import {
  dueList,
  standardDeadlines,
} from "@/react-app/lib/compliance-deadlines";
import { formatNumber } from "@/react-app/utils/formatUtils";
import {
  balanceOf,
  dueOf,
  stateOf,
  type SavedInvoice,
} from "@/react-app/lib/invoices";
import {
  dueAt,
  isDue,
  SCHEDULED_REMINDERS_KEY,
  type ScheduledReminder,
} from "@/react-app/lib/scheduled-reminder-service";
import { todayLocalISO } from "@/react-app/lib/dates";
/**
 * NotificationCenter.tsx
 * Aggregates real-time alerts from across the app:
 * - Low stock products (below reorder level)
 * - Overdue credit accounts
 * - Pending/uncompleted shifts
 * - Low tank levels
 * - Unpaid invoices
 * - Expired/expiring access codes
 *
 * Displays in a bell-icon dropdown in the Header.
 */
import { agingOf } from "@/react-app/lib/customer-ledger";
import type { StatementTxn } from "@/react-app/lib/credit-statement";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  Bell,
  AlertTriangle,
  TrendingDown,
  Clock,
  FileText,
  Paperclip,
  SpellCheck,
  Undo2,
  Users,
  X,
} from "lucide-react";
import {
  capacities,
  CLOUD_KEYS,
  type PriceSchedule,
  type TankCalibration,
} from "@/react-app/lib/forecourt-features";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import {
  navigateToTab,
  switchToTab,
} from "@/react-app/lib/mpesa-integration-service";
import { isWindowVisible } from "@/react-app/lib/visibility";
import { normalizeFuelType } from "@/react-app/config/pricing";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";

interface NotificationItem {
  id: string;
  type: "warning" | "danger" | "info";
  category:
    | "stock"
    | "credit"
    | "shift"
    | "tank"
    | "invoice"
    | "access"
    | "compliance"
    | "price"
    | "papers"
    | "requests"
    | "names";
  title: string;
  message: string;
  tabId?: string;
  subTab?: string;
  /** A customer's paper, opened where you are. */
  paper?: string;
  timestamp: number;
}

export default function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const { state } = useFuel();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const country = (currentStation?.country || "KE").toUpperCase();
  // Canonical fuel types (fuel_types_config, via useStationFuelTypes).
  // `state.fuelTypes` is never populated — reading it made low-tank alerts
  // silently never fire for stations that configured fuels in Fuel Type
  // Manager (the source of truth). Use the hook so notifications reflect
  // what the user actually set.
  const fuelTypeApi = useStationFuelTypes(stationId);

  const { user } = useAuth();
  const me = user?.id || "me";
  const { data: allMarks, setData: setMarks } = useCloudKV<
    Record<string, AlertMarks>
  >(ALERT_MARKS_KEY, stationId, {});
  const marks = allMarks?.[me];
  const { data: alertPrefs } = useCloudKV<AlertPrefs>(ALERT_KEY, stationId, {});
  const off = (alertPrefs?.off || []).join();
  const [twice, setTwice] = useState(namesWaiting);
  useEffect(() => onNames(() => setTwice(namesWaiting())), []);
  const papers = useCustomerInbox(stationId).list;
  const asked = useChangeRequests(stationId).list;
  const currency = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const loadedFor = useRef("");

  useEffect(() => {
    let on = true;
    async function loadNotifications() {
      // The list stays while it is read again.
      if (loadedFor.current !== (stationId || "")) {
        setNotifications([]);
        setLoading(true);
      }
      try {
        const items: NotificationItem[] = [];
        const now = Date.now();
        if (!cloudStorageService.currentUserIdSync()) return;

        // 1. Low tank levels (from FuelContext tank values + canonical fuels)
        const tankValues = state.fuelTankValuesByType || {};
        const fuelTypes = fuelTypeApi.fuelTypes;
        const sizes = capacities(
          (await cloudStorageService
            .get<TankCalibration[]>(CLOUD_KEYS.tankCalibration, stationId)
            .catch(() => null)) || [],
        );
        for (const ft of fuelTypes) {
          if (!ft.active) continue;
          const canonical =
            normalizeFuelType(ft.localName || ft.name) || ft.code || "";
          const tank = tankValues[canonical];
          if (
            tank &&
            tank.closing !== undefined &&
            tank.opening !== undefined
          ) {
            // Without the size of the tank nobody can say that it is low.
            const capacity = sizes[canonical] || 0;
            const current = Number(tank.closing) || 0;
            if (!capacity) continue;
            const pct = capacity > 0 ? (current / capacity) * 100 : 0;
            if (pct < 25) {
              items.push({
                id: `tank-${canonical}`,
                type: pct < 10 ? "danger" : "warning",
                category: "tank",
                title: `${ft.localName || canonical} is low`,
                message: `${current.toLocaleString()} L left, ${pct.toFixed(0)}% of the tank`,
                tabId: "sales",
                timestamp: now,
              });
            }
          }
        }

        // 2. Unpaid invoices (from FuelContext state)
        for (const [no, inv] of Object.entries(state.invoices || {}) as [
          string,
          SavedInvoice,
        ][]) {
          if (!inv || stateOf(inv, todayLocalISO()) !== "overdue") continue;
          const due = new Date(`${dueOf(inv)}T00:00:00`).getTime();
          const late = Math.floor((now - due) / 86_400_000);
          items.push({
            id: `invoice-${no}`,
            type: late > 30 ? "danger" : "warning",
            category: "invoice",
            title: `Overdue invoice: ${no}`,
            message: `${inv.customer?.name || inv.customerName || "No name"} owes ${formatNumber(balanceOf(inv), 2)}, ${late} ${late === 1 ? "day" : "days"} late`,
            tabId: "invoice",
            timestamp: due,
          });
        }

        // 3. Overdue credit accounts (from cloud)
        try {
          const creditAccounts = await cloudStorageService.get<any[]>(
            "credit_accounts",
            stationId,
          );
          if (Array.isArray(creditAccounts)) {
            const entries =
              (await cloudStorageService.get<StatementTxn[]>(
                "credit_transactions",
                stationId,
              )) || [];
            for (const acc of creditAccounts) {
              const age = agingOf(acc, entries, todayLocalISO());
              if (age.overdue > 0)
                items.push({
                  id: `credit-${acc.id}`,
                  type: "danger",
                  category: "credit",
                  title: `Late payment: ${acc.customerName || acc.name || "no name"}`,
                  message: `${formatNumber(age.overdue, 2)} is overdue, the oldest part for ${age.oldestDays} days`,
                  tabId: "credit",
                  subTab: "aging",
                  timestamp: now - age.oldestDays * 86400000,
                });
            }
          }
        } catch {
          // credit accounts may not exist yet
        }

        // Planned debt reminders that are waiting to be sent
        try {
          const plans =
            (await cloudStorageService.get<ScheduledReminder[]>(
              SCHEDULED_REMINDERS_KEY,
              stationId,
            )) || [];
          for (const r of plans)
            if (isDue(r, now))
              items.push({
                id: `reminder-${r.id}-${r.lastFiredAt ?? 0}`,
                type: "warning",
                category: "credit",
                title: `Remind ${r.customerName}`,
                message: "A planned payment reminder is ready to send",
                tabId: "credit",
                subTab: "reminders",
                timestamp: dueAt(r) ?? now,
              });
        } catch {
          // none planned
        }

        // Planned fuel prices: missed ones, and those of the next 24 hours
        try {
          const plans =
            (await cloudStorageService.get<PriceSchedule[]>(
              CLOUD_KEYS.priceSchedules,
              stationId,
            )) || [];
          for (const s of Array.isArray(plans) ? plans : []) {
            const at = Date.parse(s.effectiveOn);
            const missed = s.status === "missed" && now - at < 7 * 86_400_000;
            const near =
              s.status === "pending" && at > now && at - now < 86_400_000;
            if (!missed && !near) continue;
            items.push({
              id: `price-${s.id}-${s.status}`,
              type: missed ? "danger" : "info",
              category: "price",
              title: missed
                ? `Price not changed: ${s.label}`
                : `Price change soon: ${s.label}`,
              message: missed
                ? `${s.missedReason || "It was not applied"}. Open the Price Scheduler to use it now.`
                : `${formatNumber(Number(s.price), 2)} from ${new Date(at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}`,
              tabId: "fueltypes",
              subTab: "scheduler",
              timestamp: at,
            });
          }
        } catch {
          // none planned
        }

        // 4. Low stock products (from Supabase products table)
        try {
          const { getSupabaseClient } = await import("@/supabase/client");
          const client = getSupabaseClient();
          const { data: products } = await client
            .from("products")
            .select("id, name, stock_quantity, reorder_level, is_active")
            .eq("is_active", true)
            .eq("station_id", stationId || "")
            .limit(2000);
          if (Array.isArray(products)) {
            for (const p of products) {
              const stock = Number(p.stock_quantity) || 0;
              const reorder = Number(p.reorder_level) || 0;
              if (reorder > 0 && stock <= reorder) {
                items.push({
                  id: `stock-${p.id}`,
                  type: stock === 0 ? "danger" : "warning",
                  category: "stock",
                  title: `${p.name} is ${stock <= 0 ? "out of stock" : "low"}`,
                  message: `${stock} left, order at ${reorder}`,
                  tabId: "inventory",
                  timestamp: now,
                });
              }
            }
          }
        } catch {
          // products table may not be accessible
        }

        // 5. Pending shifts (from cloud)
        try {
          const shifts = await cloudStorageService.get<any[]>(
            "shift_data",
            stationId,
          );
          if (Array.isArray(shifts)) {
            for (const shift of shifts) {
              if (shift.status === "scheduled" || shift.status === "active") {
                // `startTime` is a clock time ("06:00"); the day is in `date`.
                const shiftDate = shift.date
                  ? new Date(
                      `${shift.date}T${shift.startTime || "00:00"}`,
                    ).getTime()
                  : 0;
                if (
                  shiftDate &&
                  shiftDate < now &&
                  shift.status === "scheduled"
                ) {
                  items.push({
                    id: `shift-${shift.id}`,
                    type: "info",
                    category: "shift",
                    title: `Shift not started: ${shift.employeeName || "no name"}`,
                    message: `It was planned for ${shift.date}`,
                    tabId: "team",
                    subTab: "shifts",
                    timestamp: shiftDate,
                  });
                }
              }
            }
          }
        } catch {
          // shift data may not exist
        }

        // 6. Compliance document expiry (permits/licenses tracked in the
        // Compliance tab — cloud key `compliance_documents`)
        try {
          const complianceDocs = await cloudStorageService.get<any[]>(
            "compliance_documents",
            stationId,
          );
          if (Array.isArray(complianceDocs)) {
            for (const doc of complianceDocs) {
              if (!doc?.expiryDate) continue;
              const exp = new Date(`${doc.expiryDate}T23:59:59`).getTime();
              if (Number.isNaN(exp)) continue;
              const daysLeft = Math.floor((exp - now) / (1000 * 60 * 60 * 24));
              const reminderDays = Number(doc.reminderDays) || 30;
              if (daysLeft < 0) {
                items.push({
                  id: `compliance-${doc.id}`,
                  type: "danger",
                  category: "compliance",
                  title: `Expired: ${doc.name || "Compliance document"}`,
                  message: `It ended on ${doc.expiryDate}, ${-daysLeft} ${daysLeft === -1 ? "day" : "days"} ago. Add the new one in My Documents.`,
                  tabId: "regional",
                  subTab: "documents",
                  timestamp: exp,
                });
              } else if (daysLeft <= reminderDays) {
                items.push({
                  id: `compliance-${doc.id}`,
                  type: "warning",
                  category: "compliance",
                  title: `Expiring: ${doc.name || "Compliance document"}`,
                  message: daysLeft
                    ? `In ${daysLeft} ${daysLeft === 1 ? "day" : "days"}, on ${doc.expiryDate}`
                    : "Today is its last day",
                  tabId: "regional",
                  subTab: "documents",
                  timestamp: exp,
                });
              }
            }
          }
        } catch {
          // compliance documents may not exist
        }

        // 7. Taxes and fees with a fixed day, and agreements that end.
        try {
          const today = todayLocalISO();
          const [done, agreements] = await Promise.all([
            cloudStorageService.get<any>("compliance_done", stationId),
            cloudStorageService.get<unknown>(AGREEMENTS_KEY, stationId),
          ]);
          const hidden: string[] = done?.hidden || [];
          const ticks = done?.done || {};
          for (const d of dueList(
            [
              ...standardDeadlines(country).filter(
                (x) => !hidden.includes(x.id),
              ),
              ...(Array.isArray(done?.custom) ? done.custom : []),
            ],
            ticks,
            today,
          )) {
            // Late ones only where the list is in use: nobody else ticked them.
            const late = d.days < 0 && Object.keys(ticks).length > 0;
            if (d.done || d.days > 5 || (d.days < 0 && !late)) continue;
            items.push({
              id: `due-${d.deadline.id}-${d.at}`,
              type: late ? "danger" : "warning",
              category: "compliance",
              title: `${late ? "Late" : "Due soon"}: ${d.deadline.name}`,
              message: late
                ? `${-d.days} days late (${d.at})`
                : d.days
                  ? `In ${d.days} days (${d.at})`
                  : "Today",
              tabId: "regional",
              subTab: "deadlines",
              timestamp: new Date(`${d.at}T12:00:00`).getTime(),
            });
          }
          for (const a of normalizeAgreements(agreements)) {
            const where = agreementState(a, today);
            if (where !== "soon" && where !== "over") continue;
            items.push({
              id: `agreement-${a.id}`,
              type: where === "over" ? "danger" : "warning",
              category: "compliance",
              title: `${where === "over" ? "Ran out" : "Ends soon"}: ${a.title}`,
              message: `It ${where === "over" ? "ended" : "ends"} on ${a.endDate}`,
              tabId: "agreements",
              timestamp: new Date(`${a.endDate}T12:00:00`).getTime(),
            });
          }
        } catch {
          // the others are still shown
        }

        if (!on) return;
        // What is late first, and the newest first within that.
        const weight = { danger: 0, warning: 1, info: 2 };
        items.sort(
          (a, b) =>
            weight[a.type] - weight[b.type] || b.timestamp - a.timestamp,
        );
        loadedFor.current = stationId || "";
        setNotifications(
          items.filter((n) => wantsAlert({ off: off.split(",") }, n.category)),
        );
      } catch {
        // silently fail — notifications are non-critical
      } finally {
        if (on) setLoading(false);
      }
    }

    loadNotifications();
    // A saved change can settle an alert: look again soon after it.
    let soon: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      clearTimeout(soon);
      soon = setTimeout(loadNotifications, 1500);
    };
    window.addEventListener("fuelpro:activity", changed);
    // Refresh every 60 seconds — skip the work (and its Supabase reads)
    // while the tab is hidden/backgrounded; the visibilitychange sync in
    // cloud-storage-service + StationContext refreshes on return.
    const interval = setInterval(() => {
      if (!isWindowVisible()) return;
      loadNotifications();
    }, 60000);
    return () => {
      on = false;
      clearTimeout(soon);
      window.removeEventListener("fuelpro:activity", changed);
      clearInterval(interval);
    };
  }, [
    state.fuelTankValuesByType,
    state.invoices,
    state.fuelTypes,
    stationId,
    fuelTypeApi.fuelTypes,
    off,
    country,
  ]);

  // Close on a click outside and with Escape.
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => {
      if (!dropdownRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", click);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", click);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const [showHidden, setShowHidden] = useState(false);
  const all = useMemo(
    () => [
      // What a customer sent comes first: somebody waits for an answer.
      ...(wantsAlert({ off: off.split(",") }, "papers") ? papers : [])
        .filter((u) => u.status === "new")
        .map<NotificationItem>((u) => ({
          id: `paper-${u.id}`,
          type: "warning",
          category: "papers",
          title: `${u.customerName} sent a paper`,
          message: `${paperLine(u, currency)}. Look at it and decide.`,
          paper: u.id,
          timestamp: Date.parse(u.at),
        })),
      ...(wantsAlert({ off: off.split(",") }, "requests") ? asked : [])
        .filter((r) => statusOf(r) === "waiting")
        .map<NotificationItem>((r) => ({
          id: `request-${r.id}`,
          type: "warning",
          category: "requests",
          title: `${r.name} asks for a change`,
          message: `${CHANGE_RULES[r.kind].label}. Without your approval nothing changes.`,
          tabId: "team",
          subTab: "requests",
          timestamp: Date.parse(r.at),
        })),
      ...(twice && wantsAlert({ off: off.split(",") }, "names")
        ? [
            {
              id: `names-${twice}`,
              type: "info" as const,
              category: "names" as const,
              title: `${twice} ${twice === 1 ? "name is" : "names are"} written in several ways`,
              message:
                "They may be counted as two. Correct them under Settings, Names and spelling.",
              tabId: "settings",
              subTab: "names",
              timestamp: 0,
            },
          ]
        : []),
      ...notifications,
    ],
    [notifications, papers, asked, off, currency, twice],
  );
  const { shown, hidden, unread } = useMemo(
    () => sortAlerts(all, marks),
    [all, marks],
  );
  useEffect(() => setOpenAlerts(all), [all]);
  const dangerCount = unread.filter((n) => n.type === "danger").length;
  const mark = (kind: "read" | "hidden", list: NotificationItem[]) =>
    setMarks((all) => ({
      ...(all || {}),
      [me]: withMarks(all?.[me], kind, list),
    }));
  const open1 = (n: NotificationItem) => {
    mark("read", [n]);
    if (n.paper) openCustomerPaper(n.paper);
    else if (n.tabId)
      if (n.subTab) navigateToTab(n.tabId, { subTab: n.subTab });
      else switchToTab(n.tabId);
    setOpen(false);
  };

  const typeIcon = (category: NotificationItem["category"]) => {
    switch (category) {
      case "stock":
        return <TrendingDown size={16} className="text-orange-500" />;
      case "credit":
        return <AlertTriangle size={16} className="text-red-500" />;
      case "shift":
        return <Clock size={16} className="text-blue-500" />;
      case "tank":
        return <AlertTriangle size={16} className="text-amber-500" />;
      case "invoice":
        return <FileText size={16} className="text-red-500" />;
      case "access":
        return <Users size={16} className="text-indigo-500" />;
      case "names":
        return <SpellCheck size={16} className="text-emerald-600" />;
      case "papers":
        return <Paperclip size={16} className="text-emerald-600" />;
      case "price":
        return <Clock size={16} className="text-amber-600" />;
      case "compliance":
        return <FileText size={16} className="text-amber-600" />;
    }
  };

  const row = (n: NotificationItem, away: boolean) => {
    const seen = !unread.includes(n);
    return (
      <li
        key={n.id}
        className="flex items-start border-b border-gray-100 last:border-0 dark:border-white/10"
      >
        <button
          type="button"
          onClick={() => open1(n)}
          className="flex min-w-0 flex-1 items-start gap-3 py-3 pl-4 text-left hover:bg-gray-50 dark:hover:bg-white/5"
        >
          <span className="mt-0.5 shrink-0">{typeIcon(n.category)}</span>
          <span className="min-w-0 flex-1">
            <span
              className={`block break-words text-sm text-gray-900 dark:text-white ${seen ? "" : "font-semibold"}`}
            >
              {n.title}
              {!seen && <span className="sr-only"> (new)</span>}
            </span>
            <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-300">
              {n.message}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() =>
            away
              ? setMarks((all) => ({
                  ...(all || {}),
                  [me]: withoutMark(all?.[me], n.id),
                }))
              : mark("hidden", [n])
          }
          className="flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-white/10"
          aria-label={`${away ? "Show again" : "Hide"}: ${n.title}`}
          title={away ? "Show again" : "Hide until it changes"}
        >
          {away ? <Undo2 size={15} /> : <X size={15} />}
        </button>
      </li>
    );
  };
  const list = showHidden ? hidden : shown;
  const footer =
    "min-h-10 rounded px-2 text-xs font-medium text-gray-700 hover:underline dark:text-gray-200";

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => {
          setShowHidden(false);
          setOpen((p) => !p);
        }}
        className="relative flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100 transition-colors hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 md:h-9 md:w-9"
        aria-label={`Notifications (${unread.length} new)`}
        aria-expanded={open}
        title="Notifications"
      >
        <Bell size={17} className="text-gray-600 dark:text-gray-300" />
        {unread.length > 0 && (
          <span
            className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
              dangerCount > 0
                ? "bg-red-600 text-white"
                : "bg-amber-400 text-gray-900"
            }`}
          >
            {unread.length > 99 ? "99+" : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed inset-x-2 top-16 z-[70] flex max-h-[75dvh] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl dark:border-white/10 dark:bg-gray-800 md:absolute md:inset-x-auto md:right-0 md:top-full md:mt-2 md:max-h-[480px] md:w-96"
        >
          <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 dark:border-white/10">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
              {showHidden ? "Hidden notifications" : "Notifications"}
            </h3>
            <span className="text-xs text-gray-600 dark:text-gray-300">
              {showHidden
                ? `${hidden.length} hidden`
                : unread.length
                  ? `${unread.length} new, ${shown.length} open`
                  : shown.length
                    ? `${shown.length} open`
                    : ""}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && !all.length ? (
              <p className="p-8 text-center text-sm text-gray-600 dark:text-gray-300">
                Looking…
              </p>
            ) : list.length === 0 ? (
              <p className="p-8 text-center text-sm text-gray-600 dark:text-gray-300">
                {showHidden
                  ? "Nothing is hidden."
                  : "Nothing needs your attention."}
              </p>
            ) : (
              <ul>{list.map((n) => row(n, showHidden))}</ul>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 border-t border-gray-200 px-2 py-1 dark:border-white/10">
            {!showHidden && unread.length > 0 && (
              <button
                type="button"
                className={footer}
                onClick={() => mark("read", shown)}
              >
                Mark all as read
              </button>
            )}
            {(hidden.length > 0 || showHidden) && (
              <button
                type="button"
                className={footer}
                onClick={() => setShowHidden((v) => !v)}
              >
                {showHidden ? "Back" : `Hidden (${hidden.length})`}
              </button>
            )}
            <button
              type="button"
              className={`${footer} ml-auto`}
              onClick={() => {
                navigateToTab("settings", { subTab: "alerts" });
                setOpen(false);
              }}
            >
              Choose alerts
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
