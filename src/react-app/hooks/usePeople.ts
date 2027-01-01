/**
 * Everyone the station can call or write to, from every tab that keeps people:
 * contacts, customers, members, suppliers and staff. One person is one entry.
 */
import { useMemo } from "react";
import { useKnownCustomers } from "@/react-app/components/DocumentFields";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { useCustomerDebts } from "@/react-app/hooks/useCreditBook";
import { useLoyalty } from "@/react-app/lib/useLoyalty";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { dialable, sameNumber } from "@/react-app/lib/phone";

export interface Contact {
  id: string;
  name: string;
  phone: string;
  email: string;
  company: string;
  tags: string[];
  balance: number;
  lastContact: string;
  notes: string;
  starred: boolean;
  /** Does not want messages. */
  quiet?: boolean;
}
export type Group = "contact" | "customer" | "member" | "supplier" | "staff";
export const GROUPS: Record<Group, string> = {
  contact: "Contacts",
  customer: "Customers",
  member: "Members",
  supplier: "Suppliers",
  staff: "Staff",
};
export interface Person {
  /** The contact's id, or one made from the name. */
  id: string;
  name: string;
  phone: string;
  email: string;
  groups: Group[];
  /** What they owe, from the credit book. */
  owes: number;
  contact?: Contact;
}

const text = (v: unknown) => String(v ?? "").trim();
export function fullContact(c: any): Contact {
  return {
    ...c,
    id: text(c?.id) || `ct_${text(c?.name)}_${text(c?.phone)}`,
    name: text(c?.name),
    phone: text(c?.phone),
    email: text(c?.email),
    company: text(c?.company),
    tags: Array.isArray(c?.tags) ? c.tags.map(String) : [],
    balance: Number(c?.balance) || 0,
    lastContact: text(c?.lastContact),
    notes: text(c?.notes),
    starred: !!c?.starred,
  };
}

export function joinPeople(
  lists: Array<{
    group: Group;
    people: Array<{
      name?: unknown;
      phone?: unknown;
      email?: unknown;
      contact?: Contact;
    }>;
  }>,
  owes: (name: string) => number,
): Person[] {
  const out: Person[] = [];
  for (const { group, people } of lists)
    for (const p of people) {
      const name = text(p.name);
      const phone = text(p.phone);
      const email = text(p.email);
      if (!name && !phone) continue;
      // The same name, or the same number. Two names with one number are two
      // people: a family or an office can share a phone.
      const found = out.find((x) =>
        name && x.name
          ? sameCustomer(x.name, name)
          : !!phone && sameNumber(x.phone, phone),
      );
      if (found && !(p.contact && found.contact)) {
        found.phone ||= phone;
        found.email ||= email;
        if (!found.groups.includes(group)) found.groups.push(group);
        continue;
      }
      out.push({
        id: p.contact?.id ?? `p:${(name || phone).toLowerCase()}`,
        name: name || phone,
        phone,
        email,
        groups: [group],
        owes: owes(name),
        contact: p.contact,
      });
    }
  return out.sort(
    (a, b) =>
      Number(!!b.contact?.starred) - Number(!!a.contact?.starred) ||
      a.name.localeCompare(b.name),
  );
}

const asList = (v: unknown): any[] =>
  Array.isArray(v) ? v.filter(Boolean) : [];

export function usePeople() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { data, setData } = useCloudKV<Contact[]>(
    "comm_contacts",
    stationId,
    [],
  );
  const { data: staff } = useCloudKV<any[]>("payroll_employees", stationId, []);
  const { data: workers } = useCloudKV<any[]>("shift_employees", stationId, []);
  const { data: suppliers } = useCloudKV<any[]>(
    "suppliers_data",
    stationId,
    [],
  );
  const known = useKnownCustomers();
  const { customers: debts } = useCustomerDebts();
  const { customers: members } = useLoyalty(stationId);
  const contacts = useMemo(() => asList(data).map(fullContact), [data]);
  const people = useMemo(
    () =>
      joinPeople(
        [
          {
            group: "contact",
            people: contacts.map((c) => ({ ...c, contact: c })),
          },
          { group: "customer", people: known },
          { group: "member", people: asList(members) },
          { group: "supplier", people: asList(suppliers) },
          {
            group: "staff",
            people: [
              ...asList(staff).map((e) => ({
                name:
                  e.full_name ||
                  e.fullName ||
                  e.name ||
                  `${e.first_name || e.firstName || ""} ${e.last_name || e.lastName || ""}`,
                phone: e.phone,
                email: e.email,
              })),
              ...asList(workers),
            ],
          },
        ],
        (name) =>
          (name && debts.find((d) => sameCustomer(d.name, name))?.owed) || 0,
      ),
    [contacts, known, members, suppliers, staff, workers, debts],
  );
  return { people, contacts, setContacts: setData, stationId };
}

export const personWith = (people: Person[], phone: string) =>
  people.find((p) => p.phone && sameNumber(dialable(p.phone), dialable(phone)));
