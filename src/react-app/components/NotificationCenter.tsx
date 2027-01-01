import {
  ALERT_KEY,
  type AlertPrefs,
  wantsAlert,
} from "@/react-app/lib/alert-prefs";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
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
  Users,
  X,
} from "lucide-react";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import { isWindowVisible } from "@/react-app/lib/visibility";
import { normalizeFuelType } from "@/react-app/config/pricing";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { creditBalance, parseRecordDate } from "@/react-app/lib/record-fields";

interface NotificationItem {
  id: string;
  type: "warning" | "danger" | "info";
  category:
    "stock" | "credit" | "shift" | "tank" | "invoice" | "access" | "compliance";
  title: string;
  message: string;
  tabId?: string;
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

  const { data: alertPrefs } = useCloudKV<AlertPrefs>(ALERT_KEY, stationId, {});
  const off = (alertPrefs?.off || []).join();
  useEffect(() => setOpenAlerts(notifications), [notifications]);

  useEffect(() => {
    async function loadNotifications() {
      setLoading(true);
      try {
        const items: NotificationItem[] = [];
        const now = Date.now();
        const ownerId = cloudStorageService.currentUserIdSync();
        if (!ownerId) {
          setLoading(false);
          return;
        }

        // 1. Low tank levels (from FuelContext tank values + canonical fuels)
        const tankValues = state.fuelTankValuesByType || {};
        const fuelTypes = fuelTypeApi.fuelTypes;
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
            const capacity = tank.opening || 10000;
            const current = tank.closing || 0;
            const pct = capacity > 0 ? (current / capacity) * 100 : 0;
            if (pct < 25) {
              items.push({
                id: `tank-${canonical}`,
                type: pct < 10 ? "danger" : "warning",
                category: "tank",
                title: `Low Tank: ${ft.localName || canonical}`,
                message: `${current.toLocaleString()}L remaining (${pct.toFixed(0)}% full)`,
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
                  title: `Overdue Credit: ${acc.customerName || acc.name}`,
                  message: `${age.overdue.toLocaleString()} is overdue, the oldest part for ${age.oldestDays} days`,
                  tabId: "credit",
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
                timestamp: dueAt(r) ?? now,
              });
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
            .limit(50);
          if (Array.isArray(products)) {
            for (const p of products) {
              const stock = Number(p.stock_quantity) || 0;
              const reorder = Number(p.reorder_level) || 0;
              if (reorder > 0 && stock <= reorder) {
                items.push({
                  id: `stock-${p.id}`,
                  type: stock === 0 ? "danger" : "warning",
                  category: "stock",
                  title: `Low Stock: ${p.name}`,
                  message: `${stock} units left (reorder at ${reorder})`,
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
                    title: `Overdue Shift: ${shift.employeeName || "Unknown"}`,
                    message: `Was scheduled to start ${new Date(shiftDate).toLocaleDateString()}`,
                    tabId: "team",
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
                  message: `${doc.permitType || "Permit"} expired ${-daysLeft} day(s) ago${doc.autoRenew ? " — auto-renewal request generated" : ""}`,
                  tabId: "regional",
                  timestamp: exp,
                });
              } else if (daysLeft <= reminderDays) {
                items.push({
                  id: `compliance-${doc.id}`,
                  type: "warning",
                  category: "compliance",
                  title: `Expiring: ${doc.name || "Compliance document"}`,
                  message: `${doc.permitType || "Permit"} expires in ${daysLeft} day(s) (${doc.expiryDate})`,
                  tabId: "regional",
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

        // Sort by timestamp descending
        items.sort((a, b) => b.timestamp - a.timestamp);
        setNotifications(
          items.filter((n) => wantsAlert({ off: off.split(",") }, n.category)),
        );
      } catch {
        // silently fail — notifications are non-critical
      } finally {
        setLoading(false);
      }
    }

    loadNotifications();
    // Refresh every 60 seconds — skip the work (and its Supabase reads)
    // while the tab is hidden/backgrounded; the visibilitychange sync in
    // cloud-storage-service + StationContext refreshes on return.
    const interval = setInterval(() => {
      if (!isWindowVisible()) return;
      loadNotifications();
    }, 60000);
    return () => clearInterval(interval);
  }, [
    state.fuelTankValuesByType,
    state.invoices,
    state.fuelTypes,
    stationId,
    fuelTypeApi.fuelTypes,
    off,
    country,
  ]);

  // Close on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [open]);

  const unreadCount = notifications.length;
  const dangerCount = useMemo(
    () => notifications.filter((n) => n.type === "danger").length,
    [notifications],
  );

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
      case "compliance":
        return <FileText size={16} className="text-amber-600" />;
    }
  };

  const handleDismiss = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setOpen((p) => !p)}
        className="relative h-9 w-9 flex items-center justify-center rounded-lg bg-gray-100 dark:bg-white/5 hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
        aria-label={`Notifications (${unreadCount} unread)`}
        title="Notifications"
      >
        <Bell size={16} className="text-gray-600 dark:text-gray-300" />
        {unreadCount > 0 && (
          <span
            className={`absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center ${
              dangerCount > 0 ? "bg-red-500" : "bg-amber-500"
            }`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 z-50 max-h-[480px] overflow-hidden flex flex-col">
          {/* Header */}
          <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
            <h3 className="font-semibold text-sm text-gray-900 dark:text-white">
              Notifications
            </h3>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {unreadCount > 0 ? `${unreadCount} active` : "All clear"}
            </span>
          </div>

          {/* List */}
          <div className="overflow-y-auto flex-1">
            {loading ? (
              <div className="p-8 text-center text-sm text-gray-400 dark:text-gray-500">
                Loading notifications...
              </div>
            ) : notifications.length === 0 ? (
              <div className="p-8 text-center">
                <Bell
                  size={32}
                  className="mx-auto mb-2 text-gray-300 dark:text-gray-600"
                />
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  No active notifications
                </p>
                <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                  You're all caught up!
                </p>
              </div>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  onClick={() => {
                    if (n.tabId) switchToTab(n.tabId);
                    setOpen(false);
                  }}
                  className="w-full px-4 py-3 flex items-start gap-3 hover:bg-gray-50 dark:hover:bg-white/5 border-b border-gray-100 dark:border-gray-700/50 text-left transition-colors group"
                >
                  <div className="flex-shrink-0 mt-0.5">
                    {typeIcon(n.category)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                      {n.title}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      {n.message}
                    </p>
                  </div>
                  <button
                    onClick={(e) => handleDismiss(n.id, e)}
                    className="flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-gray-200 dark:hover:bg-white/10"
                    aria-label="Dismiss"
                  >
                    <X size={14} className="text-gray-400" />
                  </button>
                </button>
              ))
            )}
          </div>

          {/* Footer */}
          {notifications.length > 0 && (
            <div className="px-4 py-2 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
              <button
                onClick={() => setNotifications([])}
                className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Mark all as read
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
