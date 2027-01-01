import { useState, useEffect, useRef } from "react";
import { parseInputNumber } from "@/react-app/utils/inputUtils";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { useAuth } from "@/react-app/context/AuthContext";
import {
  CANONICAL_FUEL_TYPES,
  isSameFuelType,
} from "@/react-app/config/pricing";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import { ensurePriceChangeAAL2 } from "@/react-app/lib/price-security";
import {
  Monitor,
  Plus,
  Trash2,
  Edit3,
  Save,
  X,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  History,
  RefreshCw,
  Fuel,
  TrendingUp,
  TrendingDown,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { useStationRegulator } from "@/react-app/hooks/useStationRegulator";
import { useStations } from "@/react-app/context/StationContext";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { useFuel } from "@/react-app/context/FuelContext";
import { boardFromFuelList } from "@/react-app/lib/price-board-sync";
import { regulatorRows } from "@/react-app/lib/regulator-price";
import { recordPriceChange } from "@/react-app/lib/price-history";
import { emit } from "@/react-app/lib/automation-engine";
import { todayLocalISO } from "@/react-app/lib/dates";

export interface PriceEntry {
  id: string;
  fuelType: string;
  grade: string;
  price: number;
  previousPrice: number;
  currency: string;
  displayOrder: number;
  isActive: boolean;
  effectiveDate: string;
  updatedBy: string;
  updatedAt: string;
  /** "user" = explicitly set by the owner/manager (never auto-overwritten);
   *  "scheduled" = applied by the Price Scheduler (never auto-overwritten);
   *  "auto" = last set by the EPRA/regulator auto-sync (may be refreshed). */
  source?: "user" | "scheduled" | "auto";
  /** Hidden from customers on this board only. */
  hidden?: boolean;
}

interface PriceHistory {
  id: string;
  priceEntryId: string;
  oldPrice: number;
  newPrice: number;
  changedBy: string;
  reason: string;
  changedAt: string;
}

const STORAGE_KEY = "fuelpro_priceboard_v2";
const HISTORY_KEY = "fuelpro_price_history_v2";
const CLOUD_KEY = "priceboard_data";
const CLOUD_HISTORY_KEY = "price_history_data";

// Fuel-type labels are the CANONICAL labels from pricing.ts so that
// PriceBoard prices line up with Dashboard/POS/FuelTracker pricing.
const FUEL_GRADES: Record<string, string[]> = {
  [CANONICAL_FUEL_TYPES.petrol.label]: ["Regular", "Premium", "V-Power"],
  [CANONICAL_FUEL_TYPES.diesel.label]: ["Regular", "Premium", "Bio-Diesel"],
  [CANONICAL_FUEL_TYPES.kerosene.label]: ["Standard", "Premium"],
  [CANONICAL_FUEL_TYPES.lpg.label]: ["3kg", "6kg", "13kg", "25kg"],
};

/**
 * Resolve grades only for a known configured fuel type. Unknown fuel identity
 * must remain unknown; silently turning it into Petrol grades creates records
 * that look valid but belong to the wrong product.
 */
function gradesFor(fuelType: string | undefined): string[] {
  if (fuelType && FUEL_GRADES[fuelType]) return FUEL_GRADES[fuelType];
  return [];
}

/**
 * Normalize a price entry from cloud/localStorage so it always has every
 * field the UI expects. Cloud data may be partial (from older app versions,
 * API imports, or cross-device sync where the record was created with a
 * subset of fields). Without this, rendering crashes with
 * "Cannot read properties of undefined (reading 'toFixed')" etc.
 */
function normalizePriceEntry(
  p: Partial<PriceEntry> | null | undefined,
): PriceEntry {
  const id =
    p?.id || `pb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // Accept any non-empty fuel type (incl. custom fuels not in FUEL_GRADES);
  // fall back to the canonical petrol label only when missing.
  const fuelType = p?.fuelType || CANONICAL_FUEL_TYPES.petrol.label;
  const grades = gradesFor(fuelType);
  const grade =
    p?.grade && grades.includes(p.grade) ? p.grade : grades[0] || "Regular";
  return {
    id,
    fuelType,
    grade,
    price: typeof p?.price === "number" ? p.price : 0,
    previousPrice: typeof p?.previousPrice === "number" ? p.previousPrice : 0,
    currency: p?.currency ?? "",
    displayOrder: typeof p?.displayOrder === "number" ? p.displayOrder : 0,
    isActive: typeof p?.isActive === "boolean" ? p.isActive : false,
    effectiveDate: p?.effectiveDate ?? "",
    updatedBy: p?.updatedBy ?? "",
    updatedAt: p?.updatedAt ?? "",
    source:
      p?.source === "user" || p?.source === "auto" || p?.source === "scheduled"
        ? p.source
        : "auto",
    ...(p?.hidden ? { hidden: true } : {}),
  };
}

function normalizePriceHistory(
  h: Partial<PriceHistory> | null | undefined,
): PriceHistory {
  const id =
    h?.id || `ph_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    priceEntryId: h?.priceEntryId ?? "",
    oldPrice: typeof h?.oldPrice === "number" ? h.oldPrice : 0,
    newPrice: typeof h?.newPrice === "number" ? h.newPrice : 0,
    changedBy: h?.changedBy ?? "",
    reason: h?.reason ?? "",
    changedAt: h?.changedAt ?? "",
  };
}

function normalizePriceEntries(arr: unknown): PriceEntry[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((p) => normalizePriceEntry(p as Partial<PriceEntry>));
}

function normalizePriceHistoryList(arr: unknown): PriceHistory[] {
  if (!Array.isArray(arr)) return [];
  return arr.map((h) => normalizePriceHistory(h as Partial<PriceHistory>));
}

function loadPrices(): PriceEntry[] {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizePriceEntries(JSON.parse(saved));
  } catch {
    /* ignore */
  }
  return [];
}

function loadHistory(): PriceHistory[] {
  try {
    const saved = localStorage.getItem(HISTORY_KEY);
    if (saved) return normalizePriceHistoryList(JSON.parse(saved));
  } catch {
    /* ignore */
  }
  return [];
}

export default function PriceBoard() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { syncPriceToFuelTypes } = useFuel();
  // Derive the fuel-type options from the station's configured Fuel Types
  // (fuel_types_config) so the Price Board is no longer limited to the
  // hardcoded petrol/diesel/kerosene/LPG set. Any fuel the user added in
  // Fuel Type Manager (V-Power, CNG, custom) appears here.
  const fuelTypeApi = useStationFuelTypes(stationId);
  const fuelTypeOptions = (() => {
    const configured = fuelTypeApi.activeFuelTypes.map((ft) => ft.name);
    if (configured.length > 0) return configured;
    // Fallback to the canonical FUEL_GRADES keys when no fuel types are
    // configured yet (legacy station / first run) so the dropdown is never
    // empty.
    return Object.keys(FUEL_GRADES);
  })();
  const [prices, setPrices] = useState<PriceEntry[]>(() => {
    const cloudCached = cloudStorageService.getCached<unknown[]>(
      "priceboard_data",
      stationId,
    );
    if (Array.isArray(cloudCached)) return normalizePriceEntries(cloudCached);
    // No station-scoped cloud cache means unknown; never hydrate operational
    // prices from an unscoped localStorage record belonging to another session.
    return [];
  });
  const [history, setHistory] = useState<PriceHistory[]>(() => {
    const cloudCached = cloudStorageService.getCached<unknown[]>(
      "price_history_data",
      stationId,
    );
    if (Array.isArray(cloudCached))
      return normalizePriceHistoryList(cloudCached);
    return [];
  });
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [notification, setNotification] = useState<{
    message: string;
    type: "success" | "warning";
  } | null>(null);
  const [formData, setFormData] = useState<Partial<PriceEntry>>({
    fuelType: CANONICAL_FUEL_TYPES.petrol.label,
    grade: "Regular",
    price: 0,
    currency: getCurrencySymbol(),
    displayOrder: 0,
    isActive: true,
    effectiveDate: todayLocalISO(),
  });
  const [changeReason, setChangeReason] = useState("");

  // Prevents save effects from overwriting cloud data with default state
  // before the initial cloud load completes (cross-device overwrite race).
  const cloudLoadCompleteRef = useRef(false);
  // Echo guard: prevents the async cloud-load effect from overwriting
  // uncommitted local edits (price changes the user just made).
  const localModifiedRef = useRef(false);
  const pricesRef = useRef(prices);
  pricesRef.current = prices;
  // True once the initial cloud load has completed (drives the seed-from-fuel-
  // types effect so it never races the cloud load and gets overwritten).
  const [cloudLoaded, setCloudLoaded] = useState(false);

  const regulator = useStationRegulator();
  const epraNote = (() => {
    if (!regulator.official) return null;
    const rows = regulatorRows(
      fuelTypeApi.fuelTypes,
      regulator.official.prices,
    );
    if (!rows.length) return null;
    const off = rows.filter((r) => r.price !== r.official);
    return {
      same: !off.length,
      text: off.length
        ? `${off.map((r) => r.name).join(", ")}: not EPRA's price for ${regulator.official.town}`
        : `Same as EPRA's prices for ${regulator.official.town}`,
    };
  })();

  // Regulator/market results are advisory only. This component never
  // silently writes them into the station's operational price board.
  // Actual price changes require explicit confirmation and are audited server-side.

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prices));
    if (!cloudLoadCompleteRef.current) return; // skip until cloud load done
    cloudStorageService.set(CLOUD_KEY, prices, stationId).catch(() => {});
  }, [prices, stationId]);
  // Rate History is persisted only by price-history.ts. Keeping a local
  // copy for the modal is fine, but this component must never write that
  // shared cloud row because another source/device can update it concurrently.
  useEffect(() => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  }, [history]);

  // Load from cloud on mount (cross-device sync)
  useEffect(() => {
    if (!user) return;
    cloudLoadCompleteRef.current = false;
    localModifiedRef.current = false;
    let cancelled = false;
    (async () => {
      try {
        const cloudPrices = await cloudStorageService.get<PriceEntry[]>(
          CLOUD_KEY,
          stationId,
        );
        if (!cancelled && cloudPrices && !localModifiedRef.current)
          setPrices(normalizePriceEntries(cloudPrices));
        const cloudHistory = await cloudStorageService.get<PriceHistory[]>(
          CLOUD_HISTORY_KEY,
          stationId,
        );
        if (!cancelled && cloudHistory && !localModifiedRef.current)
          setHistory(normalizePriceHistoryList(cloudHistory));
      } finally {
        if (!cancelled) {
          cloudLoadCompleteRef.current = true;
          setCloudLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, stationId]);

  // Post-load flush: if the user made changes before/during the cloud load,
  // re-push the latest local state to cloud so it's not lost.
  useEffect(() => {
    if (cloudLoaded && localModifiedRef.current) {
      cloudStorageService
        .set(CLOUD_KEY, pricesRef.current, stationId)
        .catch(() => {});
    }
  }, [cloudLoaded, stationId]);

  // RECONCILE FROM FUEL TYPES: fuel_types_config is the station-level
  // source of truth for the current operational price. The board remains a
  // presentation/editing surface, but it must never display a stale price
  // after a refresh or cross-device update.
  useEffect(() => {
    if (!cloudLoaded || !fuelTypeApi.fuelTypes.length) return;
    setPrices((prev) =>
      boardFromFuelList(prev, fuelTypeApi.fuelTypes, getCurrencySymbol()),
    );
  }, [fuelTypeApi.fuelTypes, cloudLoaded]);
  const showNotification = (
    message: string,
    type: "success" | "warning" = "success",
  ) => {
    setNotification({ message, type });
    setTimeout(() => setNotification(null), 3000);
  };

  const handleSave = async () => {
    if (
      !formData.fuelType ||
      !formData.grade ||
      !(Number(formData.price) > 0)
    ) {
      showNotification("Fuel type, grade, and price are required", "warning");
      return;
    }
    localModifiedRef.current = true;
    const current = editingId
      ? prices.find((p) => p.id === editingId)
      : undefined;
    const requestedPrice = Number(formData.price);
    if (!current || current.price !== requestedPrice) {
      try {
        if (!(await ensurePriceChangeAAL2())) return;
      } catch (error) {
        showNotification(
          error instanceof Error
            ? error.message
            : "Price change was not confirmed",
          "warning",
        );
        return;
      }
    }
    if (editingId) {
      const old = prices.find((p) => p.id === editingId);
      setPrices((prev) =>
        prev.map((p) =>
          p.id === editingId
            ? {
                ...p,
                ...(formData as PriceEntry),
                previousPrice: old?.price || p.price,
                updatedAt: new Date().toISOString(),
                updatedBy: "Manager",
                // Mark as user-set so the EPRA/regulator auto-sync never
                // overwrites a price the owner/manager explicitly chose.
                source: "user",
              }
            : p,
        ),
      );
      // Log history
      if (old && old.price !== formData.price) {
        const newHistory: PriceHistory = {
          id: `ph_${Date.now()}`,
          priceEntryId: editingId,
          oldPrice: old.price,
          newPrice: formData.price!,
          changedBy: "Manager",
          reason: changeReason || "Price update",
          changedAt: new Date().toISOString(),
        };
        setHistory((prev) => [newHistory, ...prev].slice(0, 500));
        void recordPriceChange({
          fuelType: formData.fuelType!,
          oldPrice: old.price,
          newPrice: Number(formData.price),
          changedBy: "Manager",
          reason: changeReason || "Price update",
          stationId,
          priceEntryId: editingId,
        });

        // Notify the automation engine that a fuel price was updated. Emitted
        // after the new price is applied so downstream reactions (price sync
        // across tabs, dashboard refresh) use the saved value.
        emit({
          type: "price:changed",
          stationId: currentStation?.id || "",
          fuelType: formData.fuelType,
          newPrice: formData.price!,
        });

        // AUTOMATICALLY sync the price to Fuel Type Manager (fuel_types_config)
        // so the two tabs stay fully consistent. Previously this was a manual
        // "Set as station price" button — the user wants changes in Price Board
        // to reflect in Fuel Types (and vice versa) automatically.
        if (formData.price && formData.price > 0) {
          syncPriceToFuelTypes(formData.fuelType, formData.price);
        }
      }
      showNotification("Price updated");
    } else {
      const newEntry: PriceEntry = {
        ...(formData as PriceEntry),
        id: `pb_${Date.now()}`,
        previousPrice: formData.price!,
        updatedBy: "Manager",
        updatedAt: new Date().toISOString(),
        source: "user",
      };
      setPrices((prev) => [...prev, newEntry]);

      // Notify the automation engine of the newly added fuel price.
      emit({
        type: "price:changed",
        stationId: currentStation?.id || "",
        fuelType: formData.fuelType,
        newPrice: formData.price!,
      });

      // Auto-sync to Fuel Type Manager for consistency.
      if (formData.price && formData.price > 0) {
        syncPriceToFuelTypes(formData.fuelType, formData.price);
      }
      showNotification("Price entry added");
    }
    setShowForm(false);
    setEditingId(null);
    setChangeReason("");
  };

  const setHidden = (entry: PriceEntry, hidden: boolean) => {
    const ft = fuelTypeApi.findFuelType(entry.fuelType);
    if (ft && !ft.active) {
      showNotification(
        `${ft.name} is switched off in Fuel Types. Switch it on there first.`,
        "warning",
      );
      return;
    }
    localModifiedRef.current = true;
    setPrices((prev) =>
      prev.map((p) =>
        p.id === entry.id ? { ...p, hidden, isActive: !hidden } : p,
      ),
    );
  };

  const handleDelete = (entry: PriceEntry) => {
    const sameFuel = prices.filter(
      (p) => p.id !== entry.id && isSameFuelType(p.fuelType, entry.fuelType),
    );
    if (fuelTypeApi.findFuelType(entry.fuelType) && !sameFuel.length) {
      // The board follows the fuel list, so a deleted row would come back.
      if (
        confirm(
          `Hide ${entry.fuelType} on the Price Board? To remove the fuel itself, delete it in Fuel Types.`,
        )
      )
        setHidden(entry, true);
      return;
    }
    if (confirm("Delete this price entry?")) {
      localModifiedRef.current = true;
      setPrices((prev) => prev.filter((p) => p.id !== entry.id));
      showNotification("Price entry deleted");
    }
  };

  const sortedPrices = [...prices].sort(
    (a, b) => (a.displayOrder || 0) - (b.displayOrder || 0),
  );

  const priceChange = (current: number, previous: number) => {
    const cur = typeof current === "number" ? current : 0;
    const prev = typeof previous === "number" ? previous : 0;
    const diff = cur - prev;
    const pct = prev > 0 ? (diff / prev) * 100 : 0;
    return { diff, pct, up: diff >= 0 };
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      {notification && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl border shadow-lg flex items-center gap-2 ${notification.type === "success" ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" : "bg-amber-500/10 border-amber-500/30 text-amber-400"}`}
        >
          {notification.type === "success" ? (
            <CheckCircle2 size={16} />
          ) : (
            <AlertTriangle size={16} />
          )}
          <span className="text-sm">{notification.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Monitor size={22} className="text-amber-500" /> Price Board
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Manage fuel prices displayed to customers
          </p>
        </div>
        <div className="flex gap-2 items-center">
          {epraNote && (
            <div className="flex items-center gap-1.5 mr-2">
              <div
                className={`w-2 h-2 rounded-full ${epraNote.same ? "bg-green-500" : "bg-amber-500"}`}
              ></div>
              <span className="text-xs text-gray-500">{epraNote.text}</span>
            </div>
          )}
          <button
            onClick={() => void fuelTypeApi.refresh()}
            disabled={fuelTypeApi.loading}
            className="px-3 py-2 bg-blue-100 dark:bg-blue-900/30 hover:bg-blue-200 dark:hover:bg-blue-900/50 text-blue-600 dark:text-blue-400 rounded-xl text-sm font-medium flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={fuelTypeApi.loading ? "animate-spin" : ""}
            />{" "}
            Refresh Prices
          </button>
          <button
            onClick={() => {
              setShowHistory(true);
              // Changes made on other screens are added to the same record.
              void cloudStorageService
                .get<PriceHistory[]>(CLOUD_HISTORY_KEY, stationId)
                .then((h) => h && setHistory(normalizePriceHistoryList(h)))
                .catch(() => {});
            }}
            className="px-3 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 rounded-xl text-sm font-medium flex items-center gap-1.5 transition-all"
          >
            <History size={14} /> History
          </button>
          <button
            onClick={() => setShowPreview(!showPreview)}
            className="px-3 py-2 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 rounded-xl text-sm font-medium flex items-center gap-1.5 transition-all"
          >
            {showPreview ? (
              <>
                <EyeOff size={14} /> Hide Preview
              </>
            ) : (
              <>
                <Eye size={14} /> Preview
              </>
            )}
          </button>
          <button
            onClick={() => {
              setShowForm(true);
              setEditingId(null);
              setFormData({
                fuelType: CANONICAL_FUEL_TYPES.petrol.label,
                grade: "Regular",
                price: 0,
                currency: getCurrencySymbol(),
                displayOrder: prices.length + 1,
                isActive: true,
                effectiveDate: todayLocalISO(),
              });
            }}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-sm font-medium flex items-center gap-2 transition-all shadow-lg shadow-amber-500/20"
          >
            <Plus size={16} /> Add Price
          </button>
        </div>
      </div>

      {/* Digital Price Board Preview */}
      {showPreview && (
        <div className="bg-gradient-to-r from-gray-900 via-gray-800 to-gray-900 rounded-2xl p-6 border border-gray-700 shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 bg-amber-500 rounded-lg flex items-center justify-center">
                <Fuel size={16} className="text-white" />
              </div>
              <span className="text-white font-bold text-lg">FuelPro</span>
            </div>
            <span className="text-gray-400 text-xs">
              {new Date().toLocaleDateString()}
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {sortedPrices
              .filter((p) => p.isActive)
              .map((price) => {
                const change = priceChange(price.price, price.previousPrice);
                return (
                  <div
                    key={price.id}
                    className="bg-white/5 backdrop-blur border border-white/10 rounded-xl p-4 text-center"
                  >
                    <p className="text-xs text-gray-400 uppercase tracking-wider">
                      {price.fuelType} {price.grade}
                    </p>
                    <p className="text-2xl font-bold text-white mt-1">
                      {price.currency || ""} {(price.price || 0).toFixed(2)}
                    </p>
                    <div
                      className={`flex items-center justify-center gap-1 mt-1 text-xs ${change.up ? "text-red-400" : "text-emerald-400"}`}
                    >
                      {change.up ? (
                        <ArrowUpRight size={12} />
                      ) : (
                        <ArrowDownRight size={12} />
                      )}
                      <span>
                        {change.pct.toFixed(1)}% ({change.diff >= 0 ? "+" : ""}
                        {change.diff.toFixed(2)})
                      </span>
                    </div>
                  </div>
                );
              })}
          </div>
          <p className="text-center text-[10px] text-gray-500 mt-3">
            Prices per liter | Subject to change without notice
          </p>
        </div>
      )}

      {/* Price Management Table */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-700/50">
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                  Order
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                  Fuel Type
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                  Grade
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400">
                  Price
                </th>
                <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400">
                  Previous
                </th>
                <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400">
                  Change
                </th>
                <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400">
                  Status
                </th>
                <th className="px-4 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedPrices.map((price) => {
                const change = priceChange(price.price, price.previousPrice);
                return (
                  <tr
                    key={price.id}
                    className="border-b border-gray-100 dark:border-gray-700/50 hover:bg-gray-50 dark:hover:bg-gray-700/20"
                  >
                    <td className="px-4 py-3 text-gray-500">
                      {price.displayOrder}
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-900 dark:text-white">
                      {price.fuelType}
                    </td>
                    <td className="px-4 py-3 text-gray-600 dark:text-gray-400">
                      {price.grade}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-gray-900 dark:text-white">
                      {price.currency || ""} {(price.price || 0).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right text-gray-500">
                      {price.currency || ""}{" "}
                      {(price.previousPrice || 0).toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={`flex items-center justify-center gap-1 text-xs ${change.up ? "text-red-500" : "text-emerald-500"}`}
                      >
                        {change.up ? (
                          <TrendingUp size={12} />
                        ) : (
                          <TrendingDown size={12} />
                        )}
                        {change.pct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        onClick={() => setHidden(price, price.isActive)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium transition-all ${price.isActive ? "bg-emerald-500/10 text-emerald-600" : "bg-gray-500/10 text-gray-500"}`}
                      >
                        {price.isActive ? "Active" : "Hidden"}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex justify-center gap-1">
                        <button
                          onClick={() => {
                            setEditingId(price.id);
                            setFormData(price);
                            setChangeReason("");
                            setShowForm(true);
                          }}
                          className="p-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-600 rounded-lg transition-colors"
                        >
                          <Edit3 size={12} />
                        </button>
                        <button
                          onClick={() =>
                            syncPriceToFuelTypes(price.fuelType, price.price)
                          }
                          className="p-1.5 bg-green-500/10 hover:bg-green-500/20 text-green-600 rounded-lg transition-colors"
                          title="Set as station price (syncs to FuelContext + Fuel Type Manager)"
                        >
                          <CheckCircle2 size={12} />
                        </button>
                        <button
                          onClick={() => handleDelete(price)}
                          aria-label={`Remove ${price.fuelType} from the board`}
                          className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-600 rounded-lg transition-colors"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {prices.length === 0 && (
          <div className="text-center py-8 text-gray-500 text-sm">
            No price entries
          </div>
        )}
      </div>

      {/* Price Change Form Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md">
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                  {editingId ? "Update" : "Add"} Price
                </h3>
                <button
                  onClick={() => setShowForm(false)}
                  className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      Fuel Type
                    </label>
                    <select
                      value={formData.fuelType}
                      onChange={(e) => {
                        const chosen = e.target.value;
                        // Pre-fill the price from the station's configured
                        // fuel type when the user hasn't entered one yet,
                        // so Price Board stays in sync with Fuel Types.
                        const configuredPrice = fuelTypeApi.getPriceFor(chosen);
                        setFormData((prev) => ({
                          ...prev,
                          fuelType: chosen,
                          grade: gradesFor(chosen)[0] || "Regular",
                          price:
                            !prev.price && configuredPrice
                              ? configuredPrice
                              : prev.price,
                        }));
                      }}
                      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                    >
                      {fuelTypeOptions.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      Grade
                    </label>
                    <select
                      value={formData.grade}
                      onChange={(e) =>
                        setFormData({ ...formData, grade: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                    >
                      {gradesFor(formData.fuelType).map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      Price *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={formData.price ?? ""}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          price: parseInputNumber(e.target.value) ?? undefined,
                        })
                      }
                      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      Currency
                    </label>
                    <select
                      value={formData.currency}
                      onChange={(e) =>
                        setFormData({ ...formData, currency: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                    >
                      {[
                        "USD",
                        "EUR",
                        "GBP",
                        "JPY",
                        "CNY",
                        "INR",
                        "AUD",
                        "CAD",
                        "CHF",
                        "SGD",
                        "HKD",
                        "NZD",
                        "AED",
                        "SAR",
                        "ZAR",
                        "BRL",
                        "MXN",
                        "RUB",
                        "TRY",
                        "KRW",
                        "IDR",
                        "MYR",
                        "THB",
                        "PHP",
                        "VND",
                        "EGP",
                        "NGN",
                        "KES",
                        "UGX",
                        "TZS",
                        "GHS",
                        "RWF",
                        "ETB",
                        "MAD",
                        "DZD",
                        "TND",
                        "PKR",
                        "BDT",
                        "LKR",
                        "NPR",
                        "ARS",
                        "CLP",
                        "COP",
                        "PEN",
                        "UYU",
                      ].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                {editingId && (
                  <div>
                    <label className="text-xs text-gray-500 mb-1 block">
                      Reason for Change
                    </label>
                    <input
                      value={changeReason}
                      onChange={(e) => setChangeReason(e.target.value)}
                      placeholder="e.g. Monthly price review"
                      className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                    />
                  </div>
                )}
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">
                    Effective Date
                  </label>
                  <input
                    type="date"
                    value={formData.effectiveDate}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        effectiveDate: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-500 mb-1 block">
                    Display Order
                  </label>
                  <input
                    type="number"
                    value={formData.displayOrder}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        displayOrder: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm dark:bg-gray-700 dark:text-white"
                  />
                </div>
                <button
                  onClick={handleSave}
                  className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-medium transition-all flex items-center justify-center gap-2"
                >
                  <Save size={16} /> Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {showHistory && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[80vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <History size={18} /> Price Change History
                </h3>
                <button
                  onClick={() => setShowHistory(false)}
                  className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="space-y-2">
                {history.map((h) => {
                  const entry = prices.find((p) => p.id === h.priceEntryId);
                  const oldPrice = h.oldPrice || 0;
                  const newPrice = h.newPrice || 0;
                  const diff = newPrice - oldPrice;
                  return (
                    <div
                      key={h.id}
                      className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700/30 rounded-lg"
                    >
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">
                          {entry?.fuelType} {entry?.grade}
                        </p>
                        <p className="text-xs text-gray-500">
                          {h.reason} &middot; {h.changedBy}
                        </p>
                      </div>
                      <div className="text-right">
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-gray-500 line-through">
                            {oldPrice.toFixed(2)}
                          </span>
                          <ArrowUpRight size={12} className="text-gray-400" />
                          <span className="text-sm font-bold text-gray-900 dark:text-white">
                            {newPrice.toFixed(2)}
                          </span>
                        </div>
                        <span
                          className={`text-xs ${diff >= 0 ? "text-red-500" : "text-emerald-500"}`}
                        >
                          {diff >= 0 ? "+" : ""}
                          {diff.toFixed(2)}
                        </span>
                        <p className="text-[10px] text-gray-400">
                          {new Date(
                            h.changedAt || Date.now(),
                          ).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
                {history.length === 0 && (
                  <p className="text-center text-gray-500 py-4">
                    No price changes recorded
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
