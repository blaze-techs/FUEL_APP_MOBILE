import { useState } from "react";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import FuelSalesReport, { type ReportView } from "./FuelSalesReport";
import SalesTracking from "./SalesTracking";

interface UnifiedSalesTrackingProps {
  /** Which subtab opens first. Old links to the report pass "report". */
  initialView?: "tracking" | "report";
}

const REPORT_VIEWS: ReportView[] = [
  "report",
  "analysis",
  "vehicles",
  "services",
  "payrecon",
  "mix",
];
type SalesTrackingTab = "fuel-report" | "sales-record";

/**
 * Sales Tracking workspace. The existing operational SalesTracking feature
 * is hosted inside the new Sales Record Tracking subtab so its established
 * station configuration, OCR, pump meter, expense, shift-history and report
 * integrations remain the source of truth. The legacy Fuel Sales Report
 * remains available as a separate subtab.
 */
export default function UnifiedSalesTracking({
  initialView = "tracking",
}: UnifiedSalesTrackingProps) {
  // Closing the shift is the daily job; links to the report still open it.
  const [activeTab, setActiveTab] = useState<SalesTrackingTab>(
    initialView === "report" ? "fuel-report" : "sales-record",
  );

  // The search finds the report's own views: open the report with that view.
  const [view, setView] = useState<ReportView>("report");
  useSubTabDeepLink("sales", (v: string) => {
    if (v === "record") setActiveTab("sales-record");
    if (!REPORT_VIEWS.includes(v as ReportView)) return;
    setView(v as ReportView);
    setActiveTab("fuel-report");
  });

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
      </div>

      {activeTab === "fuel-report" ? (
        <div
          role="tabpanel"
          id="fuel-sales-report-panel"
          aria-labelledby="fuel-sales-report-tab"
        >
          <FuelSalesReport key={view} initialView={view} />
        </div>
      ) : (
        <div
          role="tabpanel"
          id="sales-record-tracking-panel"
          aria-labelledby="sales-record-tracking-tab"
        >
          <SalesTracking />
        </div>
      )}
    </section>
  );
}
