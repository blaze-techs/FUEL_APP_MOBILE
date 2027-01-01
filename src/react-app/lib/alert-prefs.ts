/** Which alerts the bell shows at this station. */
export const ALERT_KEY = "alert_prefs";
export const ALERT_KINDS = [
  ["tank", "Fuel is low in a tank"],
  ["stock", "Shop stock is low"],
  ["credit", "Customers over their limit or late"],
  ["invoice", "Invoices past their date"],
  ["shift", "Shifts that were not closed"],
  ["compliance", "Permits and deadlines"],
  ["access", "Access that runs out"],
] as const;
export interface AlertPrefs {
  off?: string[];
}
export const wantsAlert = (p: AlertPrefs | null | undefined, kind: string) =>
  !p?.off?.includes(kind);
