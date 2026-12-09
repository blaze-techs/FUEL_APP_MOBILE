import FuelSalesReport from "./FuelSalesReport";

interface UnifiedSalesTrackingProps {
  /**
   * Retained for compatibility with existing callers and saved deep links.
   * Daily Sales Tracking has been retired; this workspace now opens the
   * historical Fuel Sales Report directly.
   */
  initialView?: "tracking" | "report";
}

/**
 * The single Sales Tracking workspace. Daily Sales Tracking was retired;
 * the historical Fuel Sales Report remains available under the original
 * Sales Tracking navigation entry. Existing records and database data are
 * intentionally not modified by this UI change.
 */
export default function UnifiedSalesTracking(
  _props: UnifiedSalesTrackingProps,
) {
  return (
    <section className="space-y-4" aria-label="Sales Tracking">
      <FuelSalesReport />
    </section>
  );
}
