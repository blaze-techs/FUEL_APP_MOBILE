import { useState } from "react";
import FuelSalesReport from "./FuelSalesReport";

interface UnifiedSalesTrackingProps {
  /**
   * Retained for compatibility with existing callers and saved deep links.
   * The retired Daily Sales Tracking view is not restored.
   */
  initialView?: "tracking" | "report";
}

type SalesTrackingTab = "fuel-report" | "sales-record";

/**
 * Sales Tracking workspace. The historical Fuel Sales Report remains
 * available, alongside a deliberately blank Sales Record Tracking tab
 * reserved for requirements to be supplied later. Existing records and
 * database data are not modified by this UI change.
 */
export default function UnifiedSalesTracking(
  _props: UnifiedSalesTrackingProps,
) {
  const [activeTab, setActiveTab] = useState<SalesTrackingTab>("fuel-report");

  return (
    <section className="space-y-4" aria-label="Sales Tracking">
      <div
        className="flex flex-wrap gap-2 border-b border-border"
        role="tablist"
        aria-label="Sales Tracking sections"
      >
        <button
          type="button"
          role="tab"
          id="fuel-sales-report-tab"
          aria-selected={activeTab === "fuel-report"}
          aria-controls="fuel-sales-report-panel"
          onClick={() => setActiveTab("fuel-report")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === "fuel-report"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Fuel Sales Report
        </button>
        <button
          type="button"
          role="tab"
          id="sales-record-tracking-tab"
          aria-selected={activeTab === "sales-record"}
          aria-controls="sales-record-tracking-panel"
          onClick={() => setActiveTab("sales-record")}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
            activeTab === "sales-record"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          Sales Record Tracking
        </button>
      </div>

      {activeTab === "fuel-report" ? (
        <div
          role="tabpanel"
          id="fuel-sales-report-panel"
          aria-labelledby="fuel-sales-report-tab"
        >
          <FuelSalesReport />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="sales-record-tracking-panel"
          aria-labelledby="sales-record-tracking-tab"
          className="min-h-24"
        />
      )}
    </section>
  );
}
