/**
 * Who changed what, and when.
 *
 * The Audit Trail only read a database table that few actions write to, so it
 * was empty for most stations. Every record of a station is saved through one
 * service; what changed in it is worked out there and kept per month in
 * `activity_log_2027-01`.
 *
 * Secrets, pay and balances are never written down, only that they changed.
 */
export interface Activity {
  id: string;
  at: string;
  by: string;
  /** The tab it belongs to, as the person knows it. */
  area: string;
  tab: string;
  action: "added" | "changed" | "deleted";
  what: string;
  /** "Price: 180 to 185" */
  details?: string;
}

interface Kind {
  area: string;
  tab: string;
  /** What one entry is called. */
  one: string;
  /** Only say that it changed, not what or how much. */
  quiet?: boolean;
}
const k = (area: string, tab: string, one: string, quiet = false): Kind => ({
  area,
  tab,
  one,
  quiet,
});

export const KINDS: Record<string, Kind> = {
  expenses_data: k("Expenses", "expenses", "expense"),
  expense_budget: k("Expenses", "expenses", "monthly budget"),
  credit_accounts: k("Credit", "credit", "credit account"),
  credit_transactions: k("Credit", "credit", "credit entry"),
  scheduled_debt_reminders: k("Credit", "credit", "planned reminder"),
  change_settings: k("Team", "team", "request"),
  name_links: k("Settings", "settings", "name"),
  payment_details: k("Credit", "credit", "way to pay"),
  fleet_cards: k("Credit", "credit", "fleet card"),
  customer_price_lists: k("Credit", "credit", "agreed price"),
  loyalty_customers: k("Customers", "customers", "member"),
  loyalty_rewards: k("Customers", "customers", "reward"),
  loyalty_config: k("Customers", "customers", "loyalty rules"),
  customer_complaints: k("Customers", "customers", "complaint"),
  punch_cards: k("Customers", "customers", "punch card"),
  quotations: k("Invoice", "invoice", "quotation"),
  custom_receipts: k("Invoice", "invoice", "receipt"),
  documents_config: k("Invoice", "invoice", "document settings"),
  pos_transactions: k("Point of Sale", "pos", "sale"),
  mpesa_transactions: k("M-PESA", "mpesa", "payment"),
  fuel_types_config: k("Fuel Types", "fueltypes", "fuel"),
  price_schedules: k("Fuel Types", "fueltypes", "planned price"),
  fuel_quality_tests: k("Fuel Types", "fueltypes", "quality test"),
  tank_monitor_readings: k("Stock", "inventory", "tank reading"),
  suppliers_data: k("Suppliers", "suppliers", "supplier"),
  purchase_orders: k("Suppliers", "suppliers", "order"),
  supplier_contracts: k("Suppliers", "suppliers", "contract"),
  generator_fuel_tracker: k("Generator", "generator", "generator"),
  power_outages: k("Generator", "generator", "power cut"),
  maintenance_records: k("Maintenance", "maintenance", "job"),
  payroll_employees: k("Payroll", "payroll", "employee", true),
  payroll_settings: k("Payroll", "payroll", "payroll settings", true),
  records_removed: k("Expenses", "expenses", "record taken out"),
  payroll_closed: k("Payroll", "payroll", "closed month", true),
  staff_loans: k("Payroll", "payroll", "staff advance", true),
  payslip_records: k("Payroll", "payroll", "payslip", true),
  bank_ledger_entries: k("Finance", "expenses", "bank entry"),
  gift_vouchers: k("Customers", "customers", "gift voucher"),
  discount_approvals: k("Point of Sale", "pos", "discount"),
  tankers: k("Fuel Offloading", "offloading", "tanker"),
  shift_employees: k("Team", "team", "worker", true),
  shift_data: k("Team", "team", "shift plan", true),
  shift_handovers: k("Team", "team", "handover"),
  station_teams: k("Team", "team", "team"),
  team_members: k("Team", "team", "person", true),
  team_invites: k("Team", "team", "invitation", true),
  leave_requests_data: k("Team", "team", "leave request", true),
  custom_roles: k("Team", "team", "role"),
  role_tab_grants: k("Team", "team", "role access", true),
  projects_data: k("Projects", "projtime", "project"),
  time_entries_data: k("Projects", "projtime", "time entry"),
  comm_contacts: k("Communication", "communication", "contact", true),
  comm_messages: k("Communication", "communication", "message", true),
  comm_templates: k("Communication", "communication", "template"),
  agreements: k("Agreements", "agreements", "agreement"),
  web_studio_content: k("Web Studio", "webstudio", "page"),
  mini_site_config: k("Web Studio", "webstudio", "customer site"),
  call_center_calls: k("Call Center", "callcenter", "call"),
  call_center_followups: k("Call Center", "callcenter", "follow-up"),
  automation_prefs: k("Automation", "automation", "automation"),
  general_settings_v1: k("Settings", "settings", "settings", true),
  mpesa_config: k("Integrations", "integration", "M-PESA set-up", true),
  kopokopo_config: k("Integrations", "integration", "KopoKopo set-up", true),
  payhero_config: k("Integrations", "integration", "PayHero set-up", true),
  integration_connectors: k("Integrations", "integration", "connection", true),
  integration_webhooks: k("Integrations", "integration", "webhook", true),
  integration_apikeys: k("Integrations", "integration", "API key", true),
};
/** Parts of the station record that other tabs keep their data in. */
export const PARTS: Record<string, Kind> = {
  salesHistory: k("Sales", "sales", "shift"),
  invoices: k("Invoice", "invoice", "invoice"),
  clients: k("Fuel Statement", "delivery", "customer sheet"),
  offloadingRecords: k("Fuel Offloading", "offloading", "delivery"),
  companyData: k("Settings", "settings", "business details", true),
};
const kindOf = (key: string): Kind | undefined => {
  if (KINDS[key]) return KINDS[key];
  if (/^compliance_/.test(key)) return k("Compliance", "regional", "permit");
  // Integration Hub puts the station in the name too.
  const hub = /^integration_(connectors|webhooks|apikeys)_/.exec(key);
  return hub ? KINDS[`integration_${hub[1]}`] : undefined;
};
export const isLogged = (key: string) =>
  !!kindOf(key) || key.endsWith("_compact");

const SECRET =
  /pass|secret|token|key|pin|salary|balance|account|bank|national|signature|logo|photo|image|data$/i;
/** Worked out from other fields, or noise. */
const DERIVED =
  /^(updatedAt|createdAt|id|_id|debt|totals|columns|version|lastSync\w*|status_at)$/;
const words = (key: string) =>
  key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();
const show = (v: unknown) =>
  v === undefined || v === null || v === ""
    ? "nothing"
    : typeof v === "boolean"
      ? v
        ? "yes"
        : "no"
      : String(v).slice(0, 40);

function differences(a: any, b: any): string {
  const out: string[] = [];
  for (const key of new Set([
    ...Object.keys(a || {}),
    ...Object.keys(b || {}),
  ])) {
    if (DERIVED.test(key)) continue;
    const x = a?.[key];
    const y = b?.[key];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    const plain = (v: unknown) => v === null || typeof v !== "object";
    out.push(
      SECRET.test(key) || !plain(x) || !plain(y)
        ? words(key)
        : `${words(key)}: ${show(x)} to ${show(y)}`,
    );
  }
  return out.slice(0, 6).join(", ") + (out.length > 6 ? " and more" : "");
}

const nameOf = (v: any, id: string): string => {
  const s =
    v?.name ??
    v?.customerName ??
    v?.title ??
    v?.description ??
    v?.subject ??
    v?.equipmentName ??
    v?.quoteNumber ??
    v?.receiptNumber ??
    v?.invoiceNumber ??
    v?.invoiceNo ??
    v?.receipt ??
    v?.deliveredTo ??
    v?.customer?.name ??
    v?.fuelType;
  return typeof s === "string" && s.trim() ? s.trim().slice(0, 60) : id;
};

const isRec = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** Entries by id. Lists without ids and plain values give null. */
function entriesOf(v: unknown): Map<string, any> | null {
  if (Array.isArray(v)) {
    if (!v.length) return new Map();
    if (!v.every((x) => isRec(x) && (x.id || x._id))) return null;
    return new Map(v.map((x) => [String(x.id || x._id), x]));
  }
  if (isRec(v)) {
    const list = Object.entries(v);
    if (list.length && list.every(([, x]) => isRec(x))) return new Map(list);
  }
  return null;
}

type Found = Omit<Activity, "id" | "at" | "by">;

function compare(kind: Kind, before: unknown, after: unknown): Found[] {
  const where = { area: kind.area, tab: kind.tab };
  const a = entriesOf(before);
  const b = entriesOf(after);
  if (!a || !b) {
    if (JSON.stringify(before) === JSON.stringify(after)) return [];
    const details =
      !kind.quiet && isRec(before) && isRec(after)
        ? differences(before, after)
        : "";
    return [
      {
        ...where,
        action: "changed",
        what: kind.one,
        ...(details && { details }),
      },
    ];
  }
  const out: Found[] = [];
  const name = (v: any, id: string) => `${kind.one} ${nameOf(v, id)}`;
  for (const [id, v] of b) {
    const old = a.get(id);
    if (!old) out.push({ ...where, action: "added", what: name(v, id) });
    else if (JSON.stringify(old) !== JSON.stringify(v)) {
      const details = differences(old, v);
      if (!details) continue;
      out.push({
        ...where,
        action: "changed",
        what: name(v, id),
        ...(!kind.quiet && { details }),
      });
    }
  }
  for (const [id, v] of a)
    if (!b.has(id))
      out.push({ ...where, action: "deleted", what: name(v, id) });
  // An import adds hundreds at once: one line says it.
  if (out.length > 12) {
    const n = (x: Activity["action"]) =>
      out.filter((o) => o.action === x).length;
    return (["added", "changed", "deleted"] as const).flatMap((action) =>
      n(action)
        ? [{ ...where, action, what: `${n(action)} entries: ${kind.one}` }]
        : [],
    );
  }
  return out;
}

/** What is different between two saved values of one record. */
export function describeChange(
  key: string,
  before: unknown,
  after: unknown,
): Found[] {
  if (key.endsWith("_compact")) {
    if (!isRec(before) || !isRec(after)) return [];
    return Object.entries(PARTS).flatMap(([part, kind]) =>
      part in after ? compare(kind, before[part] ?? {}, after[part] ?? {}) : [],
    );
  }
  const kind = kindOf(key);
  // The first reading on a device is not a change.
  return kind && before !== undefined ? compare(kind, before, after) : [];
}

export const logKey = (month: string) => `activity_log_${month}`;
export const MOST_A_MONTH = 1500;

/** Newest first, with typing in one field kept as one change. */
export function withActivities(list: unknown, more: Activity[]): Activity[] {
  const out = Array.isArray(list) ? [...(list as Activity[])] : [];
  for (const m of more) {
    const last = out[0];
    if (
      last &&
      last.action === "changed" &&
      m.action === "changed" &&
      last.what === m.what &&
      last.by === m.by &&
      Date.parse(m.at) - Date.parse(last.at) < 120_000
    )
      out[0] = { ...last, at: m.at, details: m.details || last.details };
    else out.unshift(m);
  }
  return out.slice(0, MOST_A_MONTH);
}
