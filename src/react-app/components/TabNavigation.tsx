import React, {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { useFuel, tabOrderIsCustomized } from "@/react-app/context/FuelContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { NAVIGATION_WORKSPACES } from "@/react-app/config/navigation-config";
import { getFeatureContract } from "@/react-app/config/feature-registry";
import { useConnectivity } from "@/react-app/hooks/useConnectivity";
import {
  LayoutDashboard,
  Fuel,
  Receipt,
  BarChart3,
  FileBarChart,
  CreditCard,
  Users,
  MessageCircle,
  Folder,
  Database,
  Newspaper,
  Activity,
  TrendingUp,
  ShoppingCart,
  ChevronLeft,
  ChevronRight,
  Package,
  Award,
  ClipboardList,
  LineChart,
  Wallet,
  Plug,
  Globe,
  Wrench,
  Gauge,
  Settings,
  Gamepad2,
  Boxes,
  UserRound,
  BriefcaseBusiness,
  FileSignature,
  Workflow,
  Landmark,
  SlidersHorizontal,
  Search,
  Truck,
} from "lucide-react";

interface TabNavigationProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  /** Hide the purpose/connection strip (used while the bar is stuck to the
   * top of a scrolled page so the sticky nav stays slim). */
  compact?: boolean;
}

interface NavGroup {
  id: string;
  label: string;
  description: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  tabs: string[];
}

const WORKSPACE_ICONS: Record<
  string,
  React.ComponentType<{ size?: number; className?: string }>
> = {
  home: LayoutDashboard,
  forecourt: Fuel,
  "stock-supply": Boxes,
  "sales-payments": Receipt,
  people: Users,
  finance: Landmark,
  business: Folder,
  connected: Workflow,
  administration: Settings,
  utilities: Gamepad2,
};

/**
 * Render the canonical navigation registry. The registry owns information
 * architecture; this component only handles presentation, permissions and
 * responsive scrolling.
 */
const NAV_GROUPS: NavGroup[] = NAVIGATION_WORKSPACES.map((workspace) => ({
  id: workspace.id,
  label: workspace.label,
  description: workspace.description,
  icon: WORKSPACE_ICONS[workspace.id] || Folder,
  tabs: workspace.modules,
}));

const TAB_META: Record<string, { icon: React.ReactNode; shortLabel?: string }> =
  {
    dashboard: { icon: <LayoutDashboard size={15} /> },
    pos: {
      icon: <ShoppingCart size={15} />,
      shortLabel: "POS",
    },
    sales: { icon: <BarChart3 size={15} /> },
    livetransaction: { icon: <Activity size={15} /> },
    offloading: { icon: <Fuel size={15} /> },
    delivery: { icon: <Truck size={15} /> },
    fuelsalesreport: { icon: <TrendingUp size={15} /> },
    pumpmapping: { icon: <Gauge size={15} /> },
    reports: { icon: <FileBarChart size={15} /> },
    analytics: { icon: <LineChart size={15} /> },
    audit: { icon: <ClipboardList size={15} /> },
    invoice: { icon: <Receipt size={15} /> },
    credit: { icon: <Wallet size={15} /> },
    customers: { icon: <Award size={15} /> },
    communication: { icon: <MessageCircle size={15} /> },
    inventory: { icon: <Package size={15} /> },
    fueltypes: { icon: <Fuel size={15} /> },
    suppliers: { icon: <Truck size={15} /> },
    maintenance: { icon: <Wrench size={15} /> },
    "price-finder": { icon: <Search size={15} /> },
    mpesa: { icon: <CreditCard size={15} /> },
    payroll: { icon: <Users size={15} /> },
    expenses: { icon: <Receipt size={15} /> },
    projtime: { icon: <BriefcaseBusiness size={15} /> },
    team: { icon: <Users size={15} /> },
    documents: { icon: <Folder size={15} /> },
    webstudio: { icon: <Globe size={15} /> },
    agreements: { icon: <FileSignature size={15} /> },
    news: { icon: <Newspaper size={15} /> },
    integration: { icon: <Plug size={15} /> },
    automation: { icon: <Activity size={15} /> },
    terminal: { icon: <Landmark size={15} /> },
    data: { icon: <Database size={15} /> },
    regional: { icon: <Globe size={15} /> },
    subscription: { icon: <CreditCard size={15} /> },
    settings: { icon: <Settings size={15} /> },
    videogames: { icon: <Gamepad2 size={15} /> },
  };

const HIDDEN_LEGACY_IDS = new Set([
  "debt",
  "shifts",
  "quality",
  "priceboard",
  "docconverter",
  "purchases",
  "sales-invoices",
  "fuelsalesreport",
  "integrations-settings",
]);

function TabNavigation({
  activeTab,
  onTabChange,
  compact = false,
}: TabNavigationProps) {
  const { state } = useFuel();
  const { canAccessTab } = usePermissions();
  const connectivity = useConnectivity();
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeGroup, setActiveGroup] = useState("home");
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(false);

  const visibleTabIds = useMemo(
    () =>
      new Set(
        state.tabConfigurations
          .filter((tab) => tab.visible !== false)
          .filter((tab) => !HIDDEN_LEGACY_IDS.has(tab.id))
          .filter((tab) => canAccessTab(tab.id))
          .map((tab) => tab.id),
      ),
    [state.tabConfigurations, canAccessTab],
  );

  // Tab Manager order, applied only once the person has actually reordered.
  const customOrder = useMemo(
    () =>
      tabOrderIsCustomized(state.tabConfigurations)
        ? new Map(state.tabConfigurations.map((t) => [t.id, t.order]))
        : null,
    [state.tabConfigurations],
  );

  const visibleGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => {
        const tabs = group.tabs.filter((id) => visibleTabIds.has(id));
        if (customOrder) {
          // Array.prototype.sort is stable, so ties keep workspace order.
          tabs.sort(
            (a, b) =>
              (customOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
              (customOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
          );
        }
        return { ...group, tabs };
      }).filter((group) => group.tabs.length > 0),
    [visibleTabIds, customOrder],
  );

  useEffect(() => {
    const group = visibleGroups.find((g) => g.tabs.includes(activeTab));
    if (group) setActiveGroup(group.id);
    else if (visibleGroups[0]) setActiveGroup(visibleGroups[0].id);
  }, [activeTab, visibleGroups]);

  const currentGroup =
    visibleGroups.find((group) => group.id === activeGroup) || visibleGroups[0];
  const visibleChildren = currentGroup?.tabs || [];

  const selectGroup = (group: NavGroup) => {
    setActiveGroup(group.id);
    const accessibleChild =
      group.tabs.find((id) => visibleTabIds.has(id)) || group.tabs[0];
    if (accessibleChild) onTabChange(accessibleChild);
  };

  const checkScroll = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const { scrollLeft, scrollWidth, clientWidth } = container;
    setShowLeftArrow(scrollLeft > 5);
    setShowRightArrow(scrollLeft + clientWidth < scrollWidth - 5);
  }, []);

  useEffect(() => {
    checkScroll();
    window.addEventListener("resize", checkScroll);
    return () => window.removeEventListener("resize", checkScroll);
  }, [checkScroll, currentGroup?.id, visibleChildren.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (container.scrollWidth <= container.clientWidth) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 2) return;
      e.preventDefault();
      container.scrollBy({
        left: Math.sign(delta) * 60,
        behavior: "smooth",
      });
      setTimeout(checkScroll, 150);
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [checkScroll]);

  const scroll = (amount: number) => {
    const container = containerRef.current;
    if (!container) return;
    container.scrollBy({ left: amount, behavior: "smooth" });
    setTimeout(checkScroll, 150);
  };

  if (!visibleGroups.length) return null;

  return (
    <div className="relative fp-tab-nav space-y-1">
      <div
        className="flex gap-1 overflow-x-auto md:overflow-visible md:flex-wrap border-b border-gray-200 dark:border-gray-700 pb-1"
        style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
        role="tablist"
        aria-label="FuelPro workspaces"
      >
        {visibleGroups.map((group) => {
          const Icon = group.icon;
          const selected = currentGroup?.id === group.id;
          return (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={selected}
              title={group.description}
              onClick={() => selectGroup(group)}
              className={[
                "flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm",
                "font-semibold whitespace-nowrap transition-all flex-shrink-0",
                selected
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-white/5 hover:text-gray-900 dark:hover:text-white",
              ].join(" ")}
            >
              <Icon size={15} />
              <span>{group.label}</span>
            </button>
          );
        })}
      </div>

      {!compact &&
        currentGroup &&
        activeTab &&
        getFeatureContract(activeTab) && (
          <div className="flex items-center justify-between gap-3 px-1 py-1.5 text-[10px] text-gray-500 dark:text-gray-400">
            <div className="min-w-0 flex items-center gap-2">
              <span className="font-semibold text-gray-700 dark:text-gray-300 truncate">
                {getFeatureContract(activeTab)?.purpose}
              </span>
              <span className="hidden sm:inline truncate">
                Next: {getFeatureContract(activeTab)?.primaryAction}
              </span>
            </div>
            {/* Live connection state, not a capability claim: this only reads
              "Offline" while the device has actually lost its connection. */}
            {(() => {
              const contract = getFeatureContract(activeTab);
              if (contract?.offlineMode === "none") return null;
              const supportsOffline = contract?.offlineMode === "full";
              if (connectivity.isOffline) {
                return (
                  <span className="shrink-0 rounded-full border border-amber-300 px-2 py-0.5 text-amber-700 dark:border-amber-700 dark:text-amber-300">
                    {supportsOffline
                      ? "Offline — continuing from last checkpoint"
                      : "Offline — read only"}
                  </span>
                );
              }
              if (connectivity.isDegraded) {
                return (
                  <span className="shrink-0 rounded-full border border-orange-200 px-2 py-0.5 text-orange-700 dark:border-orange-800 dark:text-orange-300">
                    Connection unstable
                  </span>
                );
              }
              return (
                <span className="shrink-0 rounded-full border border-emerald-200 px-2 py-0.5 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300">
                  Online
                </span>
              );
            })()}
          </div>
        )}

      <div className="relative">
        {showLeftArrow && (
          <button
            type="button"
            onClick={() => scroll(-150)}
            className="absolute left-0 top-0 z-10 h-full w-8 flex items-center justify-center bg-gradient-to-r from-white/95 dark:from-gray-900/95 to-transparent fp-icon-only"
            aria-label="Scroll modules left"
          >
            <ChevronLeft
              size={17}
              className="text-gray-600 dark:text-gray-400"
            />
          </button>
        )}

        <div
          ref={containerRef}
          onScroll={checkScroll}
          className="flex overflow-x-auto md:overflow-visible md:flex-wrap px-1"
          style={{
            scrollbarWidth: "none",
            msOverflowStyle: "none",
            WebkitOverflowScrolling: "touch",
          }}
          role="tablist"
          aria-label={currentGroup?.label || "Modules"}
        >
          {visibleChildren.map((id) => {
            // Labels come from the FuelContext registry (single source of
            // truth). TAB_META only carries presentation (icon/short label):
            // duplicating labels here let them drift from the registry, and
            // the old `if (!meta) return null` silently dropped any tab that
            // was not listed in this file.
            const meta = TAB_META[id];
            const configured = state.tabConfigurations.find((t) => t.id === id);
            const label = configured?.label || id;
            const selected = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onTabChange(id)}
                title={[
                  getFeatureContract(id)?.purpose ||
                    configured?.description ||
                    label,
                  getFeatureContract(id)?.primaryAction
                    ? `Primary: ${getFeatureContract(id)?.primaryAction}`
                    : "",
                  getFeatureContract(id)?.offlineMode === "full"
                    ? "Works offline from the last checkpoint"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                className={[
                  "flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm",
                  "font-medium transition-all border-b-2 flex-shrink-0",
                  selected
                    ? "text-blue-600 dark:text-blue-400 border-blue-500 bg-blue-500/5"
                    : "text-gray-600 dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/5",
                ].join(" ")}
              >
                {meta?.icon ?? <Folder size={15} />}
                <span className="whitespace-nowrap">
                  {meta?.shortLabel || label}
                </span>
              </button>
            );
          })}
        </div>

        {showRightArrow && (
          <button
            type="button"
            onClick={() => scroll(150)}
            className="absolute right-0 top-0 z-10 h-full w-8 flex items-center justify-center bg-gradient-to-l from-white/95 dark:from-gray-900/95 to-transparent fp-icon-only"
            aria-label="Scroll modules right"
          >
            <ChevronRight
              size={17}
              className="text-gray-600 dark:text-gray-400"
            />
          </button>
        )}
      </div>

      {!compact && currentGroup && (
        <div className="hidden lg:flex items-center gap-2 px-1 pt-0.5 text-[10px] text-gray-500 dark:text-gray-500">
          <SlidersHorizontal size={11} />
          <span>
            {currentGroup.description} · Open a module above; module-specific
            tools appear inside that module.
          </span>
        </div>
      )}
    </div>
  );
}

export default TabNavigation;
