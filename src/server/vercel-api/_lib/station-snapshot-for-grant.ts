/**
 * Authoritative station data for a Company-QR / shared-grant member.
 *
 * WHY THIS EXISTS
 * The member portal used to render a *published snapshot* — a partial copy the
 * owner's browser uploaded to Storage. That copy went stale the moment the
 * owner changed a price or completed a sale, and it was built from FuelContext
 * state fields that are `null` for salesHistory/employees/expenses/offloading,
 * so the member saw "Total Revenue 0", no staff and no payments while the owner
 * saw real figures. Two views of one station therefore contradicted each other.
 *
 * Instead, the member now reads the SAME authoritative station rows the owner
 * reads, resolved server-side with the service role and authorised by the grant
 * code itself. One source of truth, no copy to drift, and no RLS secret is ever
 * handed to the browser — only the specific station-scoped operational data.
 *
 * Authorisation: the grant code is the credential. Revocation, disablement,
 * expiry and the use cap are enforced here (and in `redeem_company_grant`)
 * before any row is read, so a revoked link can never read station data.
 */
import zlib from "node:zlib";
import {
  modeToReadOnly,
  resolveAccessMode,
  type AccessMode,
} from "../../../react-app/lib/access-mode.js";
// Relative + explicit `.js` extension: this module is compiled by the Vercel
// function bundler (node16 resolution), which does not resolve the `@/` path
// alias. Both targets are dependency-free reference tables, so they are safe
// to pull into the serverless bundle.
import {
  getCountryPrice,
  normalizeFuelType,
} from "../../../react-app/config/pricing.js";
import {
  getCountryByCode,
  getCountryByCurrency,
  normalizeCurrencyCode,
} from "../../../react-app/lib/world-country-utils.js";
import {
  resolveVisibleTabIds,
  tabsOf,
} from "../../../react-app/lib/member-portal-tabs.js";
import {
  dayIn,
  debtRows,
  owedBy,
  ownShifts,
  permitRows,
  planRows,
  pumpRows,
  salesFigures,
  shiftRows,
  tankRows,
} from "../../../react-app/lib/branch-figures.js";
import {
  EPRA_TOWNS,
  epraTownFromText,
  findEpraTown,
} from "../../../react-app/config/epra-prices.js";
import { currentEpraTable, townPrice } from "./epra-live.js";
import { waitMinutes } from "../../../react-app/lib/change-kinds.js";

export interface GrantIdentity {
  grantId: string;
  stationId: string;
  ownerId: string;
  memberName: string;
  memberRole: string;
  readOnly: boolean;
  accessMode: string;
  allowedTabs: string[];
  scopeCapabilities?: string[];
  expiresAt: string | null;
  /** How the grant was resolved — surfaced only for diagnostics. */
  source: "table" | "mirror";
}

export type GrantResolveFailure =
  "invalid" | "disabled" | "revoked" | "expired" | "used_up";

export interface GrantResolveResult {
  grant: GrantIdentity | null;
  reason?: GrantResolveFailure;
}

/** Unwrap the `{__compressed,c,o}` / `{__c,d}` / double-encoded envelopes. */
export function decodeStored(raw: unknown): unknown {
  if (
    raw &&
    typeof raw === "object" &&
    (raw as { __compressed?: boolean }).__compressed === true &&
    typeof (raw as { c?: unknown }).c === "string"
  ) {
    try {
      return JSON.parse(
        zlib
          .gunzipSync(Buffer.from((raw as { c: string }).c, "base64"))
          .toString(),
      );
    } catch {
      /* fall through */
    }
  }
  if (
    raw &&
    typeof raw === "object" &&
    (raw as { __c?: number }).__c === 1 &&
    typeof (raw as { d?: unknown }).d === "string"
  ) {
    try {
      return JSON.parse(
        zlib
          .gunzipSync(Buffer.from((raw as { d: string }).d, "base64"))
          .toString(),
      );
    } catch {
      /* fall through */
    }
  }
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

interface GrantRowLike {
  id?: unknown;
  revoked?: unknown;
  enabled?: unknown;
  expires_at?: unknown;
  expiresAt?: unknown;
  max_uses?: unknown;
  maxUses?: unknown;
  uses?: unknown;
  station_id?: unknown;
  stationId?: unknown;
  owner_id?: unknown;
  ownerId?: unknown;
  member_name?: unknown;
  memberName?: unknown;
  member_role?: unknown;
  memberRole?: unknown;
  read_only?: unknown;
  readOnly?: unknown;
  access_mode?: unknown;
  accessMode?: unknown;
  allowed_tabs?: unknown;
  allowedTabs?: unknown;
  scope_tabs?: unknown;
  scopeTabs?: unknown;
  scope_capabilities?: unknown;
  scopeCapabilities?: unknown;
}

/** Numeric ms epoch from an ISO string OR a numeric ms value. */
function toEpochMs(value: unknown): number | null {
  if (value == null || value === "") return null;
  const t = typeof value === "number" ? value : Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}

/**
 * Authorise a grant code and return the station it grants access to.
 *
 * Order matters: the relational `company_grants` table is the source of truth,
 * and the `app_kv` mirror is only consulted for grants created before the
 * table existed.
 */
export async function resolveGrantForAccess(
  code: string,
  supabaseUrl: string,
  serviceKey: string,
  /**
   * Only somebody who redeemed the link was told its id. The number of uses is
   * how many may sign in with it: signing in used the last one up, and the
   * person was then refused the figures.
   */
  redeemedId = "",
): Promise<GrantResolveResult> {
  const clean = String(code || "").trim();
  if (!clean) return { grant: null, reason: "invalid" };

  const fromRow = (row: GrantRowLike, source: "table" | "mirror") => {
    const expiresMs = toEpochMs(row.expires_at ?? row.expiresAt);
    if (row.revoked === true)
      return { grant: null, reason: "revoked" as const };
    if (row.enabled === false)
      return { grant: null, reason: "disabled" as const };
    if (expiresMs != null && expiresMs <= Date.now())
      return { grant: null, reason: "expired" as const };
    const maxUses = row.max_uses == null ? null : Number(row.max_uses);
    const uses = Number(row.uses ?? 0);
    if (
      maxUses != null &&
      Number.isFinite(maxUses) &&
      uses >= maxUses &&
      (!redeemedId || redeemedId !== String(row.id ?? ""))
    )
      return { grant: null, reason: "used_up" as const };

    // Canonical-first: a `full`/`edit` grant can never be demoted to read-only
    // by a stale legacy flag, and read-only is derived from the mode.
    const accessMode: AccessMode = resolveAccessMode({
      access_mode: row.access_mode,
      accessMode: row.accessMode,
      read_only: row.read_only,
      readOnly: row.readOnly,
    });
    return {
      grant: {
        grantId: String(row.id ?? ""),
        stationId: String(row.station_id ?? row.stationId ?? ""),
        ownerId: String(row.owner_id ?? row.ownerId ?? ""),
        memberName: String(row.member_name ?? row.memberName ?? "Team Member"),
        memberRole: String(row.member_role ?? row.memberRole ?? "Staff"),
        readOnly: modeToReadOnly(accessMode),
        accessMode,
        allowedTabs: tabsOf(
          row.allowed_tabs ?? row.allowedTabs,
          row.scope_tabs ?? row.scopeTabs,
        ),
        scopeCapabilities: (Array.isArray(row.scope_capabilities)
          ? row.scope_capabilities
          : Array.isArray(row.scopeCapabilities)
            ? row.scopeCapabilities
            : []
        ).map(String),
        expiresAt: expiresMs != null ? new Date(expiresMs).toISOString() : null,
        source,
      } as GrantIdentity,
    };
  };

  // 1) Relational table (case-insensitive; QR codes are mixed case).
  const authUrl = new URL("/rest/v1/company_grants", supabaseUrl);
  authUrl.searchParams.set("select", "*");
  authUrl.searchParams.set("code", `ilike.${clean}`);
  authUrl.searchParams.set("limit", "1");
  const authResp = await fetch(authUrl, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (authResp.ok) {
    const rows = (await authResp.json()) as GrantRowLike[];
    if (rows.length) return fromRow(rows[0], "table");
  }

  // 2) Legacy app_kv mirror (pre-relational grants).
  const mirrorUrl = new URL("/rest/v1/app_kv", supabaseUrl);
  mirrorUrl.searchParams.set("select", "data");
  // `ilike` treats `_` as a single-char wildcard, so the exact-code check
  // below is what actually authorises — never the pattern match alone.
  mirrorUrl.searchParams.set(
    "id",
    `ilike.company_grant_${clean.replace(/[%_\\]/g, (c) => `\\${c}`)}__%`,
  );
  mirrorUrl.searchParams.set("limit", "1");
  const mirrorResp = await fetch(mirrorUrl, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (mirrorResp.ok) {
    const rows = (await mirrorResp.json()) as { data: unknown }[];
    if (rows.length) {
      const decoded = decodeStored(rows[0].data) as
        (GrantRowLike & { code?: unknown }) | null;
      if (decoded && typeof decoded === "object") {
        if (String(decoded.code ?? "").toLowerCase() !== clean.toLowerCase()) {
          return { grant: null, reason: "invalid" };
        }
        return fromRow(decoded, "mirror");
      }
    }
  }

  return { grant: null, reason: "invalid" };
}

/** All station-scoped app_kv rows, keyed by their logical (unscoped) name. */
export async function readStationRows(
  ownerId: string,
  stationId: string,
  supabaseUrl: string,
  serviceKey: string,
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const url = new URL("/rest/v1/app_kv", supabaseUrl);
  url.searchParams.set("select", "id,data");
  url.searchParams.set("owner_id", `eq.${ownerId}`);
  url.searchParams.set("station_id", `eq.${stationId}`);
  url.searchParams.set("limit", "1000");
  const resp = await fetch(url, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!resp.ok) return out;
  const rows = (await resp.json()) as { id: string; data: unknown }[];
  for (const row of rows) {
    const id = String(row.id || "");
    let logical = id.split("__")[0];
    // FuelContext's per-station compact blob is named by construction.
    if (/^user_.+_compact$/.test(logical)) logical = "__compact__";
    if (!out.has(logical)) out.set(logical, decodeStored(row.data));
  }
  return out;
}

/**
 * The station's own record from the `stations` table — the SAME row the owner's
 * app reads to decide its market, currency and display name.
 *
 * WHY THIS IS REQUIRED
 * The compact blob is a cache written by the browser, and the wizard-era
 * defaults can linger in it: this station's blob still carries
 * `companyData.currency: "KSh"` with no country at all, while the `stations`
 * row says `country: US, currency: USD`. Resolving the market from the blob
 * therefore picked Kenya, and the plausibility guard then discarded the
 * station's real USD price as implausible — the member saw a price the owner
 * never saw. The station record is authoritative; the blob is only a fallback
 * for fields the record does not carry.
 *
 * A failure to read the record is deliberately non-fatal: the caller falls
 * back to the blob, so a transient REST error cannot take the endpoint down.
 */
export async function readStationRecord(
  stationId: string,
  supabaseUrl: string,
  serviceKey: string,
): Promise<Record<string, unknown>> {
  try {
    const url = new URL("/rest/v1/stations", supabaseUrl);
    url.searchParams.set(
      "select",
      "name,code,country,currency,location,phone,email,timezone",
    );
    url.searchParams.set("id", `eq.${stationId}`);
    url.searchParams.set("limit", "1");
    const resp = await fetch(url, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!resp.ok) return {};
    const rows = (await resp.json()) as Record<string, unknown>[];
    return rows?.[0] || {};
  } catch {
    return {};
  }
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
}

/**
 * The station's own market, from the station's own record. Never the reader's
 * locale: a member in a different country must be judged against the station's
 * prices, not their own reference band.
 */
function resolveStationMarketCountry(
  station: Record<string, unknown>,
  company: Record<string, unknown>,
  compact: Record<string, unknown>,
): string {
  // Authoritative signals first: the `stations` row the owner's app reads,
  // then the blob's own explicit country, then the blob's company identity.
  const explicit = str(
    station.country,
    company.country,
    compact.country,
  ).toUpperCase();
  if (/^[A-Z]{2}$/.test(explicit)) return explicit;
  // A symbol is accepted here as a last resort: if "KSh" is the only signal a
  // record carries, Kenya is the honest inference. The DISPLAY currency is
  // held to a stricter rule (see resolveStationCurrencyCode) because that is
  // the value the member actually reads.
  const byCurrency = getCountryByCurrency(
    str(
      station.currency,
      company.companyCurrency,
      company.currency,
      compact.companyCurrency,
      compact.currency,
    ),
  );
  return (byCurrency || "").toUpperCase();
}

/**
 * The currency CODE to hand the member UI. The owner's app runs the same
 * resolution (`resolveCurrencySymbol`): a stale symbol is discarded in favour
 * of the station's country, so the member can never render "KSh 1.42" for a
 * USD station.
 */
function resolveStationCurrencyCode(
  station: Record<string, unknown>,
  company: Record<string, unknown>,
  compact: Record<string, unknown>,
  marketCountry: string,
): string {
  // The stations row carries the code the owner sees. Only real code fields are
  // consulted here: a bare symbol like "KSh" must never be promoted to a code
  // (it resolves to the WRONG country's currency), which is why `currency` is
  // deliberately absent from this list.
  const code = normalizeCurrencyCode(
    str(station.currency, company.companyCurrency, compact.companyCurrency),
  );
  if (code) return code;
  const fromCountry = marketCountry
    ? getCountryByCode(marketCountry)?.currency
    : undefined;
  return (fromCountry || "USD").toUpperCase();
}

/**
 * Same band `isPlausibleStationPrice` applies on the client (25%..400% of the
 * country reference for that fuel). Kept to the shared reference tables so
 * server and client cannot drift; an unknown country is never rejected.
 */
function isPlausibleForMarket(
  price: number,
  countryCode: string,
  fuelType: string,
): boolean {
  if (!Number.isFinite(price) || price <= 0) return false;
  const cc = (countryCode || "").toUpperCase();
  if (!cc) return true;
  const reference = getCountryPrice(
    cc,
    normalizeFuelType(fuelType) || fuelType,
  );
  if (!reference || !Number.isFinite(reference.price) || reference.price <= 0) {
    return true;
  }
  return price >= reference.price * 0.25 && price <= reference.price * 4;
}

function num(...candidates: unknown[]): number {
  for (const c of candidates) {
    const n = typeof c === "number" ? c : parseFloat(String(c ?? ""));
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function str(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c;
    if (typeof c === "number") return String(c);
  }
  return "";
}

/**
 * Build the member-facing station payload from the SAME authoritative rows the
 * owner's app reads. Shape matches the client's `StationSnapshot` so the
 * existing read-only portal renders unchanged.
 */
export async function buildStationSnapshotForGrant(
  grant: GrantIdentity,
  supabaseUrl: string,
  serviceKey: string,
): Promise<Record<string, unknown>> {
  const { stationId, ownerId } = grant;
  const rows = await readStationRows(
    ownerId,
    stationId,
    supabaseUrl,
    serviceKey,
  );
  const compact = (rows.get("__compact__") || {}) as Record<string, unknown>;
  const compactCompany = (compact.companyData || {}) as Record<string, unknown>;
  // The station's own record is the authority for market, currency and name.
  // The blob is a browser cache and can still carry wizard-era defaults.
  const station = await readStationRecord(stationId, supabaseUrl, serviceKey);

  // ── Fuel prices + pumps (canonical fuel_types_config) ──────────────────
  const fuelConfig = asArray(rows.get("fuel_types_config"));
  const stationCountry = resolveStationMarketCountry(
    station,
    compactCompany,
    compact as Record<string, unknown>,
  );
  const fuelPrices = fuelConfig
    .filter((f) => f.active !== false)
    .map((f) => {
      const raw = num(f.price);
      const label = str(f.localName, f.name);
      // Mirror `useStationFuelTypes`: a price that cannot be right for the
      // station's OWN market is "unknown" (0), never silently replaced. The
      // member must see exactly what the owner sees.
      const price = isPlausibleForMarket(raw, stationCountry, label) ? raw : 0;
      return { label, price, code: str(f.code) };
    });
  const counted = fuelConfig
    .filter((f) => f.active !== false)
    .map((f) => ({ fuel: str(f.localName, f.name), count: num(f.pumpCount) }))
    .filter((p) => p.fuel && p.count > 0);
  const pumps = counted.length ? counted : pumpRows(compact);

  // ── Sales: canonical POS ledger (same source the owner's KPIs read) ────
  const posTxns = asArray(rows.get("pos_transactions"));
  const recentSales = posTxns
    .slice()
    .sort(
      (a, b) =>
        Date.parse(String(a.timestamp ?? a.createdAt ?? "")) -
        Date.parse(String(b.timestamp ?? b.createdAt ?? "")),
    )
    .slice(-30)
    .reverse()
    .map((t) => {
      const items = asArray(t.items);
      const litres = items.reduce((s, i) => s + num(i.litres, i.quantity), 0);
      const firstFuel = items.find((i) => str(i.fuelType));
      return {
        invoice: str(t.invoiceNumber, t.receiptNumber, t.id),
        date: str(t.timestamp, t.createdAt),
        total: num(t.total),
        fuel: str(firstFuel?.fuelType),
        litres,
        payment: str(t.paymentMethod, t.payment),
      };
    });
  // The shifts hold every sale; the till is a part of them. Reading only the
  // till showed 0 to everybody who keeps the sales in Sales Tracking.
  const timezone = str(station.timezone) || "Africa/Nairobi";
  const today = dayIn(timezone);
  const figures = salesFigures(compact.salesHistory, today);
  const salesKpis = {
    totalRevenue: figures.lastShift
      ? figures.month
      : posTxns.reduce((s, t) => s + num(t.total), 0),
    totalFuelSold: figures.lastShift
      ? figures.litresMonth
      : posTxns.reduce(
          (s, t) =>
            s +
            asArray(t.items).reduce((a, i) => a + num(i.litres, i.quantity), 0),
          0,
        ),
    transactionCount: posTxns.length,
  };
  const town =
    stationCountry === "KE"
      ? findEpraTown(str(rows.get("pricing_town")), EPRA_TOWNS)?.town ||
        epraTownFromText(str(station.location))?.town ||
        epraTownFromText(str(compactCompany.physicalAddress))?.town ||
        ""
      : "";
  const table = town ? await currentEpraTable().catch(() => null) : null;
  const epraRow = table && town ? townPrice(table, town) : undefined;
  const epra =
    table && epraRow
      ? {
          town: epraRow.town,
          validTo: table.to,
          petrol: epraRow.petrol,
          diesel: epraRow.diesel,
          kerosene: epraRow.kerosene,
        }
      : null;

  // ── Invoices / customers (compact blob — the authoritative store) ──────
  const invoicesObj = (compact.invoices || {}) as Record<string, unknown>;
  const invoices = Object.values(invoicesObj)
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .slice(-30)
    .reverse()
    .map((inv) => {
      const customer = inv.customer as Record<string, unknown> | undefined;
      // `status` is the field of record. Never derive it from a truthy
      // fallback: `status || paid` made every non-paid invoice render "paid".
      const status =
        typeof inv.status === "string" && inv.status
          ? inv.status
          : inv.paid === true
            ? "paid"
            : "unpaid";
      return {
        number: str(inv.invoiceNumber, inv.number, inv.id),
        customer: str(customer?.name, inv.customerName, inv.clientName),
        total: num(inv.totalAmount, inv.total, inv.amount),
        date: str(inv.date, inv.issueDate, inv.createdAt),
        status,
      };
    });

  // People with a phone or an email: loyalty members and credit customers.
  const clientsObj = [
    ...asArray(rows.get("loyalty_customers")),
    ...asArray(rows.get("credit_accounts")),
  ] as unknown as Record<string, unknown>;
  const customers = Object.values(clientsObj)
    .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
    .slice(0, 100)
    .map((c) => ({
      name: str(c.name, c.customerName),
      phone: str(c.phone, c.contact),
      email: str(c.email),
    }))
    .filter((c) => c.name);

  // ── Credit, expenses, payments, suppliers, staff, maintenance ──────────
  const creditAccounts = debtRows(rows.get("credit_accounts"), compact)
    .filter((a) => a.name)
    .slice(0, 200);
  const owed = owedBy(rows.get("credit_accounts"), compact);

  const expenses = asArray(rows.get("expenses_data"))
    .slice(-50)
    .reverse()
    .map((e) => ({
      category: str(e.category, e.type) || "Other",
      description: str(e.description, e.vendor),
      amount: num(e.amount, e.cost),
      date: str(e.date, e.createdAt),
    }));

  const payments = asArray(rows.get("mpesa_transactions"))
    .slice(-50)
    .reverse()
    .map((p) => ({
      ref: str(p.transaction_ref, p.reference, p.ref, p.receipt),
      amount: num(p.amount),
      status: str(p.status),
      origin: str(p.origin, p.source),
      date: str(p.transaction_time, p.date, p.createdAt),
    }));

  const purchases: Record<string, unknown>[] = [];
  asArray(rows.get("suppliers_data"))
    .slice(0, 50)
    .forEach((s) =>
      purchases.push({
        type: "supplier",
        name: str(s.name, s.supplierName),
        amount: num(s.currentBalance, s.balance, s.totalDue),
        date: str(s.createdAt, s.date),
        status: str(s.status) || "active",
      }),
    );
  asArray(rows.get("purchase_orders"))
    .slice(0, 50)
    .forEach((po) =>
      purchases.push({
        type: "purchase-order",
        name: str(po.supplierName, po.supplier) || "Purchase Order",
        amount: num(po.total, po.amount),
        date: str(po.createdAt, po.date),
        status: str(po.status) || "open",
      }),
    );

  const employees = asArray(rows.get("payroll_employees")).map((e) => ({
    name: str(e.fullName, e.full_name, e.name, e.employeeName),
    role: str(e.role, e.position),
    status: str(e.status) || (e.active === false ? "inactive" : "active"),
  }));

  const shifts = asArray(rows.get("shift_employees")).map((e) => ({
    name: str(e.fullName, e.full_name, e.name, e.employeeName),
    role: str(e.role, e.position),
    phone: str(e.phone),
    active: e.active !== false && str(e.status) !== "inactive",
  }));

  const maintenance = asArray(rows.get("maintenance_records"))
    .slice(0, 50)
    .map((m) => ({
      title: str(m.title, m.description, m.equipment) || "Maintenance",
      equipment: str(m.equipmentName, m.equipment, m.category),
      cost: num(m.cost, m.amount),
      status: str(m.status) || "open",
      date: str(m.scheduledDate, m.date, m.createdAt),
    }));

  const contacts = asArray(rows.get("comm_contacts"))
    .slice(0, 50)
    .map((c) => ({
      name: str(c.name),
      phone: str(c.phone),
      email: str(c.email),
      tags: Array.isArray(c.tags)
        ? (c.tags as string[]).join(", ")
        : str(c.tags),
      starred: Boolean(c.starred),
    }));

  const quality = asArray(rows.get("fuel_quality_tests"))
    .slice(0, 50)
    .map((q) => ({
      fuel: str(q.fuelType, q.fuel),
      testType: str(q.testType, q.test, q.type) || "Quality Test",
      result:
        str(q.result, q.reading) ||
        (Number(q.density) > 0 ? `Density ${q.density} kg/m³` : ""),
      status: q.passed
        ? "Pass"
        : q.passed === false
          ? "Fail"
          : str(q.status) || "Pending",
      date: str(q.date, q.createdAt),
    }));

  // ── Deliveries / offloading (compact blob) ─────────────────────────────
  const deliveryRows = asArray(
    (compact.deliveryData as Record<string, unknown> | undefined)?.rows,
  );
  const deliveries = deliveryRows
    .slice(-50)
    .reverse()
    .map((d) => ({
      date: str(d.date),
      reg: str(d.reg, d.vehicle, d.truck),
      fuel: str(d.fuel),
      litres: num(d.litres),
      amount: num(d.amount),
      name: str(d.name),
      debt: num(d.debt),
    }));

  const offloading = asArray(compact.offloadingRecords)
    .slice(-50)
    .reverse()
    .map((o) => ({
      truck: str(o.truckNumber, o.truck, o.vehicle),
      fuel: str(o.fuelType),
      litres: num(o.litres, o.actualLiters, o.quantity, o.volume),
      date: str(o.date, o.offloadDate),
    }));

  const payable = purchases
    .filter((p) => p.type === "purchase-order")
    .reduce((s, p) => s + num(p.amount), 0);
  const balanceDue = owed;
  const tankLevels = tankRows(
    compact.salesHistory,
    rows.get("tank_monitor_readings"),
  ).map((t) => ({
    fuel: t.fuel,
    opening: 0,
    closing: t.litres,
    date: t.date,
    water: t.water,
  }));
  /** What this person asked for, and what became of it. */
  const requests = [...rows.entries()]
    .filter(([k]) => k.startsWith("change_request_"))
    .map(([, v]) => v as Record<string, unknown>)
    .filter((r) => r && r.by === grant.grantId)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 20);

  const full: Record<string, unknown> = {
    stationId,
    // The stations row names the station; the blob's company name is empty on
    // wizard-era stations, which is why the member used to see "Station" while
    // the owner saw the real name.
    stationName: str(station.name, compactCompany.name) || "Station",
    stationLocation: str(station.location, compactCompany.physicalAddress),
    currency: resolveStationCurrencyCode(
      station,
      compactCompany,
      compact as Record<string, unknown>,
      stationCountry,
    ),
    updatedAt: Date.now(),
    fuelPrices,
    pumps,
    tankLevels,
    sales: figures,
    savedShifts: shiftRows(compact.salesHistory),
    plan: planRows(rows.get("shift_data"), today),
    permits: permitRows(rows.get("compliance_documents")),
    mine: ownShifts(rows.get("shift_data"), grant.memberName),
    requests,
    epra,
    today,
    stationPhone: str(station.phone, compactCompany.contacts),
    stationEmail: str(station.email, compactCompany.email),
    logo: /^(https:|data:image)/.test(str(compactCompany.logo))
      ? str(compactCompany.logo).slice(0, 400_000)
      : "",
    waitMinutes: waitMinutes(rows.get("change_settings")),
    recentSales,
    salesKpis,
    creditAccounts,
    expenses,
    invoices,
    offloading,
    employees,
    // Public/shared snapshots must never contain credentials, tax PINs or
    // other account-level secrets. Contact details are gated below by the
    // communication tab; compliance identifiers are deliberately excluded.
    companyData: {
      name: str(compactCompany.name) || "Station",
    },
    deliveries,
    customers,
    purchases,
    maintenance,
    contacts,
    quality,
    shifts,
    payments,
    reportKpis: {
      totalDebt: balanceDue,
      totalExpenses: expenses.reduce((s, e) => s + num(e.amount), 0),
      totalCreditOutstanding: creditAccounts.reduce(
        (s, c) => s + num(c.balance),
        0,
      ),
      totalPayables: payable,
      totalDeliveries: deliveries.length,
      totalOffloading: offloading.length,
      totalTeamMembers: employees.length,
      totalActiveShifts: shifts.filter((s) => s.active !== false).length,
    },
    /** Advisory only — the member UI already filters tabs by this. */
    allowedTabs: grant.allowedTabs,
    dataSource: "live",
  };

  // ── Section gating (server-enforced) ─────────────────────────────────
  // The member UI filters which TABS it renders, but the payload itself must
  // not carry data for sections the owner did not grant. Otherwise a member
  // could read the response directly and see everything. Mirror the client's
  // role-default tab sets here so both sides agree.
  const effective = new Set<string>(
    resolveVisibleTabIds({
      accessMode: grant.accessMode,
      memberRole: grant.memberRole,
      allowedTabs: grant.allowedTabs,
      scopeCapabilities: (grant.scopeCapabilities || []) as never,
    }),
  );

  const gate = <T>(tabIds: string[], value: T): T | [] =>
    tabIds.some((id) => effective.has(id)) ? value : [];

  return {
    ...full,
    fuelPrices: gate(["dashboard", "price-finder", "fueltypes"], fuelPrices),
    pumps: gate(["dashboard", "pos", "pumpmapping"], pumps),
    tankLevels: gate(["inventory"], tankLevels),
    sales: [
      "sales",
      "dashboard",
      "reports",
      "analytics",
      "fuelsalesreport",
    ].some((t) => effective.has(t))
      ? figures
      : null,
    savedShifts: gate(
      ["sales", "reports", "fuelsalesreport", "analytics"],
      full.savedShifts as unknown[],
    ),
    plan: gate(["shifts", "team"], full.plan as unknown[]),
    permits: gate(["regional", "reports"], full.permits as unknown[]),
    allowedTabs: [...effective],
    recentSales: gate(
      ["sales", "pos", "reports", "fuelsalesreport", "analytics"],
      recentSales,
    ),
    salesKpis: gate(
      ["sales", "pos", "reports", "dashboard", "fuelsalesreport", "analytics"],
      salesKpis,
    ),
    creditAccounts: gate(["credit"], creditAccounts),
    expenses: gate(["expenses", "reports", "analytics"], expenses),
    invoices: gate(["invoice"], invoices),
    offloading: gate(["offloading", "delivery"], offloading),
    employees: gate(["payroll", "team"], employees),
    shifts: gate(["team", "shifts"], shifts),
    maintenance: gate(["maintenance"], maintenance),
    contacts: gate(["communication"], contacts),
    quality: gate(["fueltypes", "quality"], quality),
    customers: gate(["customers"], customers),
    purchases: gate(["suppliers"], purchases),
    deliveries: gate(["delivery"], deliveries),
    payments: gate(["mpesa", "livetransaction"], payments),
    companyData: effective.has("communication")
      ? {
          name: str(compactCompany.name) || "Station",
          phone: str(compactCompany.contacts),
          email: str(compactCompany.email),
        }
      : { name: str(compactCompany.name) || "Station" },
    // Aggregates are derived from gated sections — gate each one by the same
    // section so a member cannot read a total for a section they can't see.
    reportKpis: {
      totalDebt: effective.has("credit") ? balanceDue : 0,
      totalExpenses: effective.has("expenses")
        ? expenses.reduce((s, e) => s + num(e.amount), 0)
        : 0,
      totalCreditOutstanding: effective.has("credit") ? owed : 0,
      totalPayables: effective.has("suppliers") ? payable : 0,
      totalDeliveries: effective.has("delivery") ? deliveries.length : 0,
      totalOffloading: effective.has("delivery") ? offloading.length : 0,
      totalTeamMembers:
        effective.has("team") || effective.has("payroll")
          ? employees.length
          : 0,
      totalActiveShifts: effective.has("team") ? shifts.length : 0,
    },
  };
}
