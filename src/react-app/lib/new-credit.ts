/**
 * Customers who owe money somewhere in the app, without an account, a phone
 * number or a reminder in Credit Management.
 */
import type { CustomerDebt } from "@/react-app/hooks/useCreditBook";
import { sameCustomer } from "@/react-app/lib/customer-records";
import type { ScheduledReminder } from "@/react-app/lib/scheduled-reminder-service";

export const ASKED_KEY = "credit_customer_asks";
export interface Asked {
  /** Names that were there when this began, or were answered. */
  known: string[];
}

export function withoutDetails(
  customers: CustomerDebt[],
  plans: ScheduledReminder[],
): CustomerDebt[] {
  return customers.filter(
    (c) =>
      c.name &&
      (c.owed > 0.005 || c.invoices > 0.005) &&
      (!c.accountId ||
        !(c.phone || c.email) ||
        !plans.some((p) => sameCustomer(p.customerName, c.name))),
  );
}

/** Those the app has not asked about yet. */
export const newOnes = (missing: CustomerDebt[], asked: Asked) =>
  missing.filter((c) => !asked.known.some((k) => sameCustomer(k, c.name)));

/** Where the debt was written down, for the question. */
export const placesOf = (c: CustomerDebt): string =>
  [
    c.statement > 0.005 ? "the fuel statement" : "",
    c.invoices > 0.005 ? "an invoice" : "",
    c.credit > 0.005 ? "the credit account" : "",
  ]
    .filter(Boolean)
    .join(" and ");
