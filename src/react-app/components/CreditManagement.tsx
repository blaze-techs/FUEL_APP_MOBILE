/* Credit Management: one page per job around customers who pay later. */
import {
  BellRing,
  CalendarClock,
  CreditCard,
  FileText,
  Share,
  Tag,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import CreditAccounts from "@/react-app/components/CreditAccounts";
import CreditAgingReport from "@/react-app/components/CreditAgingReport";
import CreditCustomerPortal from "@/react-app/components/CreditCustomerPortal";
import CustomerPriceLists from "@/react-app/components/CustomerPriceLists";
import CustomerStatement from "@/react-app/components/CustomerStatement";
import DebtReminder from "@/react-app/components/DebtReminder";
import FarmFuelEquipment from "@/react-app/components/FarmFuelEquipment";
import FleetCards from "@/react-app/components/FleetCards";
import FleetEmissionsTracker from "@/react-app/components/FleetEmissionsTracker";
import FleetTelemetry from "@/react-app/components/FleetTelemetry";
import SubTabBar from "@/react-app/components/SubTabBar";
import { useCreditBook } from "@/react-app/hooks/useCreditBook";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import { sameCustomer } from "@/react-app/lib/customer-records";
import {
  onTabPayload,
  type CreditPrefill,
} from "@/react-app/lib/mpesa-integration-service";
import { toastError } from "@/react-app/lib/toast";

type View =
  | "accounts"
  | "fleet"
  | "reminders"
  | "statements"
  | "portal"
  | "aging"
  | "pricelists";

export default function CreditManagement() {
  const [view, setView] = useState<View>("accounts");
  // Deep-link: search and the assistant can jump straight into a sub-tab.
  useSubTabDeepLink("credit", setView);
  const { accounts } = useCreditBook();
  const latest = useRef(accounts);
  latest.current = accounts;
  const [chosen, setChosen] = useState("");
  const [prefill, setPrefill] = useState<CreditPrefill | null>(null);
  const used = useCallback(() => setPrefill(null), []);

  useEffect(
    () =>
      onTabPayload("credit", (raw) => {
        const p = (raw || {}) as CreditPrefill;
        if (p.subTab === "portal" && p.customerName) {
          const match = latest.current.find((a) =>
            sameCustomer(a.customerName, p.customerName),
          );
          if (!match)
            return toastError(
              `${p.customerName} has no credit account. Make one in Credit Accounts first.`,
            );
          setChosen(match.id);
          setView("portal");
          return;
        }
        // Only a sub-tab: useSubTabDeepLink has already opened it.
        if (!p.customerName && !p.phone && !p.amount) return;
        setView("accounts");
        setPrefill(p);
      }),
    [],
  );

  const open = (to: View) => (id: string) => {
    setChosen(id);
    setView(to);
  };

  return (
    <div
      className="space-y-6 fp-motion-enter"
      data-ux-surface="credit-management"
    >
      <div>
        <h2 className="flex items-center gap-3 text-2xl font-bold">
          <CreditCard size={24} className="text-pink-600 dark:text-pink-400" />
          Credit Management
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Customers who pay later: what they owe, reminders and statements.
        </p>
      </div>
      <SubTabBar
        host="credit"
        tabs={[
          { id: "accounts", label: "Credit Accounts", icon: CreditCard },
          { id: "fleet", label: "Fleet & Cards", icon: Truck },
          { id: "reminders", label: "Debt Payment Reminders", icon: BellRing },
          { id: "statements", label: "Statements", icon: FileText },
          { id: "portal", label: "Customer Portal", icon: Share },
          { id: "aging", label: "Aging", icon: CalendarClock },
          { id: "pricelists", label: "Price Lists", icon: Tag },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />
      {view === "fleet" ? (
        <div className="space-y-4">
          <FleetCards />
          <FleetTelemetry />
          <FarmFuelEquipment />
          <FleetEmissionsTracker />
        </div>
      ) : view === "reminders" ? (
        <DebtReminder />
      ) : view === "statements" ? (
        <CustomerStatement initialAccountId={chosen} />
      ) : view === "portal" ? (
        <CreditCustomerPortal initialAccountId={chosen} />
      ) : view === "aging" ? (
        <CreditAgingReport />
      ) : view === "pricelists" ? (
        <CustomerPriceLists />
      ) : (
        <CreditAccounts
          prefill={prefill}
          onPrefillUsed={used}
          onPortal={open("portal")}
          onStatement={open("statements")}
          onReminders={() => setView("reminders")}
        />
      )}
    </div>
  );
}
