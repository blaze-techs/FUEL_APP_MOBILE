/**
 * The station's side of requests from Station Access and the partner pages.
 * The records of the main app are always the ones that count: a request is
 * shown beside them, and is written into them only when somebody here approves
 * it before its time is up.
 */
import { accountNamed } from "@/react-app/lib/customer-names";
import { addEntry } from "@/react-app/lib/customer-ledger";
import { changeFuelList, withPrice } from "@/react-app/lib/station-fuel-list";
import {
  classifyReading,
  CLOUD_KEYS,
} from "@/react-app/lib/forecourt-features";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { CATEGORIES } from "@/react-app/lib/spending";
import { fullShift, type Shift } from "@/react-app/lib/team";
import { localDateISO } from "@/react-app/lib/dates";
import { parseBackupKey } from "@/react-app/lib/stored-key";
import { recordPriceChange } from "@/react-app/lib/price-history";
import { sameName } from "@/react-app/lib/names";
import { statusOf, type ChangeRequest } from "@/react-app/lib/change-kinds";

const ROW = "change_request_";
export const SETTINGS_KEY = "change_settings";
export const CHANGED = "fuelpro:change-requests";
const KEEP_DAYS = 60;

export async function changeRequests(
  stationId: string,
): Promise<ChangeRequest[]> {
  const all = await cloudStorageService.getAll<ChangeRequest>(ROW);
  return Object.entries(all)
    .filter(([key, r]) => {
      const at = parseBackupKey(key).stationId;
      return r?.id && r.kind && (!at || at === stationId);
    })
    .map(([, r]) => r)
    .sort((a, b) => b.at.localeCompare(a.at));
}

async function save(r: ChangeRequest, stationId: string) {
  await cloudStorageService.set(ROW + r.id, r, stationId, {
    throwOnFailure: true,
  });
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: r }));
}

/** Changes one saved list, starting from what is saved now. */
async function change<T>(
  key: string,
  stationId: string,
  make: (now: T[]) => T[],
) {
  const now = await cloudStorageService.getStationAuthoritative<T[]>(
    key,
    stationId,
  );
  const list = Array.isArray(now) ? now : [];
  const next = make(list);
  if (next !== list) await cloudStorageService.setAndShow(key, next, stationId);
}

const id = (start: string, r: ChangeRequest) => `${start}_${r.id}`;
const by = (r: ChangeRequest, who: string) => `${r.name}, approved by ${who}`;

/** Writes an approved request into the records it is about. */
async function write(r: ChangeRequest, stationId: string, who: string) {
  const d = r.data as Record<string, any>;
  const today = localDateISO(new Date(r.at));
  switch (r.kind) {
    case "expense":
      return change<any>("expenses_data", stationId, (l) =>
        l.some((e) => e.id === id("exp", r))
          ? l
          : [
              {
                id: id("exp", r),
                date: d.date,
                category:
                  CATEGORIES.find((c) => c.label === d.category)?.id || "other",
                description: d.description,
                amount: d.amount,
                paymentMethod: String(d.method).toLowerCase(),
                reference: "",
                approvedBy: by(r, who),
                status: "approved",
                stationId,
                createdAt: r.at,
              },
              ...l,
            ],
      );
    case "payment":
    case "fuel": {
      const entry = {
        type: r.kind === "fuel" ? ("purchase" as const) : ("payment" as const),
        amount: Number(d.amount),
        date: r.at,
        recordedBy: by(r, who),
        sourceId: r.id,
        description:
          r.kind === "fuel"
            ? [`${d.fuel}, ${d.litres} L`, d.vehicle].filter(Boolean).join(", ")
            : ["Payment", d.method, d.code].filter(Boolean).join(", "),
        ...(r.kind === "fuel"
          ? { litres: Number(d.litres), fuel: d.fuel }
          : { method: String(d.method).toLowerCase() }),
      };
      const accounts = await cloudStorageService.getStationAuthoritative<any[]>(
        "credit_accounts",
        stationId,
      );
      const account = accountNamed(accounts || [], String(d.customer));
      if (!account)
        throw new Error(`There is no credit account for ${d.customer}.`);
      let added = false;
      await change<any>("credit_transactions", stationId, (l) => {
        const next = addEntry([], l, account.id, entry);
        added = next.added;
        return added ? next.txns : l;
      });
      if (added)
        await change<any>(
          "credit_accounts",
          stationId,
          (l) => addEntry(l, [], account.id, entry).accounts,
        );
      return;
    }
    case "tank": {
      const litres = Number(d.litres);
      const water = Number(d.water) || 0;
      return change<any>(CLOUD_KEYS.tankReadings, stationId, (l) =>
        l.some((x) => x.id === id("tank", r))
          ? l
          : [
              {
                id: id("tank", r),
                fuelType: d.fuel,
                label: d.fuel,
                date: r.at,
                measuredLevel: litres,
                expectedLevel: litres,
                ...(water && { waterMm: water }),
                ...classifyReading(litres, litres, water),
                source: by(r, who),
              },
              ...l,
            ],
      );
    }
    case "price": {
      let before: number | undefined;
      const list = await changeFuelList(stationId, (l) => {
        before = l.find((f) => sameFuel(f, d.fuel))?.price;
        return withPrice(l, d.fuel, Number(d.price), "user");
      });
      const now = list.find((f) => sameFuel(f, d.fuel));
      if (!now) throw new Error(`${d.fuel} is not in your fuels.`);
      if (now.price !== before)
        void recordPriceChange({
          fuelType: now.name,
          oldPrice: before,
          newPrice: now.price,
          changedBy: by(r, who),
          stationId,
        });
      return;
    }
    case "repair":
      return change<any>("maintenance_records", stationId, (l) =>
        l.some((x) => x.id === id("fix", r))
          ? l
          : [
              {
                id: id("fix", r),
                equipmentName: d.what,
                equipmentType: /pump|nozzle/i.test(d.what)
                  ? "pump"
                  : /tank/i.test(d.what)
                    ? "tank"
                    : /gener/i.test(d.what)
                      ? "generator"
                      : "other",
                stationId,
                description: d.problem,
                priority:
                  {
                    "Can wait": "low",
                    "This week": "medium",
                    Today: "high",
                    Dangerous: "critical",
                  }[String(d.priority)] || "medium",
                status: "scheduled",
                assignedTo: "",
                cost: 0,
                scheduledDate: today,
                nextDueDate: "",
                notes: `Told by ${r.name}`,
                createdAt: r.at,
              },
              ...l,
            ],
      );
    case "leave":
      return change<any>("leave_requests_data", stationId, (l) =>
        l.some((x) => x.id === id("lv", r))
          ? l
          : [
              ...l,
              {
                id: id("lv", r),
                employeeName: r.name,
                employeeId: "",
                typeId: "lt_law_0",
                typeName: "Annual leave",
                startDate: d.from,
                endDate: d.to,
                days:
                  Math.round(
                    (Date.parse(d.to) - Date.parse(d.from)) / 86_400_000,
                  ) + 1,
                reason: d.why || "",
                status: "approved",
                reviewedBy: who,
                reviewedAt: new Date().toISOString(),
                createdAt: r.at,
                stationId,
              },
            ],
      );
    case "shift":
      return change<Shift>("shift_data", stationId, (l) => {
        const mine = (s: Shift) => sameName("staff", s.employeeName, r.name);
        if (d.what === "I came in") {
          if (l.some((s) => mine(s) && s.status === "active")) return l;
          const plan = l.find(
            (s) => mine(s) && s.date === today && s.status === "scheduled",
          );
          if (plan)
            return l.map((s) =>
              s === plan ? { ...s, status: "active", checkIn: r.at } : s,
            );
          const at = new Date(r.at);
          const clock = (h: number) =>
            `${String(h % 24).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
          return [
            ...l,
            fullShift({
              id: id("shift", r),
              employeeName: r.name,
              role: "",
              date: today,
              startTime: clock(at.getHours()),
              endTime: clock(at.getHours() + 12),
              shiftType: at.getHours() >= 16 ? "night" : "day",
              pumpAssigned: "",
              status: "active",
              checkIn: r.at,
              notes: "Not planned",
            } as Shift),
          ];
        }
        const open = l.find((s) => mine(s) && s.status === "active");
        if (!open) throw new Error(`${r.name} did not sign in.`);
        return l.map((s) =>
          s === open ? { ...s, status: "completed", checkOut: r.at } : s,
        );
      });
    case "contact": {
      const key =
        {
          customer: "credit_accounts",
          supplier: "suppliers_data",
          loyalty: "loyalty_customers",
          communication: "comm_contacts",
        }[r.about?.kind || ""] || "";
      if (!key)
        throw new Error("Their phone and email are not kept in a record.");
      let found = false;
      await change<any>(key, stationId, (l) =>
        l.map((x) =>
          x.id === r.about!.id
            ? ((found = true),
              {
                ...x,
                ...(d.phone && { phone: d.phone }),
                ...(d.email && { email: d.email }),
              })
            : x,
        ),
      );
      if (!found) throw new Error("This record is no longer there.");
      return;
    }
    case "note":
      return;
  }
}
const sameFuel = (f: { name: string; localName?: string }, name: string) =>
  [f.name, f.localName].includes(name);

/**
 * Answers a request. It is marked before it is written, so that two devices
 * cannot both write it; when writing fails it waits again.
 */
export async function answerChange(
  r: ChangeRequest,
  yes: boolean,
  stationId: string,
  who: string,
  answer = "",
): Promise<void> {
  const now =
    (await cloudStorageService.getStationAuthoritative<ChangeRequest>(
      ROW + r.id,
      stationId,
    )) || r;
  const status = statusOf(now);
  if (status === "expired")
    throw new Error("Its time is up. Nothing was changed.");
  if (status !== "waiting") {
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: now }));
    throw new Error("Somebody answered this already.");
  }
  await save(
    {
      ...now,
      status: yes ? "approved" : "refused",
      answeredAt: new Date().toISOString(),
      answeredBy: who,
      ...(answer && { answer }),
    },
    stationId,
  );
  if (!yes) return;
  try {
    await write(now, stationId, who);
  } catch (e) {
    await save({ ...now, status: "waiting" }, stationId).catch(() => {});
    throw e;
  }
}

/** Old ones are taken away, so that the list does not grow for ever. */
export async function clearOld(list: ChangeRequest[], stationId: string) {
  const old = Date.now() - KEEP_DAYS * 86_400_000;
  for (const r of list)
    if (Date.parse(r.at) < old)
      await cloudStorageService.delete(ROW + r.id, stationId).catch(() => {});
}
