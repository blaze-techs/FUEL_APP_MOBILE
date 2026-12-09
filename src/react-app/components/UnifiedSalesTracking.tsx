import { useState } from "react";
import { BarChart3, FileBarChart } from "lucide-react";
import SalesTracking from "./SalesTracking";
import FuelSalesReport from "./FuelSalesReport";

type SalesTrackingView = "tracking" | "report";

interface UnifiedSalesTrackingProps {
  /** Preserve old Fuel Sales Report deep links without exposing another tab. */
  initialView?: SalesTrackingView;
}

/**
 * One Sales Tracking workspace for daily pump/sales work and the historical
 * fuel-sales report. Both existing feature screens remain intact; this shell
 * only brings them together under the original navigation entry.
 */
export default function UnifiedSalesTracking({
  initialView = "tracking",
}: UnifiedSalesTrackingProps) {
  const [activeView, setActiveView] = useState<SalesTrackingView>(initialView);

  return (
    <section className="space-y-4" aria-label="Sales Tracking">
      <div
        className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-2 dark:border-gray-700"
        role="tablist"
        aria-label="Sales Tracking sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "tracking"}
          onClick={() => setActiveView("tracking")}
          className={[
            "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
            activeView === "tracking"
              ? "bg-blue-600 text-white"
              : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5",
          ].join(" ")}
        >
          <BarChart3 size={16} />
          Daily Sales Tracking
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === "report"}
          onClick={() => setActiveView("report")}
          className={[
            "inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors",
            activeView === "report"
              ? "bg-blue-600 text-white"
              : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5",
          ].join(" ")}
        >
          <FileBarChart size={16} />
          Fuel Sales Report
        </button>
      </div>

      <div role="tabpanel">
        {activeView === "tracking" ? <SalesTracking /> : <FuelSalesReport />}
      </div>
    </section>
  );
}
