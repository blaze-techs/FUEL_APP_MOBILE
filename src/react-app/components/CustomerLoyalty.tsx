/* Customer Loyalty: members, rewards and how customers are doing. */
import {
  Award,
  Gift,
  Globe,
  History,
  MessageSquareWarning,
  Sparkles,
  Star,
  Users,
} from "lucide-react";
import { useState } from "react";
import CustomerComplaintsLog from "@/react-app/components/CustomerComplaintsLog";
import CustomerPurchaseHistory from "@/react-app/components/CustomerPurchaseHistory";
import CustomerSegments from "@/react-app/components/CustomerSegments";
import LoyaltyMembers from "@/react-app/components/LoyaltyMembers";
import LoyaltyTierConfig from "@/react-app/components/LoyaltyTierConfig";
import Promotions from "@/react-app/components/Promotions";
import PunchCardLoyalty from "@/react-app/components/PunchCardLoyalty";
import StationPageCard from "@/react-app/components/StationPageCard";
import SubTabBar from "@/react-app/components/SubTabBar";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";

type View =
  | "customers"
  | "segments"
  | "promos"
  | "punchcards"
  | "history"
  | "complaints"
  | "tiers"
  | "stationpage";

export default function CustomerLoyalty() {
  const [view, setView] = useState<View>("customers");
  // Deep-link: search and the assistant can jump straight into a sub-tab.
  useSubTabDeepLink("customers", setView);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="flex items-center gap-3 text-2xl font-bold">
          <Users size={24} className="text-amber-600 dark:text-amber-400" />
          Customer Loyalty
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Members earn points at the till and use them for rewards.
        </p>
      </div>
      <SubTabBar
        host="customers"
        tabs={[
          { id: "customers", label: "Customers", icon: Users },
          { id: "history", label: "Purchase History", icon: History },
          { id: "segments", label: "Segments & Events", icon: Star },
          { id: "tiers", label: "Loyalty Tiers", icon: Award },
          { id: "punchcards", label: "Punch Cards", icon: Gift },
          { id: "promos", label: "Promotions", icon: Sparkles },
          { id: "complaints", label: "Complaints", icon: MessageSquareWarning },
          { id: "stationpage", label: "Station Page", icon: Globe },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />
      {view === "segments" ? (
        <CustomerSegments />
      ) : view === "promos" ? (
        <Promotions />
      ) : view === "punchcards" ? (
        <PunchCardLoyalty />
      ) : view === "complaints" ? (
        <CustomerComplaintsLog />
      ) : view === "tiers" ? (
        <LoyaltyTierConfig />
      ) : view === "history" ? (
        <CustomerPurchaseHistory />
      ) : view === "stationpage" ? (
        <StationPageCard />
      ) : (
        <LoyaltyMembers />
      )}
    </div>
  );
}
