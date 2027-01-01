/**
 * Station Manager: all stations of a person in one place. How each is doing
 * (from its own books), its details, who can open which, stations of others,
 * its web page, and what was done.
 */
import {
  Activity,
  ArrowLeft,
  Building2,
  Globe,
  LayoutDashboard,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Empty } from "@/react-app/components/ui/Bits";
import { SectionNav } from "@/react-app/components/ui/SectionNav";
import AccessAll from "@/react-app/components/stations/AccessAll";
import Overview from "@/react-app/components/stations/Overview";
import Shared from "@/react-app/components/stations/Shared";
import StationHistory from "@/react-app/components/stations/StationHistory";
import StationList from "@/react-app/components/stations/StationList";
import StationSettings from "@/react-app/components/stations/StationSettings";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations, type Station } from "@/react-app/context/StationContext";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  stationFigures,
  type StationFigures,
} from "@/react-app/lib/station-figures";
import {
  getPendingInvites,
  subscribeToMyMemberships,
} from "@/react-app/lib/station-share-service";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const MiniSiteManager = lazy(
  () => import("@/react-app/components/MiniSiteManager"),
);

const PARTS = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "stations", label: "Stations", icon: Building2 },
  { id: "access", label: "Who can open", icon: ShieldCheck },
  { id: "shared", label: "Stations of others", icon: Share2 },
  { id: "page", label: "Web page", icon: Globe },
  { id: "history", label: "What was done", icon: Activity },
  { id: "settings", label: "Settings", icon: Settings },
] as const;
type Part = (typeof PARTS)[number]["id"];
const LAST = "fuelpro_stationmgr_subtab";
/** Names of the parts before. */
const OLD: Record<string, Part> = {
  network: "shared",
  minisite: "page",
  activity: "history",
  analytics: "overview",
};

export interface StationBook {
  owned: Station[];
  others: Station[];
  figures: Record<string, StationFigures>;
  /** Opens a station, and a tab of it when given. */
  openStation: (id: string, tab?: string, subTab?: string) => void;
}

export default function StationManager({ onClose }: { onClose?: () => void }) {
  const { user, bindings } = useAuth();
  const {
    stations,
    currentStation,
    switchStation,
    syncToBackend,
    syncFromBackend,
    isBackendSyncing,
    lastBackendSync,
  } = useStations();
  const [part, setPart] = useState<Part>(() => {
    try {
      const v = localStorage.getItem(LAST) || "";
      const now = OLD[v] || v;
      return PARTS.some((p) => p.id === now) ? (now as Part) : "overview";
    } catch {
      return "overview";
    }
  });
  const go = (p: Part) => {
    setPart(p);
    try {
      localStorage.setItem(LAST, p);
    } catch {
      /* private window */
    }
  };
  const isOwn = (s: Station) => {
    if (s.ownerId && user?.id) return s.ownerId === user.id;
    const b = bindings.find((x) => x.stationId === s.id);
    return !b || b.role === "owner";
  };
  const owned = stations.filter(isOwn);
  const others = stations.filter((s) => !isOwn(s));

  const [figures, setFigures] = useState<Record<string, StationFigures>>({});
  const ids = owned.map((s) => s.id).join();
  const load = useCallback(async () => {
    const all = await Promise.all(
      stations
        .filter((s) => ids.split(",").includes(s.id))
        .map(async (s) => [s.id, await stationFigures(s, user?.id)] as const),
    );
    setFigures(Object.fromEntries(all));
  }, [ids, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => void load(), [load]);

  const [invites, setInvites] = useState(0);
  useEffect(() => {
    if (!user?.id) return;
    const look = () =>
      void getPendingInvites().then(
        (l) => setInvites(l.length),
        () => {},
      );
    look();
    return subscribeToMyMemberships(user.id, look);
  }, [user?.id, part]);

  const [busy, setBusy] = useState(false);
  const sync = async () => {
    setBusy(true);
    try {
      await syncToBackend();
      await syncFromBackend();
      await load();
      toastSuccess("Everything is up to date.");
    } catch {
      toastError("It did not work. Check your internet.");
    } finally {
      setBusy(false);
    }
  };
  const openStation = (id: string, tab?: string, subTab?: string) => {
    const s = stations.find((x) => x.id === id);
    if (!s) return;
    if (currentStation?.id !== id) {
      switchStation(id);
      toastSuccess(`${s.name} is open now.`);
    }
    onClose?.();
    // The main screen has to be there before it can change its tab.
    if (tab)
      setTimeout(
        () => navigateToTab(tab, subTab ? { subTab } : undefined),
        400,
      );
  };
  const book: StationBook = { owned, others, figures, openStation };

  return (
    <div
      className="min-h-screen bg-gray-50 text-gray-900 dark:bg-[#0D1117] dark:text-white"
      data-ux-surface="stations"
    >
      <header className="sticky top-0 z-40 border-b border-gray-200 bg-white px-3 py-3 dark:border-gray-700 dark:bg-gray-900">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          {onClose && (
            <button
              type="button"
              aria-label="Back to the station"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-gray-300 dark:border-gray-600"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold">Station Manager</h1>
            <p className="truncate text-sm text-gray-600 dark:text-gray-300">
              {owned.length === 1
                ? owned[0].name
                : `${owned.length} stations of yours`}
              {others.length > 0 && `, ${others.length} of others`}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={busy || isBackendSyncing}
            title={
              lastBackendSync
                ? `Last time: ${new Date(lastBackendSync).toLocaleString("en-GB")}`
                : undefined
            }
            onClick={() => void sync()}
          >
            <RefreshCw
              size={14}
              className={busy || isBackendSyncing ? "animate-spin" : ""}
            />
            {busy || isBackendSyncing ? "Updating" : "Update"}
          </button>
        </div>
      </header>
      <div className="mx-auto max-w-6xl space-y-5 p-3 pb-24 sm:p-5">
        <SectionNav
          label="Station Manager"
          active={part}
          onChange={go}
          items={PARTS.map((p) => ({
            ...p,
            badge: p.id === "shared" ? invites : undefined,
          }))}
        />
        {part === "overview" && (
          <Overview book={book} onStations={() => go("stations")} />
        )}
        {part === "stations" && (
          <StationList book={book} onChanged={() => void load()} />
        )}
        {part === "access" && <AccessAll book={book} />}
        {part === "shared" && <Shared book={book} />}
        {part === "page" &&
          (currentStation ? (
            <Suspense fallback={null}>
              <p className="text-sm text-gray-700 dark:text-gray-200">
                The page of <b>{currentStation.name}</b>.
                {owned.length > 1 &&
                  " Open another station first to change its page."}
              </p>
              <MiniSiteManager />
            </Suspense>
          ) : (
            <Empty>Open a station first.</Empty>
          ))}
        {part === "history" && <StationHistory book={book} />}
        {part === "settings" && <StationSettings book={book} />}
      </div>
    </div>
  );
}
