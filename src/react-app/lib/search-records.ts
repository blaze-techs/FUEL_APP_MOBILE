/** The station's own records, for the search palette. */
import { AGREEMENTS_KEY } from "@/react-app/lib/agreements-service";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { balanceOf, type SavedInvoice } from "@/react-app/lib/invoices";
import type { SearchHit } from "@/react-app/lib/site-search";
import { formatNumber } from "@/react-app/utils/formatUtils";

type Row = Record<string, any>;
/** Where a kind of record is kept and where it opens. */
const PLACES: Array<
  [
    key: string,
    what: string,
    tab: string,
    subTab: string | undefined,
    name: (r: Row) => string,
    note: (r: Row) => string,
  ]
> = [
  [
    "credit_accounts",
    "Credit customer",
    "credit",
    "accounts",
    (r) => r.customerName || r.name,
    (r) => r.phone || r.customerPhone || "",
  ],
  [
    "payroll_employees",
    "Employee",
    "payroll",
    undefined,
    (r) => r.name || r.fullName,
    (r) => r.position || r.role || "",
  ],
  [
    "suppliers_data",
    "Supplier",
    "suppliers",
    "suppliers",
    (r) => r.name,
    (r) => r.phone || "",
  ],
  [
    "compliance_documents",
    "Permit",
    "regional",
    "documents",
    (r) => r.name,
    (r) => (r.expiryDate ? `until ${r.expiryDate}` : ""),
  ],
  [
    AGREEMENTS_KEY,
    "Agreement",
    "agreements",
    undefined,
    (r) => r.title,
    (r) => r.clientName || "",
  ],
  [
    "quotations",
    "Quotation",
    "invoice",
    "quotations",
    (r) => r.quoteNumber || r.number,
    (r) => r.customerName || r.customer?.name || "",
  ],
];

export async function loadSearchRecords(
  stationId: string | undefined,
  invoices: Record<string, unknown> | undefined,
): Promise<SearchHit[]> {
  const out: SearchHit[] = [];
  const add = (
    what: string,
    id: string,
    label: unknown,
    note: string,
    tab: string,
    subTab?: string,
  ) => {
    const name = typeof label === "string" ? label.trim() : "";
    if (name)
      out.push({
        id: `rec-${what}-${id}`,
        group: "Your records",
        label: name,
        note: [what, note].filter(Boolean).join(", "),
        tab,
        subTab,
        find: name,
      });
  };
  for (const [no, raw] of Object.entries(invoices || {})) {
    const inv = raw as SavedInvoice;
    const owed = inv ? balanceOf(inv) : 0;
    add(
      "Invoice",
      no,
      no,
      [
        inv?.customer?.name || inv?.customerName,
        owed > 0 ? `${formatNumber(owed, 2)} to be paid` : "paid",
      ]
        .filter(Boolean)
        .join(", "),
      "invoice",
      "invoice",
    );
  }
  if (!stationId) return out;
  await Promise.all([
    ...PLACES.map(async ([key, what, tab, subTab, name, note]) => {
      const rows = await cloudStorageService
        .get<Row[]>(key, stationId)
        .catch(() => null);
      if (Array.isArray(rows))
        rows
          .slice(0, 3000)
          .forEach(
            (r, n) =>
              r && add(what, String(r.id ?? n), name(r), note(r), tab, subTab),
          );
    }),
    (async () => {
      try {
        const { getSupabaseClient } = await import("@/supabase/client");
        const { data } = await getSupabaseClient()
          .from("products")
          .select("id, name, stock_quantity")
          .eq("station_id", stationId)
          .limit(1000);
        for (const p of data || [])
          add(
            "Product",
            String(p.id),
            p.name,
            `${Number(p.stock_quantity) || 0} in stock`,
            "inventory",
          );
      } catch {
        /* the other records are still found */
      }
    })(),
  ]);
  return out;
}
