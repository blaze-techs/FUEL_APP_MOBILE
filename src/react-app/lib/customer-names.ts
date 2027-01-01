/**
 * Customers are typed by hand on statements, invoices and sales, so one
 * customer is often written in two ways. This finds the names that belong to
 * no credit account, and the accounts they may belong to.
 */
import { namesOf, sameCustomer } from "./customer-records";
import { lettersApart } from "./names";

const COMMON =
  /\b(ltd|limited|co|company|enterprises?|ent|investments?|services?|group|and|the|of|mr|mrs|ms|dr)\b/g;
const words = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(COMMON, " ")
    .split(/\s+/)
    .filter(Boolean);

/** 0 to 1. Above 0.6 a person should be asked whether it is the same one. */
export function nameLikeness(a: string, b: string): number {
  if (sameCustomer(a, b)) return 1;
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  const close = (p: string, q: string) =>
    p === q ||
    (Math.min(p.length, q.length) > 3 &&
      lettersApart(p, q) <= (Math.max(p.length, q.length) > 6 ? 2 : 1));
  const shared = x.filter((p) => y.some((q) => close(p, q))).length;
  const joined = lettersApart(x.join(""), y.join(""), 99);
  const length = Math.max(x.join("").length, y.join("").length);
  return Math.max(
    // "Lokiru" and "Lokiru Transport": everything of the shorter name.
    (shared / Math.min(x.length, y.length)) *
      (shared === x.length || shared === y.length ? 0.8 : 0.6),
    1 - joined / length,
  );
}

interface Named {
  id: string;
  customerName?: string;
  name?: string;
  otherNames?: string[];
}
export const accountNamed = <A extends Named>(accounts: A[], name: string) =>
  accounts.find((a) => namesOf(a).some((x) => sameCustomer(x, name)));

/** Accounts that may be this customer, the likeliest first. */
export const likelyAccounts = <A extends Named>(accounts: A[], name: string) =>
  accounts
    .map((account) => ({
      account,
      like: Math.max(0, ...namesOf(account).map((x) => nameLikeness(x, name))),
    }))
    .filter((x) => x.like >= 0.6)
    .sort((a, b) => b.like - a.like)
    .slice(0, 3);
