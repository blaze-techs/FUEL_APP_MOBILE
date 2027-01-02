import { NAVIGATION_MODULE_TO_WORKSPACE } from "@/react-app/config/navigation-config";

/**
 * Canonical sub-tab registry.
 *
 * `navigation-config.ts` owns the top-level hierarchy (Workspace -> Module).
 * This file owns the level below it: every internal view a module renders,
 * and the id the host must accept for a deep link to land on that view.
 *
 * Why it exists: sub-tab ids were declared inline in ~20 components, so three
 * things had silently drifted apart —
 *   1. the search index covered only 10 hosts, so Compliance was completely
 *      undiscoverable and newer sub-tabs (Quotations, Teams, Leave, Loyalty
 *      Tiers, Punch Cards, Hardware, Call Center, …) could not be searched;
 *   2. only 13 hosts registered `useSubTabDeepLink`, so a search result could
 *      navigate to a tab that had no idea what to do with the payload;
 *   3. ids are case- and spelling-sensitive with no build-time check, so a
 *      rename in a component would quietly break search routing.
 *
 * The ids and labels below were extracted from the components themselves, and
 * `subtab-registry.test.ts` re-extracts them on every run: the registry fails
 * CI the moment it and the UI disagree in either direction.
 */

export interface SubTabDefinition {
  /** The id the host component's tab control uses. */
  id: string;
  /** Human label, matching the rendered tab. */
  label: string;
  /** Optional one-line description surfaced in search results. */
  description?: string;
  /** Extra lowercase keywords that also match in search. */
  keywords?: string;
}

export interface SubTabHost {
  /** Top-level tab id (FuelContext registry id). */
  hostTab: string;
  /**
   * How the host renders its internal navigation. `subtabbar` hosts render
   * <SubTabBar>, `buttons` hosts render an inline button row. Both accept the
   * same deep-link payload; the distinction is documentation only.
   */
  kind: "subtabbar" | "buttons";
  subTabs: SubTabDefinition[];
}

export const SUBTAB_REGISTRY: SubTabHost[] = [
  // ── SubTabBar hosts ──────────────────────────────────────────────────────
  {
    hostTab: "news",
    kind: "subtabbar",
    subTabs: [
      {
        id: "articles",
        label: "News Articles",
        description: "Fuel industry news feed",
        keywords: "headlines press market",
      },
      {
        id: "movies",
        label: "Movies",
        description: "Streaming catalog — movies, series, documentaries",
        keywords: "film series tv shows watch cinema",
      },
      {
        id: "live-tv",
        label: "Live TV",
        description: "Live television channels worldwide",
        keywords: "television channels broadcast stream",
      },
      {
        id: "live-radio",
        label: "Live Radio",
        description: "Live radio stations by genre",
        keywords: "radio stations audio music",
      },
    ],
  },
  {
    hostTab: "settings",
    kind: "subtabbar",
    subTabs: [
      {
        id: "company",
        label: "Business",
        keywords: "company profile general station name logo bank kra pin",
      },
      {
        id: "finance",
        label: "Country and tax",
        keywords: "currency vat timezone finance",
      },
      {
        id: "documents",
        label: "Documents",
        keywords: "invoice quote numbering template terms",
      },
      {
        id: "names",
        label: "Names and spelling",
        keywords:
          "misspelled duplicate customers suppliers vehicles merge join correct",
      },
      { id: "alerts", label: "Alerts", keywords: "notifications bell" },
      {
        id: "security",
        label: "Security",
        keywords: "password session sign out devices",
      },
      {
        id: "appearance",
        label: "Appearance",
        keywords: "theme dark light zoom size",
      },
      {
        id: "tabs",
        label: "Tabs",
        keywords: "tab manager hide order rename landing",
      },
      {
        id: "about",
        label: "About and help",
        keywords: "version update support system",
      },
    ],
  },
  {
    hostTab: "invoice",
    kind: "subtabbar",
    subTabs: [
      { id: "invoice", label: "Invoice", keywords: "bill customer" },
      { id: "sales-invoices", label: "Sales Invoices", keywords: "pos ledger" },
      { id: "quotations", label: "Quotations", keywords: "quote estimate" },
      {
        id: "custom-receipt",
        label: "Custom Receipt",
        keywords: "official receipt branded payment",
      },
    ],
  },
  {
    hostTab: "credit",
    kind: "subtabbar",
    subTabs: [
      { id: "accounts", label: "Credit Accounts" },
      { id: "reminders", label: "Debt Payment Reminders" },
      { id: "aging", label: "Aging", keywords: "overdue buckets" },
      { id: "statements", label: "Statements" },
      { id: "portal", label: "Customer Portal" },
      { id: "pricelists", label: "Price Lists", keywords: "contract price" },
      { id: "fleet", label: "Fleet & Cards", keywords: "fuel card vehicle" },
    ],
  },
  {
    hostTab: "customers",
    kind: "subtabbar",
    subTabs: [
      { id: "customers", label: "Customers", keywords: "loyalty member" },
      { id: "history", label: "Purchase History" },
      { id: "segments", label: "Segments & Events", keywords: "tier churn" },
      { id: "tiers", label: "Loyalty Tiers" },
      { id: "punchcards", label: "Punch Cards" },
      { id: "promos", label: "Promotions" },
      { id: "complaints", label: "Complaints", keywords: "feedback issue" },
      {
        id: "stationpage",
        label: "Station Page",
        keywords: "public website mini site share qr customer link",
      },
    ],
  },
  {
    hostTab: "inventory",
    kind: "subtabbar",
    subTabs: [
      { id: "products", label: "Products", keywords: "catalog item" },
      { id: "tankmonitor", label: "Tank Monitor", keywords: "atg dip level" },
      { id: "dipcalc", label: "Dip to Litres" },
      { id: "calibration", label: "Calibration" },
      { id: "meterproving", label: "Meter Proving" },
      { id: "telemetry", label: "Telemetry Ingest" },
      { id: "adjustments", label: "Adjustments" },
      { id: "transfers", label: "Transfers" },
      { id: "counts", label: "Counts", keywords: "stocktake" },
      { id: "wastage", label: "Wastage" },
      { id: "reorders", label: "Auto-Reorders" },
      { id: "history", label: "History" },
      { id: "movement", label: "Item Ledger" },
      { id: "valuation", label: "Valuation", keywords: "fifo stock value" },
      { id: "abc", label: "ABC Analysis", keywords: "pareto" },
      { id: "enhanced", label: "Pro Inventory" },
    ],
  },
  {
    hostTab: "sales",
    kind: "subtabbar",
    subTabs: [
      {
        id: "record",
        label: "Sales Record Tracking",
        keywords: "close shift readings",
      },
      { id: "report", label: "Monthly Report" },
      { id: "analysis", label: "Nozzle & Attendant" },
      { id: "mix", label: "Fuel Mix" },
      { id: "vehicles", label: "Vehicle Sales" },
      { id: "services", label: "Services", keywords: "car wash" },
      { id: "payrecon", label: "Payment Recon" },
    ],
  },
  {
    hostTab: "fueltypes",
    kind: "subtabbar",
    subTabs: [
      { id: "fueltypes", label: "Fuel Types", keywords: "pump setup" },
      { id: "priceboard", label: "Price Board" },
      { id: "scheduler", label: "Price Scheduler" },
      { id: "ratehistory", label: "Rate History" },
      { id: "quality", label: "Fuel Quality", keywords: "testing" },
    ],
  },
  {
    hostTab: "documents",
    kind: "subtabbar",
    subTabs: [
      { id: "documents", label: "Documents" },
      { id: "converter", label: "Document Converter" },
    ],
  },
  {
    hostTab: "webstudio",
    kind: "subtabbar",
    subTabs: [
      {
        id: "mini",
        label: "Page and design",
        description: "Publish a public website for this station",
        keywords:
          "mini site website public domain share publish branding tagline",
      },
      {
        id: "blog",
        label: "News",
        description: "News on the station's page",
        keywords: "blog articles posts offers",
      },
      {
        id: "videos",
        label: "Videos",
        description: "Promotional videos on the station's page",
        keywords: "promo video youtube tiktok advert clip upload",
      },
      {
        id: "offers",
        label: "Offers",
        description: "Special prices and actions on the station's page",
        keywords: "promotion discount poster advert deal",
      },
      { id: "pictures", label: "Pictures", keywords: "gallery portfolio" },
      { id: "team", label: "Team", keywords: "staff on the web page" },
      { id: "reviews", label: "Reviews", keywords: "testimonials" },
      { id: "questions", label: "Questions", keywords: "faq answers" },
      { id: "jobs", label: "Jobs", keywords: "careers hiring vacancy" },
    ],
  },
  {
    hostTab: "analytics",
    kind: "subtabbar",
    subTabs: [
      {
        id: "analytics",
        label: "How it went",
        keywords: "analytics trend growth best day weekday",
      },
      {
        id: "outlook",
        label: "The next days",
        keywords: "forecast prediction enhanced dashboard",
      },
    ],
  },
  {
    hostTab: "pos",
    kind: "subtabbar",
    subTabs: [
      {
        id: "tax",
        label: "KRA and tax settings",
        keywords: "etims etr pin vat",
      },
    ],
  },
  {
    hostTab: "team",
    kind: "subtabbar",
    subTabs: [
      {
        id: "today",
        label: "Today",
        keywords: "who is here sign in clock absent late cover",
      },
      { id: "team", label: "Everybody", keywords: "members staff people" },
      { id: "teams", label: "Teams" },
      { id: "shifts", label: "Shifts", keywords: "roster schedule rota" },
      { id: "leave", label: "Leave", keywords: "absence holiday sick" },
      { id: "performance", label: "Results", keywords: "kpi performance" },
      {
        id: "access",
        label: "Who can sign in",
        keywords: "invite access code password",
      },
      { id: "roles", label: "Roles and permissions" },
      {
        id: "requests",
        label: "Asked changes",
        keywords: "requests approve permission station access partner",
      },
      { id: "activity", label: "What was done", keywords: "activity audit" },
    ],
  },
  {
    hostTab: "regional",
    kind: "subtabbar",
    subTabs: [
      { id: "today", label: "To do", keywords: "compliance missing late" },
      {
        id: "deadlines",
        label: "Deadlines",
        keywords: "vat paye nssf kra due date tax",
      },
      { id: "rules", label: "Country Rules", keywords: "regulation permit" },
      { id: "documents", label: "My Documents", keywords: "upload expiry" },
      {
        id: "safety",
        label: "Safety & HSSE",
        keywords: "incident permit work",
      },
    ],
  },

  {
    hostTab: "generator",
    kind: "subtabbar",
    subTabs: [
      { id: "runtime", label: "Runtime & Target", keywords: "how long hours" },
      { id: "fuel", label: "Fueling Log", keywords: "refuel refill litres" },
      { id: "readings", label: "Level Readings", keywords: "gauge burn rate" },
      { id: "cuts", label: "Power Cuts", keywords: "outage blackout kplc" },
      { id: "setup", label: "Generator Setup", keywords: "tank size load" },
    ],
  },

  // ── Inline button-row hosts ──────────────────────────────────────────────
  {
    hostTab: "suppliers",
    kind: "buttons",
    subTabs: [
      { id: "suppliers", label: "Suppliers" },
      { id: "orders", label: "Fuel Orders" },
      { id: "purchases", label: "Shop Orders" },
      { id: "contracts", label: "Contracts", keywords: "agreement" },
      { id: "scorecard", label: "Scorecard", keywords: "performance" },
    ],
  },
  {
    hostTab: "expenses",
    kind: "buttons",
    subTabs: [
      { id: "list", label: "Records" },
      { id: "analytics", label: "Analytics", keywords: "budget trend" },
    ],
  },
  {
    hostTab: "payroll",
    kind: "buttons",
    subTabs: [
      { id: "employees", label: "Employees" },
      { id: "payslip", label: "Payslips" },
      {
        id: "closed",
        label: "Closed months",
        keywords: "close payroll correction lock past",
      },
      { id: "commissions", label: "Commissions" },
      { id: "advances", label: "Advances", keywords: "loan sales shift" },
      { id: "settings", label: "Settings" },
    ],
  },
  {
    hostTab: "projtime",
    kind: "subtabbar",
    subTabs: [
      { id: "projects", label: "Projects", keywords: "tasks job" },
      { id: "times", label: "Hours", keywords: "timer timesheet" },
      { id: "week", label: "Week", keywords: "timesheet" },
      { id: "summary", label: "Summary", keywords: "budget cost" },
    ],
  },
  {
    hostTab: "communication",
    kind: "buttons",
    subTabs: [
      { id: "contacts", label: "Contacts" },
      { id: "messages", label: "Messages" },
      { id: "templates", label: "Templates" },
      { id: "calls", label: "Call Center" },
      { id: "complaints", label: "Complaints" },
      { id: "settings", label: "Settings" },
    ],
  },
  {
    hostTab: "integration",
    kind: "subtabbar",
    subTabs: [
      { id: "payment-setup", label: "Payment Setup", keywords: "mpesa" },
      { id: "connectors", label: "Connectors" },
      { id: "hardware", label: "Hardware", keywords: "dispenser atg" },
      { id: "webhooks", label: "Webhooks" },
      { id: "apikeys", label: "API Keys" },
      { id: "logs", label: "Logs" },
    ],
  },
  {
    hostTab: "automation",
    kind: "subtabbar",
    subTabs: [
      {
        id: "rules",
        label: "Rules",
        keywords: "alert notify when schedule daily summary",
      },
      { id: "reorders", label: "Ordering", keywords: "low stock reorder" },
      { id: "log", label: "What ran", keywords: "history log" },
    ],
  },
  {
    hostTab: "data",
    kind: "subtabbar",
    subTabs: [
      { id: "overview", label: "What is stored", keywords: "storage size" },
      {
        id: "backup",
        label: "Backup and restore",
        keywords: "recovery export import delete records",
      },
      { id: "records", label: "Records", keywords: "csv export browse data" },
      {
        id: "device",
        label: "This device",
        keywords: "sync cloud offline connection diagnostics mobile data",
      },
      { id: "password", label: "Password", keywords: "lock security" },
    ],
  },
];

/** Flat list of every internal view, tagged with its host. */
export const SUBTAB_ENTRIES: Array<SubTabDefinition & { hostTab: string }> =
  SUBTAB_REGISTRY.flatMap((host) =>
    host.subTabs.map((sub) => ({ ...sub, hostTab: host.hostTab })),
  );

/** Every host that publishes internal views, deduped in registry order. */
export const SUBTAB_HOSTS: string[] = [
  ...new Set(SUBTAB_REGISTRY.map((h) => h.hostTab)),
];

/** The workspace id that owns a host tab (for grouped search results). */
export function workspaceForHost(hostTab: string): string | undefined {
  return NAVIGATION_MODULE_TO_WORKSPACE[hostTab];
}

/** Look up a single sub-tab definition. */
export function findSubTab(
  hostTab: string,
  subId: string,
): SubTabDefinition | undefined {
  return SUBTAB_REGISTRY.find((h) => h.hostTab === hostTab)?.subTabs.find(
    (s) => s.id === subId,
  );
}
