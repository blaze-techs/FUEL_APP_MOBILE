/**
 * data-matrix.ts — the registry of cross-tab data-sharing contracts.
 *
 * Each entry declares, for a group of related tabs/sub-tabs, which cloud
 * key (or table) is the source of truth for a shared data domain and which
 * components read/write it. The automated test in
 * src/test/data-matrix.test.ts verifies the writer components actually
 * reference the key, so a regression that disconnects a sub-tab from the
 * matrix fails CI.
 *
 * When you add a new tab or sub-tab that shares an existing data domain,
 * add it to the relevant group's consumers so the contract stays enforced.
 */

export interface DataMatrixGroup {
  /** Human name of the tab group (e.g. "Fuel Type Manager"). */
  group: string;
  /** Shared data domain. */
  domain: string;
  /** Cloud key(s) or table(s) that hold the shared data. */
  keys: string[];
  /** Components that write to the shared key(s) — must reference them. */
  writers: string[];
  /** Components that read the shared key(s) — informational. */
  readers: string[];
  /** Notes on the sharing flow. */
  notes?: string;
  /** For components that reach the shared key through a helper module
   *  (e.g. mpesa-integration-service) instead of naming the key directly:
   *  a module path fragment whose source the test should ALSO scan. */
  viaModule?: string;
}

export const DATA_MATRIX: DataMatrixGroup[] = [
  {
    group: "Top bar",
    domain: "Notifications each person has read or hidden",
    keys: ["alert_marks"],
    writers: ["NotificationCenter.tsx"],
    readers: ["NotificationCenter.tsx"],
    viaModule: "alert-prefs",
  },
  {
    group: "Fuel Type Manager",
    domain: "Fuel types & prices",
    keys: ["fuel_types_config"],
    writers: ["FuelTypesManager.tsx"],
    readers: [
      "PriceBoard.tsx",
      "PriceScheduler.tsx",
      "FuelQualityTesting.tsx",
      "Dashboard.tsx",
      "PointOfSale.tsx",
      "SalesTracking.tsx",
    ],
    notes:
      "Single source of truth. All consumers read via useStationFuelTypes; " +
      "edits propagate via cloud + the fuel-interlink bus.",
  },
  {
    group: "Fuel Type Manager",
    domain: "Price board entries",
    keys: ["priceboard_data"],
    writers: ["PriceBoard.tsx"],
    readers: ["Dashboard.tsx"],
    notes: "PriceBoard is the editor; Dashboard shows the board prices.",
  },
  {
    group: "Fuel Type Manager",
    domain: "Price schedules",
    keys: ["price_schedules"],
    writers: ["PriceScheduler.tsx"],
    readers: ["PriceScheduler.tsx", "NotificationCenter.tsx"],
    notes:
      "PriceScheduler plans them through lib/price-schedule.ts; " +
      "PriceAutomation (Home) uses the due ones on every screen.",
  },
  {
    group: "Fuel Type Manager",
    domain: "Price-change audit trail",
    keys: ["price_history_data"],
    writers: ["PriceBoard.tsx"],
    readers: ["FuelRateHistory.tsx", "FuelContext.tsx", "FuelTypesManager.tsx"],
    viaModule: "price-history.ts",
    notes:
      "Central recordPriceChange() (lib/price-history.ts) — every price " +
      "source (Fuel Types, Price Board, Scheduler, Dashboard) " +
      "lands in Rate History. FuelContext/FuelTypesManager write through " +
      "the recorder module.",
  },
  {
    group: "Fuel Type Manager",
    domain: "Fuel quality tests",
    keys: ["fuel_quality_tests"],
    writers: ["FuelQualityTesting.tsx"],
    readers: ["FuelTypesManager.tsx"],
    notes:
      "FuelTypesManager shows a Quality ✓/✗ badge per fuel from the latest test.",
  },
  {
    group: "Stock Management",
    domain: "Products",
    keys: ["products", "inventory_transactions", "stock_transfers"],
    writers: ["InventoryManagement.tsx"],
    // StockValuationReport + HistoryTable receive `products`/transactions
    // from InventoryManagement via props (host-passes-data); AutomationPanel
    // reads the auto_reorders derived store. ItemMovementLedger reads the
    // real inventory_transactions directly.
    readers: ["ItemMovementLedger.tsx"],
    notes:
      "Real stock movements (adjustments, transfers, wastage, restocks, POS " +
      "checkout) live in inventory_transactions; the Item Movement Ledger " +
      "merges them automatically.",
  },
  {
    group: "Stock Management",
    domain: "Tank readings (wet stock)",
    keys: ["tank_monitor_readings"],
    writers: ["TankMonitor.tsx", "TankTelemetry.tsx"],
    readers: [
      "TheftAnomalyDetector.tsx",
      "AutoReplenishment.tsx",
      "EvaporationDriftDetector.tsx",
      "ThresholdAlertRules.tsx",
      "TankWaterTrace.tsx",
      "LossControl.tsx",
    ],
    viaModule: "forecourt-features.ts",
    notes:
      "One shared tank_monitor_readings key (via CLOUD_KEYS.tankReadings) " +
      "drives the entire Tank Monitor intelligence stack (anomaly, " +
      "replenishment, drift, alerts, water).",
  },
  {
    group: "Payments",
    domain: "Unified M-PESA transactions",
    keys: ["mpesa_transactions"],
    writers: ["PointOfSale.tsx", "MPESAAnalyzer.tsx", "LiveTransaction.tsx"],
    readers: [
      "LiveTransaction.tsx",
      "MPESAAnalyzer.tsx",
      "CreditManagement.tsx",
    ],
    viaModule: "mpesa-integration-service.ts",
    notes:
      "STK push, statement import and POS M-Pesa sales share one store (via " +
      "the mpesa-integration-service addTransaction/getTransactions helpers) " +
      "so Live Transaction, M-PESA Analyzer and Credit see the same inflows.",
  },
  {
    group: "Credit",
    domain: "Credit accounts & transactions",
    keys: ["credit_accounts", "credit_transactions"],
    writers: ["CreditAccounts.tsx", "PointOfSale.tsx", "FleetCards.tsx"],
    readers: [
      "CreditManagement.tsx",
      "CreditAgingReport.tsx",
      "CustomerStatement.tsx",
      "CustomerPurchaseHistory.tsx",
      "DebtReminder.tsx",
      "Dashboard.tsx",
    ],
    viaModule: "hooks/useCreditBook.ts",
    notes:
      "Read and change them through useCreditBook: a balance and its entries " +
      "then always agree. What a customer owes in all comes from " +
      "useCustomerDebts.",
  },
  {
    group: "Credit Management",
    domain: "How to pay, in every reminder letter",
    keys: ["payment_details"],
    writers: ["DebtReminder.tsx"],
    readers: ["DebtReminder.tsx"],
    viaModule: "lib/reminder-letter.ts",
    notes:
      "Stays until it is changed. Customers' pages use it when Settings has " +
      "no M-PESA number or bank account.",
  },
  {
    group: "Credit Management",
    domain: "New credit customers that were asked about",
    keys: ["credit_customer_asks"],
    writers: ["NewCreditCustomer.tsx"],
    readers: ["NewCreditCustomer.tsx"],
    viaModule: "lib/new-credit.ts",
    notes:
      "Names already answered. A name that owes money anywhere and is not in " +
      "it is asked about once: details, account and planned reminder.",
  },
  {
    group: "Team",
    domain: "Changes asked for from other pages",
    keys: ["change_settings"],
    writers: ["team/RequestsView.tsx"],
    readers: ["team/RequestsView.tsx"],
    viaModule: "change-requests.ts",
    notes:
      "One row change_request_<id> for each, written by the server " +
      "(_lib/change-asks.ts). Nothing is changed before an approval.",
  },
  {
    group: "Settings",
    domain: "Names that are one",
    keys: ["name_links"],
    writers: ["NamesPage.tsx"],
    readers: ["NamesPage.tsx", "NameCare.tsx", "NotificationCenter.tsx"],
    viaModule: "names.ts",
    notes:
      "lib/names.ts compares every customer, supplier, worker, driver, " +
      "vehicle and category in the app. name_fixes keeps what each " +
      "correction changed, so that it can be taken back.",
  },
  {
    group: "Customer Portal",
    domain: "Account pages of credit customers",
    keys: ["customer_portal_config"],
    writers: ["CreditCustomerPortal.tsx"],
    readers: ["CreditCustomerPortal.tsx", "CustomerAccountLinkPanel.tsx"],
    viaModule: "hooks/useCustomerPortal.ts",
    notes:
      "Each page is a row customer_portal_<token>. usePortalInStep (Home) " +
      "writes them again after the books change. What a customer sends is a " +
      "row customer_upload_<token>-<id>, written by api/customer-upload.",
  },
  {
    group: "Team Manager",
    domain: "Team & shift employees",
    keys: ["shift_employees", "shift_data"],
    writers: ["team/PeopleView.tsx", "team/RotaView.tsx"],
    readers: ["team/PeopleView.tsx", "team/ResultsView.tsx"],
    viaModule: "hooks/useStaff.ts",
    notes:
      "Read and change them through useStaff, which joins them with Payroll " +
      "so that a person is not written down twice.",
  },
  {
    group: "Payroll",
    domain: "Payroll employees & settings",
    keys: [
      "payroll_employees",
      "payroll_settings",
      "payroll_column_names",
      "payroll_closed",
      "payroll_advances",
    ],
    writers: ["PayrollSystem.tsx"],
    readers: ["PayrollSystem.tsx", "Commissions.tsx"],
    notes: "Payroll is the employee/payroll source of truth.",
  },
  {
    group: "Web Studio",
    domain: "The station's public page",
    keys: ["web_studio_content", "mini_site_config"],
    writers: ["WebStudio.tsx"],
    readers: ["StationPageCard.tsx"],
    viaModule: "hooks/useStationPage.ts",
    notes: "useStationPage puts the page online and says what is waiting.",
  },
  {
    group: "News",
    domain: "Live-feed preferences",
    keys: [
      "live_feed_favorites",
      "live_feed_history",
      "live_feed_reminders",
      "live_feed_analytics",
      "live_feed_subtitle_lang",
      "news_bookmarks",
      "news_read",
    ],
    writers: ["LiveFeedEmbed.tsx", "News.tsx"],
    readers: ["LiveFeedEmbed.tsx", "News.tsx"],
    notes:
      "Favorites/history/reminders/subtitle language are shared between the " +
      "Live Channels, Live TV and Live Radio sub-tabs.",
  },
  {
    group: "Sales",
    domain: "Invoices, quotations and receipts",
    keys: ["documents_config", "quotations", "custom_receipts"],
    writers: ["InvoiceEditor.tsx", "Quotations.tsx", "CustomReceipt.tsx"],
    readers: ["SalesInvoices.tsx", "GeneralSettingsDocumentsTab.tsx"],
    notes:
      "Invoices are in state.invoices. lib/invoices says what is paid, left " +
      "and overdue; lib/invoice-pdf makes the one PDF that is previewed, " +
      "downloaded and shared.",
  },
  {
    group: "Loyalty",
    domain: "Members, points and rewards",
    keys: [
      "loyalty_customers",
      "loyalty_transactions",
      "loyalty_rewards",
      "loyalty_config",
    ],
    writers: ["LoyaltyMembers.tsx", "LoyaltyTierConfig.tsx", "PointOfSale.tsx"],
    readers: [
      "CustomerSegments.tsx",
      "CustomerPurchaseHistory.tsx",
      "PunchCardLoyalty.tsx",
      "Promotions.tsx",
    ],
    viaModule: "lib/useLoyalty.ts",
    notes: "One programme: the till earns and the members' screen redeems.",
  },
  {
    group: "Loyalty",
    domain: "Complaints",
    keys: ["customer_complaints"],
    writers: ["CustomerComplaintsLog.tsx"],
    readers: ["Communication.tsx", "ExternalMiniSiteManager.tsx"],
  },
  {
    group: "Generator",
    domain: "Generator fuel and power cuts",
    keys: ["generator_fuel_tracker", "power_outages", "expenses_data"],
    writers: ["GeneratorFuelTracker.tsx", "PowerInterruptionLog.tsx"],
    readers: ["ExpenseTracker.tsx"],
    notes:
      "A refuel can be kept as an expense. Logged power cuts give the hours " +
      "the generator ran.",
  },
];
