/* Invoice: invoices, sales receipts, quotations and official receipts. */
import { FileText, Receipt, ScrollText, Stamp } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import CustomReceipt from "@/react-app/components/CustomReceipt";
import InvoiceEditor from "@/react-app/components/InvoiceEditor";
import Quotations from "@/react-app/components/Quotations";
import SalesInvoices from "@/react-app/components/SalesInvoices";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  useSubTabDeepLink,
  type SubTabPayload,
} from "@/react-app/hooks/useSubTabDeepLink";
import type { InvoicePrefill } from "@/react-app/lib/mpesa-integration-service";

type View = "invoice" | "sales-invoices" | "quotations" | "custom-receipt";

export default function Invoice() {
  const [activeView, setActiveView] = useState<View>("invoice");
  const [invoice, setInvoice] = useState<{
    id: number;
    data: InvoicePrefill;
  } | null>(null);
  const [quotation, setQuotation] = useState<InvoicePrefill | null>(null);
  const last = useRef({ what: "", at: 0 });

  // Other tabs send a customer and an amount. The same message comes several
  // times within a second, for screens that are still loading.
  const take = useCallback((payload: SubTabPayload) => {
    const data = payload as InvoicePrefill;
    if (!data.customerName && !data.amount && !data.items?.length) return;
    const what = JSON.stringify(data);
    const now = Date.now();
    const again = what === last.current.what && now - last.current.at < 3000;
    last.current = { what, at: again ? last.current.at : now };
    if (again) return;
    if (data.targetDocumentType === "quotation") {
      setQuotation(data);
      setActiveView("quotations");
    } else {
      setInvoice({ id: now, data });
      setActiveView("invoice");
    }
  }, []);
  useSubTabDeepLink("invoice", setActiveView, take);

  return (
    <div className="space-y-5" data-ux-surface="invoices">
      <SubTabBar
        tabs={[
          { id: "invoice", label: "Invoice", icon: Receipt },
          { id: "sales-invoices", label: "Sales Invoices", icon: FileText },
          { id: "quotations", label: "Quotations", icon: ScrollText },
          { id: "custom-receipt", label: "Custom Receipt", icon: Stamp },
        ]}
        active={activeView}
        onChange={(id) => setActiveView(id as View)}
      />
      {activeView === "sales-invoices" ? (
        <SalesInvoices />
      ) : activeView === "quotations" ? (
        <Quotations
          prefill={quotation}
          onPrefillConsumed={() => setQuotation(null)}
        />
      ) : activeView === "custom-receipt" ? (
        <CustomReceipt />
      ) : (
        <InvoiceEditor prefill={invoice} />
      )}
    </div>
  );
}
