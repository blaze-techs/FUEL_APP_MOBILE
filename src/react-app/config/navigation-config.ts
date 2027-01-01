/**
 * FuelPro canonical information architecture.
 *
 * This registry is the single source of truth for workspace/module grouping.
 * Existing module IDs are deliberately preserved so navigation reorganization
 * never requires destructive route or data migrations.
 *
 * Hierarchy:
 *   Workspace -> Module -> module-owned SubTabBar -> contextual actions
 *
 * Rule: a new feature should normally be placed inside an existing module
 * before a new workspace/module is introduced.
 *
 * Ordering principle (modules and sub-tabs alike): what an attendant or
 * manager does every shift comes first, then periodic work, then reporting,
 * then configuration. The first module is where a workspace lands when its
 * tab is clicked, so it should be the busiest screen, e.g. Fuel Offloading
 * (daily) ahead of Stock Management (weekly), Invoice (every sale) ahead of the
 * monthly Fuel Sales Report.
 */
export interface NavigationWorkspace {
  id: string;
  label: string;
  description: string;
  modules: string[];
}

export const NAVIGATION_WORKSPACES: NavigationWorkspace[] = [
  {
    id: "home",
    label: "Home",
    description: "Start here: monitor the station, reports and performance.",
    modules: ["dashboard", "reports", "analytics"],
  },
  {
    id: "forecourt",
    label: "Forecourt",
    description:
      "Run pumps, sales, M-PESA payments, terminal sessions and prices.",
    modules: [
      "pos",
      "sales",
      "livetransaction",
      "mpesa",
      "terminal",
      "fueltypes",
    ],
  },
  {
    id: "stock-supply",
    label: "Stock & Supply",
    description:
      "Receive fuel and manage tanks, shop stock, suppliers and equipment.",
    modules: [
      "offloading",
      "inventory",
      "suppliers",
      "generator",
      "maintenance",
    ],
  },
  {
    id: "sales-payments",
    label: "Sales & Payments",
    description:
      "Invoice customers, collect payments and manage customer credit.",
    modules: ["invoice", "credit", "delivery", "customers"],
  },
  {
    id: "people",
    label: "People",
    description: "Manage staff, shifts, payroll, projects and communication.",
    modules: ["team", "payroll", "projtime", "communication"],
  },
  {
    id: "finance",
    label: "Finance & Control",
    description:
      "Control expenses, compliance, audit and financial governance.",
    modules: ["expenses", "regional", "audit"],
  },
  {
    id: "business",
    label: "Documents & Business",
    description: "Manage documents, agreements and your station website.",
    modules: ["documents", "agreements", "webstudio"],
  },
  {
    id: "administration",
    label: "Administration",
    description:
      "Configure the station, backups, connections, automation and subscription.",
    modules: ["settings", "data", "integration", "automation", "subscription"],
  },
  {
    id: "utilities",
    label: "News & Leisure",
    description: "News, media and games. Not needed to run the station.",
    modules: ["news", "videogames"],
  },
];

export const NAVIGATION_MODULE_TO_WORKSPACE = Object.fromEntries(
  NAVIGATION_WORKSPACES.flatMap((workspace) =>
    workspace.modules.map((moduleId) => [moduleId, workspace.id]),
  ),
) as Record<string, string>;

export const NAVIGATION_LEGACY_ALIASES: Record<string, string> = {
  shifts: "team",
  quality: "regional",
  priceboard: "fueltypes",
  pumpmapping: "fueltypes",
  "price-finder": "fueltypes",
  "sales-invoices": "invoice",
  "integrations-settings": "integration",
  products: "inventory",
};

export const NAVIGATION_WORKSPACE_ORDER = NAVIGATION_WORKSPACES.map(
  (workspace) => workspace.id,
);
