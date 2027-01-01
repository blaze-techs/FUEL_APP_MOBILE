/**
 * InventoryManagement.tsx — Stock Management
 *
 * Unified stock + product management. Formerly a separate "Products" tab,
 * product catalog CRUD is now a sub-tab here ("Products") so all
 * stock-related operations live in one place.
 *
 * Wired to the automation engine: every product create/update/delete and
 * stock adjustment emits a domain event, so reorder suggestions, inventory
 * transaction audit trails, and dashboard refreshes fire automatically.
 *
 * All subcomponents are module-scoped (UPDATE-4 rule).
 */
import { byName, sameName } from "@/react-app/lib/names";
import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import {
  Search,
  Plus,
  X,
  Loader2,
  CheckCircle,
  Package,
  Trash2,
  Edit2,
  AlertCircle,
  ChevronDown,
  Download,
  Upload,
} from "lucide-react";
import { useStations } from "@/react-app/context/StationContext";
import { supabase } from "@/supabase/client";
import {
  adjustStock,
  createStockTransfer,
  processStockCount,
  recordWastage,
  fetchAllProducts,
} from "@/react-app/lib/pos-service";
import {
  getCurrencySymbol,
  getDetectedCurrency,
  getDetectedCountryCode,
  getLocaleForCountry,
} from "@/react-app/lib/currency";
import { emit, on } from "@/react-app/lib/automation-engine";
import { switchToTab } from "@/react-app/lib/mpesa-integration-service";
import TankMonitor from "@/react-app/components/TankMonitor";
import TheftAnomalyDetector from "@/react-app/components/TheftAnomalyDetector";
import AutoReplenishment from "@/react-app/components/AutoReplenishment";
import EvaporationDriftDetector from "@/react-app/components/EvaporationDriftDetector";
import ThresholdAlertRules from "@/react-app/components/ThresholdAlertRules";
import TamperAlarmLog from "@/react-app/components/TamperAlarmLog";
import ItemMovementLedger from "@/react-app/components/ItemMovementLedger";
import StockValuationReport from "@/react-app/components/StockValuationReport";
import DipToLitresCalculator from "@/react-app/components/DipToLitresCalculator";
import TankWaterTrace from "@/react-app/components/TankWaterTrace";
import AbcInventoryAnalysis from "@/react-app/components/AbcInventoryAnalysis";
import MeterProvingLog from "@/react-app/components/MeterProvingLog";
import TankTelemetry from "@/react-app/components/TankTelemetry";
import TankCalibration from "@/react-app/components/TankCalibration";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { getVATRate } from "@/react-app/config/pricing";
import { lazy, Suspense } from "react";
import { toastSuccess, toastError } from "@/react-app/lib/toast";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import {
  AdjustmentForm,
  CountForm,
  HistoryTable,
  ReordersPanel,
  TransferForm,
  WastageForm,
  isLow,
  qty,
  reorderLevel,
} from "@/react-app/components/StockForms";
import { useWindowedList } from "@/react-app/hooks/useWindowedList";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv } from "@/react-app/lib/forecourt-features";
import { requestIntake } from "@/react-app/lib/intake-read";
import SubTabBar from "@/react-app/components/SubTabBar";

const EnhancedInventoryManagement = lazy(() =>
  import("@/react-app/features/inventory-pro/EnhancedInventory").then((m) => ({
    default: m.default,
  })),
);

// Format currency — country-aware (uses the detected/station currency symbol).
// Previously hardcoded en-US with no symbol; getCurrencySymbol/getDetectedCurrency
// were imported but never used (dead imports).
const formatMoney = (amount: number) => {
  const symbol = getCurrencySymbol(getDetectedCurrency());
  return `${symbol} ${new Intl.NumberFormat(getLocaleForCountry(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0)}`;
};

// Default categories (adjustable via user preferences, but kept here as fallback)
const DEFAULT_CATEGORIES = [
  "Fuel",
  "Lubricants",
  "Accessories",
  "Services",
  "Other",
];

// Product form initial state. tax_rate is country-aware (was hardcoded 16% —
// a Kenya VAT rate — which made every new product taxable at 16% even for
// stations in countries with no VAT or a different rate, silently inflating
// POS sale totals for non-Kenyan stations).
const INITIAL_PRODUCT = {
  sku: "",
  name: "",
  description: "",
  category: "Fuel",
  unit: "pcs",
  barcode: "",
  cost_price: 0,
  selling_price: 0,
  reorder_level: 10,
  stock_quantity: 0,
  tax_rate: getVATRate(getDetectedCountryCode()),
  is_active: true,
  is_taxable: true,
};

// Tab types — "products" is the merged catalog sub-tab
type InventoryTab =
  | "products"
  | "tankmonitor"
  | "telemetry"
  | "calibration"
  | "adjustments"
  | "transfers"
  | "counts"
  | "wastage"
  | "history"
  | "reorders"
  | "enhanced"
  | "movement"
  | "valuation"
  | "dipcalc"
  | "abc"
  | "meterproving";

const TABS = [
  { id: "products", label: "Products" },
  { id: "tankmonitor", label: "Tank Monitor" },
  { id: "dipcalc", label: "Dip to Litres" },
  { id: "calibration", label: "Calibration" },
  { id: "meterproving", label: "Meter Proving" },
  { id: "telemetry", label: "Telemetry Ingest" },
  { id: "adjustments", label: "Adjustments" },
  { id: "transfers", label: "Transfers" },
  { id: "counts", label: "Counts" },
  { id: "wastage", label: "Wastage" },
  { id: "reorders", label: "Auto-Reorders" },
  { id: "history", label: "History" },
  { id: "movement", label: "Item Ledger" },
  { id: "valuation", label: "Valuation" },
  { id: "abc", label: "ABC Analysis" },
  { id: "enhanced", label: "Pro Inventory" },
] as const;

// ─── Products sub-tab subcomponents (merged from ProductsManagement) ─────

const ProductRow = ({
  product,
  onEdit,
  onDelete,
}: {
  product: any;
  onEdit: (product: any) => void;
  onDelete: (product: any) => void;
}) => {
  const stock = Number(product.stock_quantity) || 0;
  const cost = Number(product.cost_price) || 0;
  const price = Number(product.selling_price) || 0;
  const state =
    product.is_active === false
      ? ["Inactive", "text-gray-600 dark:text-gray-400"]
      : stock <= 0
        ? ["Out of stock", "text-red-700 dark:text-red-300"]
        : isLow(product)
          ? ["Low", "text-amber-800 dark:text-amber-300"]
          : ["In stock", "text-green-700 dark:text-green-300"];
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
      <div className="min-w-40 flex-1">
        <p className="break-words font-medium text-gray-900 dark:text-white">
          {product.name}
        </p>
        <p className="text-xs text-gray-600 dark:text-gray-300">
          {[product.sku, product.category].filter(Boolean).join(", ")}
        </p>
      </div>
      <div className="w-24 text-sm">
        <p className="font-semibold tabular-nums text-gray-900 dark:text-white">
          {qty(stock)} {product.unit}
        </p>
        <p className={`text-xs ${state[1]}`}>{state[0]}</p>
      </div>
      <div className="w-36 text-sm tabular-nums">
        <p className="font-medium text-gray-900 dark:text-white">
          {formatMoney(price)}
        </p>
        <p
          className={`text-xs ${price > 0 && price < cost ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-300"}`}
        >
          {cost > 0
            ? `cost ${formatMoney(cost)}, margin ${price > 0 ? (((price - cost) / price) * 100).toFixed(0) : 0}%`
            : "no cost price"}
        </p>
      </div>
      <div className="ml-auto flex">
        <button
          type="button"
          aria-label={`Edit ${product.name}`}
          onClick={() => onEdit(product)}
          className="p-2 text-gray-600 dark:text-gray-300"
        >
          <Edit2 size={18} />
        </button>
        <button
          type="button"
          aria-label={`Delete ${product.name}`}
          onClick={() => onDelete(product)}
          className="p-2 text-red-600 dark:text-red-400"
        >
          <Trash2 size={18} />
        </button>
      </div>
    </li>
  );
};

const ProductModal = ({
  product,
  products,
  categories,
  onSave,
  onClose,
  isLoading,
}: {
  product: any | null;
  products: any[];
  categories: string[];
  onSave: (data: any) => void;
  onClose: () => void;
  isLoading: boolean;
}) => {
  const [formData, setFormData] = useState(product || INITIAL_PRODUCT);
  const [newCategory, setNewCategory] = useState("");
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);

  const allCategories = useMemo(() => {
    return byName(
      "category",
      [...DEFAULT_CATEGORIES, ...categories],
      (c) => c,
    ).map((g) => g.name);
  }, [categories]);

  const plain = (v: unknown) =>
    String(v ?? "")
      .trim()
      .toLowerCase();
  const twin = products.find(
    (p) =>
      p.id !== product?.id &&
      ((plain(formData.sku) && plain(p.sku) === plain(formData.sku)) ||
        (plain(formData.barcode) &&
          plain(p.barcode) === plain(formData.barcode)) ||
        plain(p.name) === plain(formData.name)),
  );
  const loss =
    Number(formData.selling_price) > 0 &&
    Number(formData.selling_price) < Number(formData.cost_price);
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (twin) return;
    // Left empty, the SKU is made from the name.
    onSave({
      ...formData,
      name: String(formData.name).trim(),
      sku:
        String(formData.sku || "").trim() ||
        `${String(formData.name)
          .replace(/[^a-z0-9]/gi, "")
          .slice(0, 6)
          .toUpperCase()}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    });
  };

  const addCategory = () => {
    if (newCategory.trim()) {
      setFormData({ ...formData, category: newCategory.trim() });
      setNewCategory("");
      setShowCategoryDropdown(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-2xl border border-gray-200 dark:border-white/10 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-white/10">
          <h3 className="text-xl font-semibold text-gray-900 dark:text-white">
            {product ? "Edit Product" : "Add Product"}
          </h3>
          <button
            onClick={onClose}
            className="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-white"
          >
            <X size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                SKU (made for you when empty)
              </label>
              <input
                type="text"
                value={formData.sku}
                onChange={(e) =>
                  setFormData({ ...formData, sku: e.target.value })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Barcode
              </label>
              <input
                type="text"
                value={formData.barcode || ""}
                onChange={(e) =>
                  setFormData({ ...formData, barcode: e.target.value })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
              />
            </div>
          </div>
          <div>
            <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
              Product Name *
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) =>
                setFormData({ ...formData, name: e.target.value })
              }
              className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
              required
            />
          </div>
          <div>
            <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
              Description
            </label>
            <textarea
              value={formData.description || ""}
              onChange={(e) =>
                setFormData({ ...formData, description: e.target.value })
              }
              className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white resize-none"
              rows={3}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="relative">
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Category *
              </label>
              <button
                type="button"
                onClick={() => setShowCategoryDropdown(!showCategoryDropdown)}
                className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-left"
              >
                <span className="text-gray-900 dark:text-white">
                  {formData.category || "Select Category"}
                </span>
                <ChevronDown
                  size={16}
                  className="text-gray-500 dark:text-gray-400"
                />
              </button>
              {showCategoryDropdown && (
                <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-white/10 rounded-xl shadow-xl z-10 overflow-hidden">
                  <div className="p-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newCategory}
                        onChange={(e) => setNewCategory(e.target.value)}
                        placeholder="New category"
                        className="flex-1 px-3 py-2 bg-gray-100 dark:bg-white/10 border border-gray-200 dark:border-white/10 rounded-lg text-gray-900 dark:text-white text-sm"
                        onKeyDown={(e) =>
                          e.key === "Enter" &&
                          (e.preventDefault(), addCategory())
                        }
                      />
                      <button
                        type="button"
                        onClick={addCategory}
                        className="px-3 py-2 bg-amber-500 text-gray-900 dark:text-white rounded-lg text-sm"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                  <div className="max-h-40 overflow-y-auto">
                    {allCategories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => {
                          setFormData({ ...formData, category: cat });
                          setShowCategoryDropdown(false);
                        }}
                        className="w-full px-4 py-2 text-left text-gray-300 hover:bg-gray-50 dark:bg-white/5"
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Unit
              </label>
              <select
                value={formData.unit}
                onChange={(e) =>
                  setFormData({ ...formData, unit: e.target.value })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
              >
                <option value="pcs">Pieces</option>
                <option value="liters">Liters</option>
                <option value="kg">Kilograms</option>
                <option value="boxes">Boxes</option>
                <option value="drums">Drums</option>
                <option value="cartons">Cartons</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Cost Price *
              </label>
              <input
                type="number"
                value={formData.cost_price}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    cost_price: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
                min="0"
                step="0.01"
                required
              />
            </div>
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Selling Price *
              </label>
              <input
                type="number"
                value={formData.selling_price}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    selling_price: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
                min="0"
                step="0.01"
                required
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                {product ? "In stock now" : "Stock to start with"}
              </label>
              <input
                type="number"
                value={formData.stock_quantity}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    stock_quantity: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
                min="0"
                step="0.01"
              />
            </div>
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Reorder level (0 for no reminder)
              </label>
              <input
                type="number"
                value={formData.reorder_level}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    reorder_level: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
                min="0"
                step="0.01"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Tax Rate (%)
              </label>
              <input
                type="number"
                value={formData.tax_rate}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    tax_rate: parseFloat(e.target.value) || 0,
                  })
                }
                className="w-full px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
                min="0"
                max="100"
                step="0.01"
              />
            </div>
            <div className="flex flex-col gap-2">
              <label className="text-gray-500 dark:text-gray-400 text-xs mb-2 block">
                Options
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.is_taxable}
                  onChange={(e) =>
                    setFormData({ ...formData, is_taxable: e.target.checked })
                  }
                  className="w-5 h-5 bg-gray-100 dark:bg-white/10 border border-white/20 rounded"
                />
                <span className="text-gray-300 text-sm">Taxable</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.is_active}
                  onChange={(e) =>
                    setFormData({ ...formData, is_active: e.target.checked })
                  }
                  className="w-5 h-5 bg-gray-100 dark:bg-white/10 border border-white/20 rounded"
                />
                <span className="text-gray-300 text-sm">Active</span>
              </label>
            </div>
          </div>
          {twin && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {twin.name} ({twin.sku}) already has this name, SKU or barcode.
              Change it, or edit that product.
            </p>
          )}
          {loss && (
            <p
              role="status"
              className="text-sm text-amber-800 dark:text-amber-200"
            >
              The selling price is below the cost price.
            </p>
          )}
          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-3 bg-gray-100 dark:bg-white/10 hover:bg-white/20 text-gray-900 dark:text-white rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isLoading || !!twin}
              className="flex-1 py-3 bg-amber-500 hover:bg-amber-600 disabled:bg-gray-600 text-gray-900 dark:text-white font-medium rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              {isLoading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <CheckCircle size={18} />
                  {product ? "Update Product" : "Add Product"}
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const DeleteConfirmModal = ({
  product,
  onConfirm,
  onDeactivate,
  onCancel,
  isLoading,
}: {
  product: any;
  onConfirm: () => void;
  onDeactivate: () => void;
  onCancel: () => void;
  isLoading: boolean;
}) => (
  <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
    <div className="bg-white dark:bg-gray-800 rounded-2xl p-6 max-w-md w-full border border-gray-200 dark:border-white/10">
      <div className="text-center">
        <div className="w-16 h-16 bg-red-500/20 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertCircle className="w-8 h-8 text-red-400" />
        </div>
        <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
          Delete Product
        </h3>
        <p className="text-gray-500 dark:text-gray-400 mb-6">
          Are you sure you want to delete{" "}
          <span className="text-gray-900 dark:text-white font-medium">
            {product.name}
          </span>
          ? Its stock history is deleted with it, and this cannot be undone.
        </p>
        {product.is_active !== false && (
          <button
            type="button"
            className="btn btn-outline mb-3 w-full justify-center"
            disabled={isLoading}
            onClick={onDeactivate}
          >
            Keep the history, only stop selling it
          </button>
        )}
        <div className="flex gap-3">
          <button
            onClick={onCancel}
            className="flex-1 py-3 bg-gray-100 dark:bg-white/10 hover:bg-white/20 text-gray-900 dark:text-white rounded-xl transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={isLoading}
            className="flex-1 py-3 bg-red-500 hover:bg-red-600 disabled:bg-gray-600 text-gray-900 dark:text-white rounded-xl transition-colors flex items-center justify-center gap-2"
          >
            {isLoading ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <>
                <Trash2 size={18} />
                Delete
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  </div>
);

// Products panel — the merged catalog CRUD
const ProductsPanel = ({
  products,
  categories,
  onEdit,
  onDelete,
  onAdd,
  saving,
}: {
  products: any[];
  categories: string[];
  onEdit: (product: any) => void;
  onDelete: (product: any) => void;
  onAdd: () => void;
  saving: boolean;
}) => {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [showLowStock, setShowLowStock] = useState(false);

  const filtered = useMemo(() => {
    return products.filter((product) => {
      const matchesSearch =
        !search ||
        product.name?.toLowerCase().includes(search.toLowerCase()) ||
        product.sku?.toLowerCase().includes(search.toLowerCase()) ||
        product.barcode?.includes(search);
      const matchesCategory =
        !categoryFilter ||
        sameName("category", product.category, categoryFilter);
      const matchesLowStock = !showLowStock || isLow(product);
      return matchesSearch && matchesCategory && matchesLowStock;
    });
  }, [products, search, categoryFilter, showLowStock]);

  const list = useWindowedList(
    filtered,
    `${search}|${categoryFilter}|${showLowStock}`,
    100,
  );
  const upload = useRef<HTMLInputElement>(null);

  const allCategories = useMemo(() => {
    return byName(
      "category",
      [...DEFAULT_CATEGORIES, ...categories],
      (c) => c,
    ).map((g) => g.name);
  }, [categories]);

  return (
    <div>
      {(() => {
        const lowStockCount = products.filter(isLow).length;
        const outOfStockCount = products.filter(
          (p) => p.is_active !== false && (Number(p.stock_quantity) || 0) <= 0,
        ).length;
        if (lowStockCount === 0 && outOfStockCount === 0) return null;
        return (
          <div
            className={`mb-4 p-3 rounded-xl border ${
              outOfStockCount > 0
                ? "bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800"
                : "bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800"
            }`}
          >
            <p
              className={`text-sm font-medium ${
                outOfStockCount > 0
                  ? "text-red-700 dark:text-red-300"
                  : "text-yellow-700 dark:text-yellow-300"
              }`}
            >
              {outOfStockCount > 0
                ? `⚠ ${outOfStockCount} product(s) out of stock`
                : `⚠ ${lowStockCount} product(s) below reorder level`}
              {" — "}
              <button
                onClick={() => setShowLowStock(true)}
                className="underline font-semibold"
              >
                View low stock items
              </button>
            </p>
          </div>
        );
      })()}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <p className="text-gray-500 dark:text-gray-400 text-sm">
          {filtered.length} product{filtered.length !== 1 ? "s" : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => upload.current?.click()}
          >
            <Upload size={16} /> Upload stock list or invoice
          </button>
          <input
            ref={upload}
            type="file"
            data-intake="off"
            multiple
            accept="image/*,.pdf,.xlsx,.xls,.csv,.docx,.txt"
            className="hidden"
            aria-label="Stock list or supplier invoice"
            onChange={(e) => {
              const files = [...(e.target.files || [])];
              e.target.value = "";
              if (files.length)
                requestIntake({ files, asked: true, wanted: "product" });
            }}
          />
          <button
            type="button"
            className="btn btn-outline"
            disabled={!filtered.length}
            onClick={() =>
              downloadCsv(`products-${todayLocalISO()}.csv`, [
                [
                  "Product",
                  "SKU",
                  "Barcode",
                  "Category",
                  "Unit",
                  "Qty on hand",
                  "Reorder level",
                  "Cost price",
                  "Selling price",
                  "Status",
                ],
                ...filtered.map((p) => [
                  p.name,
                  p.sku,
                  p.barcode ?? "",
                  p.category ?? "",
                  p.unit ?? "",
                  Number(p.stock_quantity) || 0,
                  reorderLevel(p),
                  Number(p.cost_price) || 0,
                  Number(p.selling_price) || 0,
                  p.is_active === false ? "Inactive" : "Active",
                ]),
              ])
            }
          >
            <Download size={16} /> Export
          </button>
          <button
            onClick={() => switchToTab("pos")}
            className="flex items-center gap-2 px-4 py-2 bg-gray-50 dark:bg-white/5 hover:bg-gray-100 dark:bg-white/10 text-gray-300 hover:text-gray-900 dark:text-white rounded-xl transition-colors text-sm border border-gray-200 dark:border-white/10"
            title="Open Point of Sale to sell these products"
          >
            <Package size={18} />
            Sell in POS
          </button>
          <button
            onClick={onAdd}
            className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-gray-900 dark:text-white rounded-xl transition-colors"
          >
            <Plus size={20} />
            Add Product
          </button>
        </div>
      </div>
      <div className="flex flex-col sm:flex-row gap-4 mb-6">
        <div className="relative flex-1">
          <Search
            className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400"
            size={18}
          />
          <input
            type="text"
            placeholder="Search products..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-11 pr-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl text-gray-900 dark:text-white"
        >
          <option value="">All Categories</option>
          {allCategories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-white/5 border border-gray-200 dark:border-white/10 rounded-xl cursor-pointer">
          <input
            type="checkbox"
            checked={showLowStock}
            onChange={(e) => setShowLowStock(e.target.checked)}
            className="w-5 h-5 bg-gray-100 dark:bg-white/10 border border-white/20 rounded"
          />
          <span className="text-gray-300 text-sm">Low Stock</span>
        </label>
      </div>
      {filtered.length === 0 ? (
        <div className="py-12 text-center">
          <p className="text-gray-600 dark:text-gray-300">No products found</p>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            {search || categoryFilter || showLowStock
              ? "Change the search or the filters."
              : "Add the first one, or upload a stock list."}
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-gray-50 dark:divide-white/10 dark:border-white/10 dark:bg-white/5">
            {list.visible.map((product) => (
              <ProductRow
                key={product.id}
                product={product}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ))}
          </ul>
          {list.hasMore && (
            <button
              type="button"
              className="btn btn-outline mt-3"
              onClick={list.loadMore}
            >
              Show more ({list.total - list.shown})
            </button>
          )}
        </>
      )}
    </div>
  );
};

// Main Component
export default function InventoryManagement() {
  const { currentStation } = useStations();
  const [activeTab, setActiveTab] = useState<InventoryTab>("products");
  // Deep-link: QuickSearch/AIChatbot can jump straight into a sub-tab.
  useSubTabDeepLink("inventory", setActiveTab);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [stations, setStations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [deleteProduct, setDeleteProduct] = useState<any | null>(null);
  const loadedFor = useRef<string | null>(null);

  const loadData = useCallback(async () => {
    if (!currentStation?.id) return;
    // Only the first time: a later refresh must not wipe a half-typed count.
    if (loadedFor.current !== currentStation.id) setLoading(true);
    try {
      const [productsData, stationsData] = await Promise.all([
        // fetchAllProducts returns ALL products (incl. inactive) so they can
        // be viewed/re-activated/edited/deleted. fetchProducts (is_active=true)
        // made inactive products permanently unmanageable ghost rows.
        fetchAllProducts(currentStation.id),
        supabase
          .from("stations")
          .select("id, name")
          .neq("id", currentStation.id),
      ]);
      setProducts(productsData);
      loadedFor.current = currentStation.id;
      const { error: stErr } = stationsData;
      if (stErr) console.error("Stations query error:", stErr.message);
      setStations(stationsData.data || []);
      setCategories(
        byName(
          "category",
          productsData.filter((p: any) => p.category),
          (p: any) => String(p.category),
        ).map((g) => g.name),
      );
    } catch (error) {
      console.error("Failed to load:", error);
    } finally {
      setLoading(false);
    }
  }, [currentStation?.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ── Realtime: refresh products when another device inserts/updates/deletes
  // a product in this station. Without this, cross-device product changes
  // were invisible until a manual tab switch / refresh. Respects the global
  // Realtime kill-switch (egress saver).
  useEffect(() => {
    if (!currentStation?.id) return;
    if (!cloudStorageService.isRealtimeEnabled()) return;
    const channel = supabase
      .channel(`inventory-products-${currentStation.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "products",
          filter: `station_id=eq.${currentStation.id}`,
        },
        () => loadData(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "inventory_transactions",
          filter: `station_id=eq.${currentStation.id}`,
        },
        () => loadData(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stock_transfers",
          filter: `from_station_id=eq.${currentStation.id}`,
        },
        () => loadData(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [currentStation?.id, loadData]);

  // ── Automation wiring: listen for events that should refresh our data ──
  useEffect(() => {
    // When a sale completes (from POS), product stock may have changed — reload
    const unsub1 = on("sale:completed", () => {
      if (currentStation?.id) loadData();
    });
    // When automation creates a reorder, refresh the reorders panel
    const unsub2 = on("stock:adjusted", () => {
      if (currentStation?.id) loadData();
    });
    // Refresh when prices change (automation auto-sync)
    const onPriceRefresh = () => loadData();
    window.addEventListener("automation:refresh-prices", onPriceRefresh);
    return () => {
      unsub1();
      unsub2();
      window.removeEventListener("automation:refresh-prices", onPriceRefresh);
    };
  }, [currentStation?.id, loadData]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  };

  // ── Product CRUD (merged from ProductsManagement) ──────────────────────
  const handleSaveProduct = async (formData: any) => {
    if (!currentStation?.id) return;
    setSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const ownerId = userData.user?.id;

      if (editingProduct) {
        const prev = products.find((p) => p.id === editingProduct.id);
        // Only what was changed here: a sale made while this form was open
        // must keep the stock it took.
        const changed = Object.fromEntries(
          Object.keys(INITIAL_PRODUCT)
            .filter((k) => formData[k] !== editingProduct[k])
            .map((k) => [k, formData[k]]),
        );
        if (!Object.keys(changed).length) {
          setShowModal(false);
          setEditingProduct(null);
          return;
        }
        const { error } = await supabase
          .from("products")
          .update(changed)
          .eq("id", editingProduct.id);
        if (error) throw error;
        // Emit automation event — engine auto-records inventory txn + checks reorder
        emit({
          type: "product:updated",
          productId: editingProduct.id,
          stationId: currentStation.id,
          data: formData,
          prev,
        });
        showNotice("Product updated successfully");
      } else {
        const { data, error } = await supabase
          .from("products")
          .insert({
            ...formData,
            station_id: currentStation.id,
            owner_id: ownerId,
          })
          .select()
          .single();
        if (error) throw error;
        // Emit automation event — engine auto-records initial stock txn
        emit({
          type: "product:created",
          productId: data.id,
          stationId: currentStation.id,
          data: formData,
        });
        showNotice("Product added successfully");
      }
      setShowModal(false);
      setEditingProduct(null);
      loadData();
    } catch (error: any) {
      console.error("Failed to save product:", error);
      toastError("Failed to save product: " + (error?.message || error));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!deleteProduct) return;
    setSaving(true);
    try {
      const { error } = await supabase
        .from("products")
        .delete()
        .eq("id", deleteProduct.id);
      if (error) throw error;
      emit({
        type: "product:deleted",
        productId: deleteProduct.id,
        stationId: currentStation?.id || "",
      });
      setDeleteProduct(null);
      loadData();
      showNotice("Product deleted successfully");
    } catch (error: any) {
      console.error("Failed to delete product:", error);
      toastError("Failed to delete product: " + (error?.message || error));
    } finally {
      setSaving(false);
    }
  };

  // ── Stock operations (emit automation events) ─────────────────────────
  const handleAdjustment = async (
    adjustments: { productId: string; newQuantity: number; reason: string }[],
  ) => {
    if (!currentStation?.id) return false;
    setProcessing(true);
    try {
      const result = await adjustStock(
        currentStation.id,
        adjustments.map((a) => ({
          productId: a.productId,
          previousQuantity:
            products.find((p) => p.id === a.productId)?.stock_quantity || 0,
          newQuantity: a.newQuantity,
          reason: a.reason,
        })),
      );
      if (!result.success) {
        toastError(
          "Failed to adjust stock: " + (result.error || "Unknown error"),
        );
        return false;
      }
      // Emit automation events — reorder check + dashboard refresh fire automatically
      adjustments.forEach((a) =>
        emit({
          type: "stock:adjusted",
          productId: a.productId,
          stationId: currentStation.id,
          newQty: a.newQuantity,
          reason: a.reason,
        }),
      );
      showNotice("Adjustments applied");
      loadData();
      return true;
    } catch (error: any) {
      toastError("Failed: " + (error?.message || error));
      return false;
    } finally {
      setProcessing(false);
    }
  };

  const handleTransfer = async (data: {
    productId: string;
    toStationId: string;
    quantity: number;
    notes: string;
  }) => {
    if (!currentStation?.id) return false;
    setProcessing(true);
    try {
      const result = await createStockTransfer({
        productId: data.productId,
        fromStationId: currentStation.id,
        toStationId: data.toStationId,
        quantity: data.quantity,
        notes: data.notes,
      });
      // createStockTransfer returns {success, error} — checking it prevents a
      // false "Transfer created" notice when the insert actually failed (RLS,
      // constraint, etc.). Previously the result was ignored.
      if (!result.success) {
        toastError(
          "Failed to create transfer: " + (result.error || "Unknown error"),
        );
        return false;
      }
      emit({
        type: "stock:transfer",
        productId: data.productId,
        fromStationId: currentStation.id,
        toStationId: data.toStationId,
        qty: data.quantity,
      });
      showNotice("Transfer created");
      loadData();
      return true;
    } catch (error: any) {
      toastError("Failed: " + (error?.message || error));
      return false;
    } finally {
      setProcessing(false);
    }
  };

  const handleCount = async (
    counts: { productId: string; countedQuantity: number; variance: number }[],
  ) => {
    if (!currentStation?.id) return false;
    setProcessing(true);
    try {
      const result = await processStockCount(
        currentStation.id,
        counts.filter((c) => c.variance !== 0),
      );
      if (!result.success) {
        toastError(
          "Failed to submit count: " + (result.error || "Unknown error"),
        );
        return false;
      }
      counts
        .filter((c) => c.variance !== 0)
        .forEach((c) =>
          emit({
            type: "stock:adjusted",
            productId: c.productId,
            stationId: currentStation.id,
            newQty: c.countedQuantity,
            reason: "Stock count adjustment",
          }),
        );
      showNotice("Count submitted");
      loadData();
      return true;
    } catch (error: any) {
      toastError("Failed: " + (error?.message || error));
      return false;
    } finally {
      setProcessing(false);
    }
  };

  const handleWastage = async (data: {
    productId: string;
    quantity: number;
    notes: string;
  }) => {
    if (!currentStation?.id) return false;
    setProcessing(true);
    try {
      const result = await recordWastage(
        currentStation.id,
        data.productId,
        data.quantity,
        data.notes,
      );
      if (!result.success) {
        toastError(
          "Failed to record wastage: " + (result.error || "Unknown error"),
        );
        return false;
      }
      emit({
        type: "stock:wastage",
        productId: data.productId,
        stationId: currentStation.id,
        qty: data.quantity,
      });
      showNotice("Wastage recorded");
      loadData();
      return true;
    } catch (error: any) {
      toastError("Failed: " + (error?.message || error));
      return false;
    } finally {
      setProcessing(false);
    }
  };

  if (loading)
    return (
      <div className="flex justify-center h-full">
        <div className="text-center">
          <Loader2 className="w-12 h-12 text-amber-500 animate-spin mx-auto mb-4" />
          <p className="text-gray-500 dark:text-gray-400">Loading...</p>
        </div>
      </div>
    );

  return (
    <div className="p-6 fp-motion-enter" data-ux-surface="inventory-management">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          Stock Management
        </h1>
        <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
          Products, adjustments, transfers, counts, wastage & auto-reorders
        </p>
      </div>
      <div className="mb-6">
        <SubTabBar
          host="inventory"
          tabs={TABS as unknown as { id: string; label: string }[]}
          active={activeTab}
          onChange={(id) => setActiveTab(id as InventoryTab)}
        />
      </div>
      <div
        className={
          ["adjustments", "transfers", "counts", "wastage"].includes(activeTab)
            ? "max-w-2xl"
            : ""
        }
      >
        {activeTab === "tankmonitor" && (
          <div className="space-y-4">
            <TankMonitor />
            <TheftAnomalyDetector />
            <AutoReplenishment />
            <EvaporationDriftDetector />
            <ThresholdAlertRules />
            <TamperAlarmLog />
            <TankWaterTrace />
          </div>
        )}
        {activeTab === "telemetry" && <TankTelemetry />}
        {activeTab === "calibration" && <TankCalibration />}
        {activeTab === "dipcalc" && <DipToLitresCalculator />}
        {activeTab === "abc" && <AbcInventoryAnalysis products={products} />}
        {activeTab === "meterproving" && <MeterProvingLog />}
        {activeTab === "movement" && (
          <ItemMovementLedger products={products} onChanged={loadData} />
        )}
        {activeTab === "valuation" && (
          <StockValuationReport products={products} />
        )}
        {activeTab === "products" && (
          <ProductsPanel
            products={products}
            categories={categories}
            onEdit={(p) => {
              setEditingProduct(p);
              setShowModal(true);
            }}
            onDelete={(p) => setDeleteProduct(p)}
            onAdd={() => {
              setEditingProduct(null);
              setShowModal(true);
            }}
            saving={saving}
          />
        )}
        {activeTab === "adjustments" && (
          <AdjustmentForm
            products={products}
            onSubmit={handleAdjustment}
            isLoading={processing}
          />
        )}
        {activeTab === "transfers" && (
          <TransferForm
            products={products}
            stations={stations}
            onSubmit={handleTransfer}
            isLoading={processing}
            onTransferChanged={loadData}
          />
        )}
        {activeTab === "counts" && (
          <CountForm
            products={products}
            onSubmit={handleCount}
            isLoading={processing}
          />
        )}
        {activeTab === "wastage" && (
          <WastageForm
            products={products}
            onSubmit={handleWastage}
            isLoading={processing}
          />
        )}
        {activeTab === "reorders" && (
          <ReordersPanel products={products} onFulfilled={loadData} />
        )}
        {activeTab === "history" && <HistoryTable />}
        {activeTab === "enhanced" && (
          <Suspense
            fallback={
              <div className="flex items-center justify-center h-64">
                <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
                <span className="ml-2 text-gray-500">
                  Loading Pro Inventory...
                </span>
              </div>
            }
          >
            <EnhancedInventoryManagement
              products={products}
              onOrder={() => setActiveTab("reorders")}
            />
          </Suspense>
        )}
      </div>

      {/* Product Modal */}
      {showModal && (
        <ProductModal
          product={editingProduct}
          products={products}
          categories={categories}
          onSave={handleSaveProduct}
          onClose={() => {
            setShowModal(false);
            setEditingProduct(null);
          }}
          isLoading={saving}
        />
      )}
      {/* Delete Confirmation */}
      {deleteProduct && (
        <DeleteConfirmModal
          product={deleteProduct}
          onConfirm={handleDeleteProduct}
          onDeactivate={async () => {
            setSaving(true);
            const { error } = await supabase
              .from("products")
              .update({ is_active: false })
              .eq("id", deleteProduct.id);
            setSaving(false);
            if (error) {
              toastError(`It could not be changed: ${error.message}`);
              return;
            }
            setDeleteProduct(null);
            showNotice("Product is inactive now");
            loadData();
          }}
          onCancel={() => setDeleteProduct(null)}
          isLoading={saving}
        />
      )}
      {notice && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-emerald-500/90 text-gray-900 dark:text-white text-sm font-medium px-4 py-2 rounded-xl">
          {notice}
        </div>
      )}
    </div>
  );
}
