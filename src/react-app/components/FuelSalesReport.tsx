/**
 * Fuel Sales Report. The monthly report is the same one that Sales Record
 * Tracking shows: it used to add up the shifts again in its own way, and left
 * out every shift that was saved by its totals only.
 */
import { useState } from "react";
import {
  Banknote,
  Coins,
  FileText,
  PieChart,
  ShoppingCart,
  TrendingUp,
} from "lucide-react";
import CarWashServices from "@/react-app/components/CarWashServices";
import FuelMixReport from "@/react-app/components/FuelMixReport";
import MonthlySalesReport from "@/react-app/components/MonthlySalesReport";
import NozzleAnalysis from "@/react-app/components/NozzleAnalysis";
import PaymentReconByPump from "@/react-app/components/PaymentReconByPump";
import SubTabBar from "@/react-app/components/SubTabBar";
import VehicleSalesTracker from "@/react-app/components/VehicleSalesTracker";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";

export default function FuelSalesReport() {
  const [innerView, setInnerView] = useState<
    "report" | "analysis" | "vehicles" | "services" | "payrecon" | "mix"
  >("report");
  // Deep-link: QuickSearch/AIChatbot can jump straight into a sub-tab.
  useSubTabDeepLink("sales", setInnerView);
  return (
    <div className="p-4 md:p-6 space-y-6 text-gray-900 dark:text-white min-h-screen">
      <SubTabBar
        host="fuelsalesreport"
        tabs={[
          { id: "report", label: "Monthly Report", icon: FileText },
          { id: "analysis", label: "Nozzle & Attendant", icon: TrendingUp },
          { id: "vehicles", label: "Vehicle Sales", icon: ShoppingCart },
          { id: "services", label: "Services", icon: Coins },
          { id: "payrecon", label: "Payment Recon", icon: Banknote },
          { id: "mix", label: "Fuel Mix", icon: PieChart },
        ]}
        active={innerView}
        onChange={(id) => setInnerView(id as typeof innerView)}
      />
      {innerView === "analysis" ? (
        <NozzleAnalysis />
      ) : innerView === "vehicles" ? (
        <VehicleSalesTracker />
      ) : innerView === "services" ? (
        <CarWashServices />
      ) : innerView === "payrecon" ? (
        <PaymentReconByPump />
      ) : innerView === "mix" ? (
        <FuelMixReport />
      ) : (
        <MonthlySalesReport />
      )}
    </div>
  );
}
