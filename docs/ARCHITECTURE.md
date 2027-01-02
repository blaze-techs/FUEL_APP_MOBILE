# FuelPro Mobile — Site Navigation & Architecture Map (2026-09-02)

This document is the single source of truth for **what is wired where**, what
data each feature owns, what each consumes, and the **boundaries** that govern
every future feature. It is auto-augmented each time a new forecourt vector
ships; extend it rather than starting over.

---

## 1. Navigation map (Host → Sub-tags → Feature)

33 top-level host tabs (registered in `FuelContext.tabConfigurations`); the
case handlers are in `Home.tsx`. **Rule: no new top-level tabs without
review** — every new feature lands as an inner view/sub-panel of an existing
host tab.

| Host (id)         | Component                  | Inner views (SubTabBar / view-toggle)                                                                                                                                                                    | Cloud stores it reads/writes                                                                                                                                                                                                                 |
| ----------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboard`       | `Dashboard.tsx`            | single                                                                                                                                                                                                   | compact blob (`fuel_data`), `fuel_types_config`, `pos_transactions` (read-only)                                                                                                                                                              |
| `pos`             | `PointOfSale.tsx`          | single (main POS)                                                                                                                                                                                        | **writes** `pos_transactions`, `mpesa_transactions` (nested M-Pesa sale), `loyalty_customers`, compact blob                                                                                                                                  |
| `sales`           | `SalesTracking.tsx`        | single                                                                                                                                                                                                   | compact blob (`fuelPumpsByType`, `fuelTankValuesByType`, `fuelPricesByType`)                                                                                                                                                                 |
| `livetransaction` | `LiveTransaction.tsx`      | STK modal, sources                                                                                                                                                                                       | `mpesa_config`, `kopokopo_config`, `payhero_config`, `mpesa_transactions`, `payment_sources`                                                                                                                                                 |
| `offloading`      | `FuelOffloading.tsx`       | records / recon / tankers                                                                                                                                                                                | compact blob (`offloading_records`), `delivery_recons`, `tankers`                                                                                                                                                                            |
| `delivery`        | `DeliveryTracker.tsx`      | single                                                                                                                                                                                                   | compact blob (`deliveryData`, `clients`), `delivery_signatures`; prices from `fuel_types_config` and `customer_price_lists` (read)                                                                                                           |
| `inventory`       | `InventoryManagement.tsx`  | products / tankmonitor / telemetry / calibration / dipcalc / watertrace / abc / meterproving / movements / valuation / adjustments / transfers / counts / wastage / reorders / history / price-scheduler | `products`, `inventory_transactions`, `stock_transfers`, `tank_readings` (`tankReadings`), `theft_anomaly_threshold_pct`, `price_schedules`, `pump_control` (PCB), `auto_replenishment_target_days`, `dip_chart_points`, `meter_proving_log` |
| `fuelsalesreport` | `FuelSalesReport.tsx`      | report / analysis / vehicles / services / payrecon / mix                                                                                                                                                 | `pos_transactions` (read), `nozzle_analysis` etc. (computed), `fuel_mix` (computed from POS)                                                                                                                                                 |
| `invoice`         | `Invoice.tsx`              | invoice / sales-invoices / quotations / custom-receipt                                                                                                                                                   | compact blob (`invoices`, `clients`), `quotations`, `custom_receipts`, `documents_config`; `pos_transactions` and `sales_enhanced` (read)                                                                                                    |
| `credit`          | `CreditManagement.tsx`     | accounts / fleet / reminders / statements / portal / aging / pricelists / emissions                                                                                                                      | `credit_accounts`, `credit_transactions`, `fleet_cards`, `fleet_telemetry` (alarms), `farm_equipment`, `fleet_emissions`, `customer_price_lists`, `debt_reminders`                                                                           |
| `customers`       | `CustomerLoyalty.tsx`      | customers / segments / promos / punchcards / history / complaints / tiers                                                                                                                                | `loyalty_customers`, `promoRules`, `punch_cards`, `customer_complaints`, `loyalty_tier_config`                                                                                                                                               |
| `mpesa`           | `MPESAAnalyzer.tsx`        | pattern / AI                                                                                                                                                                                             | `mpesa_transactions` (write/sync via `addBatchTransactions`), `mpesa_config`                                                                                                                                                                 |
| `payroll`         | `PayrollSystem.tsx`        | employees, payslips, advances, commissions, settings                                                                                                                                                     | `payroll_employees`, `payroll_settings`, `staff_loans`, `payroll_payslip_records`, `payroll_payslip_config`                                                                                                                                  |
| `suppliers`       | `SupplierManagement.tsx`   | suppliers / orders / purchases / contracts / scorecard                                                                                                                                                   | `suppliers_data`, `purchase_orders`, `supplier_contracts`                                                                                                                                                                                    |
| `expenses`        | `ExpenseTracker.tsx`       | list / analytics                                                                                                                                                                                         | `expenses_data`, `expense_budget`; shift costs, deliveries and maintenance (read, through `lib/spending.ts`)                                                                                                                                 |
| `fueltypes`       | `FuelTypesManager.tsx`     | main / priceboard / fuel-quality / rate-history                                                                                                                                                          | `fuel_types_config` (+ derives compact-blob prices), `fuel_quality_records`, `price_history_data`                                                                                                                                            |
| `team`            | `TeamManager.tsx`          | today / team / teams / shifts / leave / performance / access / roles / activity                                                                                                                          | `shift_employees`, `shift_data`, `leave_requests_data`, `station_teams`, `custom_roles`, `role_tab_grants`, `station_access_codes` and `station_members` (tables)                                                                            |
| `generator`       | `GeneratorFuelTracker.tsx` | runtime, fuel, readings, cuts, setup                                                                                                                                                                     | `generator_fuel_tracker`, `power_outages`, `expenses_data` (refuels kept as expenses)                                                                                                                                                        |
| `maintenance`     | `MaintenanceTracker.tsx`   | maintenance + stacked panels                                                                                                                                                                             | `maintenance_records`, `utility_readings`, `power_outages`, `energy_mix_log`, `battery_health`, `hose_log`, `pm_checklists`                                                                                                                  |
| `reports`         | `ReportsCenter.tsx`        | overall / daybook / losscontrol / bankledger / cashflow / stationpnl / profit-loss / expenses / vat-return / daily-sales / kra-summary                                                                   | `daybook_entries` (`daybook`), `bank_ledger_accounts`, `bank_ledger_entries`, derived from POS + compact blob                                                                                                                                |
| `analytics`       | `AdvancedAnalytics.tsx`    | analytics / outlook                                                                                                                                                                                      | saved shifts and shop sales (read, through `lib/trends.ts`)                                                                                                                                                                                  |
| `audit`           | `AuditTrail.tsx`           | single                                                                                                                                                                                                   | `activity_log_<month>`, `immutable_audit_log` (table, read)                                                                                                                                                                                  |
| `communication`   | `Communication.tsx`        | contacts / messages / templates / calls / complaints / settings                                                                                                                                          | `comm_contacts`, `comm_messages`, `comm_templates`, `comm_integration_config`, `call_center_calls`, `call_center_followups`, `customer_complaints`                                                                                           |
| `documents`       | `DocumentCenter.tsx`       | documents / converter                                                                                                                                                                                    | `user_documents` (table), Storage `fuelpro-files/documents/`, `converter_jobs`                                                                                                                                                               |
| `data`            | `DataManager.tsx`          | overview / backup / records / device / password                                                                                                                                                          | every record (`lib/cloud-backup.ts`), `last_backup`, `data_lock`                                                                                                                                                                             |
| `integration`     | `IntegrationHub.tsx`       | payment-setup / connectors / hardware / webhooks / apikeys / logs                                                                                                                                        | `mpesa_config`, `kopokopo_config`, `payhero_config`, `comm_integration_config` (read), `integration_webhooks`, `integration_apikeys`, `integration_deliveries`, `forecourt_devices`                                                          |
| `regional`        | `Compliance.tsx`           | today / deadlines / documents / safety / rules                                                                                                                                                           | `compliance_documents`, `compliance_done`, `safety_inspections`                                                                                                                                                                              |
| `news`            | `News.tsx`                 | articles / channels / tv / radio                                                                                                                                                                         | `news_bookmarks`, `news_read`, `live_feed_favorites`, `live_feed_history`, `live_feed_analytics`, `live_feed_reminders`, `live_feed_subtitle_lang`                                                                                           |
| `terminal`        | `TerminalSessions.tsx`     | single (opens/closes sessions)                                                                                                                                                                           | DB `terminal_sessions` (table), `shift_handovers`, `gift_vouchers`, `discount_approvals`                                                                                                                                                     |
| `automation`      | `AutomationPanel.tsx`      | rules / reorders / log                                                                                                                                                                                   | `automation_rules`, `automation_runs`, `automation_prefs`, `auto_reorders`                                                                                                                                                                   |
| `settings`        | `GeneralSettings.tsx`      | company / finance / documents / alerts / security / appearance / tabs / about                                                                                                                            | compact blob (`companyData`, tabs), `stations` (table), `documents_config`, `alert_prefs`, user preferences                                                                                                                                  |
| `webstudio`       | `WebStudio.tsx`            | mini / blog / videos / offers / pictures / team / reviews / questions / jobs                                                                                                                             | `web_studio_content`, `mini_site_config`, `mini-site/<slug>/site.json` (file)                                                                                                                                                                |
| `agreements`      | `AgreementsPanel.tsx`      | single                                                                                                                                                                                                   | `agreements`                                                                                                                                                                                                                                 |
| `subscription`    | `SubscriptionPanel.tsx`    | single                                                                                                                                                                                                   | `app_subscription`, `app_subscription_payments` (only the server writes them)                                                                                                                                                                |

Within InventoryManagement the Tank Monitor stack is now: **TankMonitor +
TheftAnomalyDetector + AutoReplenishment + EvaporationDriftDetector +
ThresholdAlertRules + TamperAlarmLog + TankWaterTrace** — they all read the
same `tankReadings` cloud KV; only TankMonitor/TankTelemetry write it.

---

## 2. Cross-feature data-sharing matrix (who talks to whom)

**Owned data (single-writer principle):** each cloud KV key has exactly one
feature allowed to write it; every other feature MUST read through the same
`useCloudKV`/`cloudStorageService.get` path. This prevents the
"two-writeers-overwrite-each-other" races fixed in 2026-08-09/11/31.

| Data item                                                              | Owner (writer)                                                                         | Readers                                                                                                                                                                           |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fuel types + pump counts (`fuel_types_config`)                         | `FuelTypesManager` (`persist()`)                                                       | Dashboard, POS, SalesTracking, PriceBoard, FuelTracker, Invoice, SupplierManagement, FuelOffloading, AdvancedAnalytics, CustomerLoyalty, useStationFuelTypes                      |
| Fuel prices (compact blob pmsPrice/agoPrice)                           | `SetupWizard` + `DeliveryTracker` + `FuelContext.syncPriceToFuelTypes`                 | all of the above via `useStationFuelTypes.getPriceFor`                                                                                                                            |
| POS sales (`pos_transactions`)                                         | `PointOfSale.processPayment`                                                           | FuelMixReport, AbcInventoryAnalysis, AdvancedAnalytics, SalesTracking (read for prices?), Dashboard, CustomerPurchaseHistory, StationPnlSummary, CombinedStationsView             |
| Tank readings (`tank_readings` = `tankMonitor`)                        | `TankMonitor` + `TankTelemetry`                                                        | TheftAnomalyDetector, AutoReplenishment, EvaporationDriftDetector, ThresholdAlertRules, TamperAlarmLog, TankWaterTrace                                                            |
| M-Pesa transactions (`mpesa_transactions`)                             | `LiveTransaction` (add/save), `PointOfSale` (on M-Pesa sale), `MPESAAnalyzer` (import) | LiveTransaction, MPESAAnalyzer shared analytics                                                                                                                                   |
| Papers from customers (`customer_upload_<token>-<id>`)                 | `api/customer-upload` (customer's page)                                                | CustomerPapers, NotificationCenter, CreditCustomerPortal                                                                                                                          |
| How to pay (`payment_details`)                                         | `DebtReminder`                                                                         | reminder letters, customer pages                                                                                                                                                  |
| Credit accounts (`credit_accounts`)                                    | `CreditManagement`                                                                     | DebtReminder, CustomerStatement, CreditCustomerPortal, CreditAgingReport, CreditConfigPanel (`recordPayment`), StationPnlSummary (indirect)                                       |
| Credit transactions (`credit_transactions`)                            | `CreditManagement`                                                                     | CreditAgingReport (aging analysis), CustomerStatement                                                                                                                             |
| Payment sources (`payment_sources`)                                    | `LiveTransaction`                                                                      | MPESAAnalyzer                                                                                                                                                                     |
| Config (mpesa / kopokopo / payhero)                                    | `IntegrationHub` (IntegrationsSettings is its sub-view)                                | PointOfSale, LiveTransaction (banner/status), MPESAAnalyzer                                                                                                                       |
| Fuel prices per customer (`customer_price_lists`)                      | `CustomerPriceLists` (Credit tab)                                                      | **POS + Invoice should read this before shows price** (boundary violation tracked below)                                                                                          |
| Loyalty tiers (`loyalty_tier_config`)                                  | `LoyaltyTierConfig` (CustomerLoyalty)                                                  | CustomerLoyalty (compute tier), CustomerSegments (segment show), PunchCardLoyalty                                                                                                 |
| Complaints (`customer_complaints`)                                     | `CustomerComplaintsLog`                                                                | Communication (suggested automatic linking below)                                                                                                                                 |
| Handover notes (`shift_handovers`)                                     | `ShiftHandoverChecklist` (TerminalSessions)                                            | **Team → Shifts + Payroll should subscribe** (boundary violation tracked below)                                                                                                   |
| Access codes (`station_access_codes`)                                  | `TeamManager`                                                                          | `StationAccess.tsx` page, `stations/AccessAll.tsx` (on, off, delete)                                                                                                              |
| Permissions (`team_role_grants`, `custom_roles`, `__perm_overrides__`) | `TeamManager` (PermissionContext thinks of ui grid)                                    | `PermissionContext` (`canDo`), `TeamManager.RolesAndPermissionsView`                                                                                                              |
| Names that are one (`name_links`, `name_fixes`)                        | `NamesPage.tsx` (Settings, Names and spelling)                                         | `NameCare.tsx` hands them to `lib/names.ts`, which every comparison of names uses                                                                                                 |
| Changes asked for (`change_request_<id>`, `change_settings`)           | The server (`_lib/change-asks.ts`) for Station Access and partner pages                | `ChangeRequests.tsx`, `team/RequestsView.tsx`, the bell; written into the books by `lib/change-requests.ts`                                                                       |
| Employee + shifts (`shift_data`, `shift_employees`)                    | `team/PeopleView`, `team/RotaView` through `useStaff()`                                | Results, Payroll, Commissions, Projects, Shift plan                                                                                                                               |
| Maintenance (`maintenance_records`)                                    | `MaintenanceTracker`                                                                   | FuelOffloading (trailer status), UtilityTracker (utilities costs), ExpenseTracker (suggest to record expense cross-tab)                                                           |
| Purchases (`purchase_orders`)                                          | `SupplierManagement`                                                                   | SupplierScorecard (scored), DeliveryTracker (delivery assignment), FuelOffloading (delivery amount expectation), StaffAdvanceLoans/LoanRegister (advance deduction from payroll?) |
| Stations (`stations` table)                                            | `StationContext`                                                                       | every station-scoped feature + CombinedStationsView + FuelContext                                                                                                                 |
| App KV envelope (`app_kv`)                                             | all cloud features via `cloudStorageService`                                           | DataManager (Records), Founder `Cloud KV Inspector`                                                                                                                               |

---

### 2.1 Where shared figures come from (use these, never add up again)

| Figure                                             | Take it from                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Fuel sold by day, month, nozzle or kind            | `lib/fuel-sales.ts` (`soldShifts`, `fuelMix`, `nozzleSales`)                  |
| Monthly Fuel Sales Report                          | `components/MonthlySalesReport.tsx`, shown in both Sales and Reports          |
| Money in and out                                   | `cashFlow` in `lib/fuel-sales.ts`                                             |
| A credit account and its entries                   | `useCreditBook()`                                                             |
| Who owes what, in all                              | `useCustomerDebts()`                                                          |
| Every known customer, for a name field             | `useKnownCustomers()`                                                         |
| A customer's fuel statement                        | `lib/delivery-ledger.ts`                                                      |
| What is left of an invoice, and whether it is late | `lib/invoices.ts`                                                             |
| Members, points and rewards                        | `useLoyalty()`                                                                |
| A PDF to preview, download or share                | `lib/invoice-pdf.ts`, `lib/statement-pdf.ts` with `components/PdfPreview.tsx` |
| The generator's hours and burn                     | `lib/generator.ts`                                                            |
| The folder of a document                           | `lib/document-filing.ts`                                                      |
| Everybody who works here                           | `useStaff()`                                                                  |
| Costs, from wherever they were typed               | `allSpending` in `lib/spending.ts`                                            |
| Deductions from pay                                | `lib/kenya-payroll.ts`                                                        |
| Sales by day and weekday, and the next days        | `lib/trends.ts`                                                               |
| Who changed what                                   | `lib/activity-log.ts`                                                         |
| What the bell shows                                | `lib/open-alerts.ts`                                                          |

`lib/data-matrix.ts` lists which screens write and read each shared record, and
a test fails when one of them is cut off. Add a new tab there.

## 3. Event-driven architecture (existing buses + missing ones)

Two event buses exist today; two **must** exist to avoid the ad-hoc prop
drilling that's already spreading.

### 3.1 `fuel-interlink-bus.ts` (already exists)

Payload: `FuelPriceChangePayload { fuelType, canonical?, price?, amount? }`.
Emitters: `FuelTypesManager` (price edits), `PriceBoard` (price set,
per-entry `source: "user" | "auto"`), `FuelContext` universal
price-propagation effect.
Listeners: all `useStationFuelTypes` consumers (price cards, POS quick-sale,
Invoice etc.).

### 3.2 `mpesa-integration-service.ts` `navigateToTab(tabId, payload)` (already exists)

`changeTab` CustomEvent + deferred `tabPayload` receiver; receivers
register via `onTabPayload(tabId, cb)`. Used for Credit → LiveTransaction
(pre-filled STK), Invoice → Credit, Maintenance → Expense, Payroll →
Expense, Dashboard Quick Actions.

### 3.3 ✅ LANDED 2026-09-02 — `lib/feature-events.ts`

Tyled pub/sub channel (`emitFeatureEvent` / `onFeatureEvent`) with a single
discriminated union `FPFeatureEvent` covering: `discount.approved/rejected`,
`handover.added/acknowledged`, `voucher.issued/redeemed`,
`meter-proving.pass/fail`, `tank-water.alert`, `complaint.opened/resolved`,
`permit.issued/closed`, `power.outage`. Contract: emitters are ONLY the KV
owner of the KVs the event describes; listeners unsubscribe on return.
5 contract tests in `src/test/feature-events.test.ts` (unsub, cross-type
isolation, multilistener blast, throw-isolation).

### 3.4 Event names MUST be scoped + typed

Define in `lib/feature-events.ts`:

```
export type FPFeatureEvent =
  | { type: "discount.approved"; payload: { discountId: string; amount: number } }
  | { type: "handover.acknowledged"; payload: { handoverId: string; by: string } }
  | { type: "voucher.redeemed"; payload: { code: string; amount: number } }
  | { type: "meter-proving.fail"; payload: { nozzle: string; driftPct: number } }
  | { type: "tank-water.alert"; payload: { fuelType: string; waterMm: number } };
```

---

## 4. Boundary rules (what goes in which tab)

1. **One owner per cloud KV key** — the tab naming the key in its
   "Owned data" column above is the ONLY writer. Other writers are bugs.
2. **Sub-view of a host tab does not own a new KV key without the host
   naming it.** New keys are introduced in the host's `CLOUD_KEYS` mapping
   (the inventory tab's `forecourt-features.ts` is the precedent — see the
   2026-08-31 and 2026-09-02 batches).
3. **No new top-level tab without review** — features land as inner views
   inside an existing host tab (SubTabBar or view-toggle).
4. **Cross-tab sharing is via `useCloudKV` (per-key state) or
   `navigateToTab` (action prefill) or the interlink bus (price changes);
   NOT via direct import of another feature's internal logic.**
5. **Computed views stay read-only.** e.g. AbcInventoryAnalysis, FuelMix,
   Aging, Tier, Scorecard — they must read `pos_transactions`,
   `credit_accounts`, `loyalty_customers`, `purchase_orders`, never write.
6. **Shared form/presentational primitives go to `components/ui/` — never
   copied alongside** (no `ComplainForm.tsx` + `ComplaintsRow.tsx`
   duplicating SubTabBar's behavior).
7. **Confirmation & delete modals are reused** (ConfirmationModal,
   DeleteConfirmModal, Modal) — never inline the same shell.
8. **Cloud KV key names are `<feature>_<noun>`** (`tank_readings`,
   `power_outages`, `hsse_permits`) — never a feature name alone.
9. **Any feature that changes shared data MUST emit the proper event
   on the interlink bus or via `navigateToTab`** — silent cross-feature
   side-effects are forbidden (they re-introduce the 2026-08-12 owner-flip
   write races).

---

## 5. Boundary violations found in the 2026-09-02 audit (fix list)

1. ~~**POS doesn't consult `customer_price_lists` before charging**~~ ✅
   FIXED 2026-09-02 — `PointOfSale.addFuelToCart` now falls back to
   `contract-pricing.resolveContractPrice(customerName, label, standardPrice,
rules)`; the Credit tab → Price Lists contract price wins over the station
   standard price whenever a customer is attached to the sale.
2. ~~**Invoice doesn't consult `customer_price_lists`**~~ ✅ FIXED 2026-09-02 —
   the "use fuel price" button feeds `resolveContractPrice` through the same
   shared helper (`resolveContractPrice` in `lib/contract-pricing.ts`).
3. ~~**ShiftHandoverChecklist doesn't now feed Team → Shifts**~~ ✅ FIXED 2026-09-02 —
   Team tab → Activity & Health now has a "Shift Handovers" panel subscribing
   to the same cloud KV.
4. ~~**Communication doesn't surface open complaints**~~ ✅ FIXED 2026-09-02 —
   Communication has a new "Complaints" sub-tab (read-only for the comms
   team; resolution still lives in CustomerLoyalty). Deep-link "Message"
   jump into Communication.prefill.
5. **TankWaterTrace reads `tankReadings` directly even though the
   owner is TankMonitor** — legal (read-only); starts to emit
   `tank-water.alert` events on crossing 5 mm (open boundary: keep the
   reading-schema marker that the writer must respect).
6. **`LiveTransaction` writes `mpesa_transactions` and `PointOfSale` writes
   it too** — both use `addBatchTransactions` (de-dup by ref), so this is a
   managed multi-writer arrangement — document the rule in the key comment.
7. **Aging computes "days since last purchase" inconsistently because
   writers mix `date` and `createdAt`** — writers must always set both;
   CreditAgingReport normalizes on read today.
8. **Station P&L derives expenses directly from `expenses_data`** —
   read-only, tolerates unknown keys (the `expense_budget` cloud key is
   ignored deliberately); knows to re-audit if ExpenseTracker schema grows.

---

## 6. Checklist for every new feature (mandatory)

- [ ] Cloud KV key added to the canonical map in `forecourt-features.ts` +
      wired to one OWNER feature.
- [ ] Host tab chosen; inner view via SubTabBar or view-toggle.
- [ ] Read-only if computed; writer if stateful.
- [ ] Uses `useCloudKV` (3-ref guard or auto-heal) + `getCached`
      initialization (avoid blank flash).
- [ ] Emits an `emit` on the feature-event bus if the change is meaningful
      to other features (price, discount, handover, voucher, meter, water).
- [ ] `navigateToTab` payload type added to `mpesa-integration-service.ts`
      if the feature deep-links.
- [ ] No new top-level tab; no duplicated modal/confirmation form; no
      direct import of another feature's internal logic.
- [ ] No lint complaints (`Upload`/`Eye` dead imports were found twice in
      the Compliance sub-sections — clean them when you touch the file).
- [ ] ARCHITECTURE.md updated with the row in the host-list + matrix.
