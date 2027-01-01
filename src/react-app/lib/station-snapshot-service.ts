/**
 * The station's figures for somebody without an account of their own.
 *
 * People with a sign-in name from the owner get them from the server, which
 * checks who asks. Older versions put a copy in an open file; `removeOpenCopy`
 * takes that away.
 */

import { grantApiBase } from "@/react-app/lib/company-grant-service";

export interface StationSnapshot {
  stationId: string;
  stationName: string;
  stationLocation?: string;
  currency: string;
  country?: string;
  updatedAt: number;
  // Approved-section data (filtered by allowedTabs on the viewer side)
  fuelPrices: Array<{ label: string; price: number; code?: string }>;
  pumps: Array<{ fuel: string; count: number }>;
  tankLevels: Array<{ fuel: string; opening: number; closing: number }>;
  recentSales: Array<{
    invoice?: string;
    date?: string;
    total?: number;
    fuel?: string;
    litres?: number;
    payment?: string;
  }>;
  salesKpis: {
    totalRevenue: number;
    totalFuelSold: number;
    transactionCount: number;
  };
  creditAccounts: Array<{
    name: string;
    balance: number;
    limit: number;
    status?: string;
  }>;
  expenses: Array<{ category: string; amount: number; date?: string }>;
  invoices: Array<{
    number?: string;
    customer?: string;
    total?: number;
    date?: string;
    status?: string;
  }>;
  offloading: Array<{
    truck?: string;
    fuel?: string;
    litres?: number;
    date?: string;
  }>;
  employees: Array<{ name: string; role: string; status?: string }>;
  companyData: {
    name?: string;
    phone?: string;
    email?: string;
    kraPin?: string;
    vatNumber?: string;
  };
  // ── Extended coverage: powers the member's full-site portal ──────────
  /** Fuel delivery tracker rows (deliveryData.rows). */
  deliveries?: Array<{
    date?: string;
    reg?: string;
    fuel?: string;
    litres?: number;
    amount?: number;
    name?: string;
    debt?: number;
  }>;
  /** Customers (state.clients). */
  customers?: Array<{ name: string; phone?: string; email?: string }>;
  /** Suppliers + purchase orders (suppliers_data / purchase_orders). */
  purchases?: Array<{
    type: "supplier" | "purchase-order";
    name?: string;
    amount?: number;
    date?: string;
    status?: string;
  }>;
  /** Maintenance records (maintenance_records). */
  maintenance?: Array<{
    title?: string;
    equipment?: string;
    cost?: number;
    status?: string;
    date?: string;
  }>;
  /** Communication contacts (comm_contacts). */
  contacts?: Array<{
    name?: string;
    phone?: string;
    email?: string;
    tags?: string;
    starred?: boolean;
  }>;
  /** Tanks + quality tests summary. */
  quality?: Array<{
    fuel?: string;
    testType?: string;
    result?: string;
    status?: string;
    date?: string;
  }>;
  /** Shift employees (shift_employees). */
  shifts?: Array<{
    name?: string;
    role?: string;
    phone?: string;
    active?: boolean;
  }>;
  /** M-PESA / payment transaction summary. */
  payments?: Array<{
    ref?: string;
    amount?: number;
    status?: string;
    origin?: string;
    date?: string;
  }>;
  /** Reports/analytics KPIs (extended stat cards). */
  reportKpis?: {
    totalDebt?: number;
    totalExpenses?: number;
    totalCreditOutstanding?: number;
    totalPayables?: number;
    totalDeliveries?: number;
    totalOffloading?: number;
    totalTeamMembers?: number;
    totalActiveShifts?: number;
  };
}

const EMPTY_SNAPSHOT: StationSnapshot = {
  stationId: "",
  stationName: "",
  currency: "USD",
  updatedAt: 0,
  fuelPrices: [],
  pumps: [],
  tankLevels: [],
  recentSales: [],
  salesKpis: { totalRevenue: 0, totalFuelSold: 0, transactionCount: 0 },
  creditAccounts: [],
  expenses: [],
  invoices: [],
  offloading: [],
  employees: [],
  companyData: {},
  deliveries: [],
  customers: [],
  purchases: [],
  maintenance: [],
  contacts: [],
  quality: [],
  shifts: [],
  payments: [],
  reportKpis: {},
};

/** What came back for a member with a sign-in name. */
export type MemberDataOutcome =
  | { state: "ok"; snapshot: StationSnapshot; pass: string }
  | { state: "signed-out" }
  | { state: "unavailable" };

/**
 * The station's figures for a member. The server checks the name and password,
 * or the pass it gave for them; see `memberData` there.
 */
export async function fetchMemberData(
  proof:
    | { pass: string }
    | { stationId: string; username: string; password: string },
): Promise<MemberDataOutcome> {
  try {
    const res = await fetch(
      `${grantApiBase()}/api/integrations?action=member-data`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(proof),
      },
    );
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      snapshot?: Partial<StationSnapshot>;
      pass?: string;
      reason?: string;
    };
    if (json.success && json.snapshot)
      return {
        state: "ok",
        snapshot: { ...EMPTY_SNAPSHOT, ...json.snapshot } as StationSnapshot,
        pass: json.pass || "",
      };
    return json.reason === "signed_out"
      ? { state: "signed-out" }
      : { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

/** Takes away the open copy of the figures that older versions made. */
export async function removeOpenCopy(stationId: string): Promise<void> {
  const { callIntegration } =
    await import("@/react-app/lib/integrations-client");
  await callIntegration("open-copy-remove", { stationId }).catch(() => null);
}
