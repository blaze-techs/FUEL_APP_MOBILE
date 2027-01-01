/** The rights of a role in plain words, and roles to start from. */
import type {
  BaseUserRole,
  PermissionConfig,
} from "@/react-app/context/PermissionContext";

export const ROLE_NOTES: Record<string, string> = {
  manager: "Runs the station day to day.",
  staff: "Daily work at the pumps and in the shop.",
  auditor: "Reads the reports and changes nothing.",
};

export const PERMISSION_GROUPS: {
  group: string;
  perms: { key: keyof PermissionConfig; label: string }[];
}[] = [
  {
    group: "Sales & POS",
    perms: [
      { key: "canViewSales", label: "View Sales" },
      { key: "canCreateSales", label: "Create Sales" },
      { key: "canEditSales", label: "Edit Sales" },
      { key: "canViewPOS", label: "View POS" },
      { key: "canUsePOS", label: "Use POS" },
      { key: "canViewLiveTransactions", label: "Live Transactions" },
    ],
  },
  {
    group: "Inventory & Fuel",
    perms: [
      { key: "canViewInventory", label: "View Inventory" },
      { key: "canManageInventory", label: "Manage Inventory" },
      { key: "canViewFuelPrices", label: "View Fuel Prices" },
      { key: "canEditFuelPrices", label: "Edit Fuel Prices" },
      { key: "canChangePumpCount", label: "Change Pump Count" },
      { key: "canManageFuelTypes", label: "Manage Fuel Types" },
    ],
  },
  {
    group: "Money & Payments",
    perms: [
      { key: "canViewMpesa", label: "View M-PESA" },
      { key: "canProcessMpesa", label: "Process M-PESA" },
      { key: "canViewCredit", label: "View Credit" },
      { key: "canManageCredit", label: "Manage Credit" },
      { key: "canViewDebt", label: "View Debts" },
      { key: "canManageDebt", label: "Manage Debts" },
      { key: "canViewLoyalty", label: "View Loyalty" },
      { key: "canManageLoyalty", label: "Manage Loyalty" },
    ],
  },
  {
    group: "People & HR",
    perms: [
      { key: "canViewEmployees", label: "View Team" },
      { key: "canManageEmployees", label: "Manage Team" },
      { key: "canViewPayroll", label: "View Payroll" },
      { key: "canRunPayroll", label: "Run Payroll" },
      { key: "canViewShifts", label: "View Shifts" },
      { key: "canManageShifts", label: "Manage Shifts" },
      { key: "canAssignPumps", label: "Assign Pumps" },
      { key: "canAssignShifts", label: "Assign Shifts" },
    ],
  },
  {
    group: "Reports & Audit",
    perms: [
      { key: "canViewReports", label: "View Reports" },
      { key: "canExportReports", label: "Export Reports" },
      { key: "canViewAnalytics", label: "View Analytics" },
      { key: "canViewAudit", label: "View Audit Trail" },
      { key: "canManageAudit", label: "Manage Audit Trail" },
    ],
  },
  {
    group: "System & Documents",
    perms: [
      { key: "canViewDocuments", label: "View Documents" },
      { key: "canManageDocuments", label: "Upload/Manage Docs" },
      { key: "canViewSettings", label: "View Settings" },
      { key: "canManageSettings", label: "Manage Settings" },
      { key: "canViewIntegrations", label: "View Integrations" },
      { key: "canManageIntegrations", label: "Manage Integrations" },
      { key: "canViewCloud", label: "View Cloud Data" },
      { key: "canManageCloud", label: "Manage Cloud Data" },
      { key: "canViewRegional", label: "Regional/Compliance" },
      { key: "canViewCommunication", label: "Communication" },
      { key: "canViewNews", label: "News" },
      { key: "canViewAI", label: "View AI" },
      { key: "canUseAI", label: "Use AI" },
    ],
  },
  {
    group: "Delegation & Invite Power",
    perms: [
      { key: "canInviteManager", label: "Invite Managers" },
      { key: "canInviteStaff", label: "Invite Staff" },
      { key: "canInviteAuditor", label: "Invite Auditors" },
      { key: "canCreateSubUsers", label: "Create Sub-Users (delegation)" },
      { key: "canGrantPermissions", label: "Grant Permissions (delegation)" },
      { key: "canRevokeAccess", label: "Revoke Access" },
      { key: "canSetTimeLimits", label: "Set Time Limits" },
      { key: "canManageTabs", label: "Manage Tab Access" },
    ],
  },
];

export const ROLE_STARTERS: {
  slug: string;
  label: string;
  base: BaseUserRole;
  description: string;
  perms: Partial<PermissionConfig>;
}[] = [
  {
    slug: "cashier",
    label: "Cashier",
    base: "staff",
    description: "Front-desk POS sales + basic inventory view.",
    perms: {
      canUsePOS: true,
      canViewPOS: true,
      canCreateSales: true,
      canViewSales: true,
      canViewInventory: true,
      canViewFuelPrices: true,
      canViewLiveTransactions: true,
      canProcessMpesa: true,
    },
  },
  {
    slug: "accountant",
    label: "Accountant",
    base: "manager",
    description: "Financial reporting, invoices, credit, expenses.",
    perms: {
      canViewSales: true,
      canViewReports: true,
      canExportReports: true,
      canViewAnalytics: true,
      canViewCredit: true,
      canManageCredit: true,
      canViewDebt: true,
      canManageDebt: true,
      canViewAudit: true,
      canViewInvoices: true,
    },
  },
  {
    slug: "pump-attendant",
    label: "Pump Attendant",
    base: "staff",
    description: "Pump operations + sales tracking only.",
    perms: {
      canUsePOS: true,
      canViewPOS: true,
      canCreateSales: true,
      canViewFuelPrices: true,
      canViewShifts: true,
    },
  },
  {
    slug: "supervisor",
    label: "Shift Supervisor",
    base: "manager",
    description: "Manage shifts, assign pumps, view all operational data.",
    perms: {
      canViewSales: true,
      canCreateSales: true,
      canEditSales: true,
      canViewPOS: true,
      canUsePOS: true,
      canManageShifts: true,
      canAssignShifts: true,
      canAssignPumps: true,
      canViewEmployees: true,
      canManageEmployees: true,
      canViewInventory: true,
      canManageInventory: true,
    },
  },
  {
    slug: "auditor-readonly",
    label: "Read-Only Auditor",
    base: "auditor",
    description: "Full read-only access to all reports + audit trail.",
    perms: {
      canViewSales: true,
      canViewReports: true,
      canExportReports: true,
      canViewAnalytics: true,
      canViewAudit: true,
      canViewInventory: true,
      canViewCredit: true,
      canViewDebt: true,
      canViewPayroll: true,
      canViewFuelPrices: true,
    },
  },
];
