/**
 * The loyalty programme of a station: members, points, rewards and rules.
 * Customer Loyalty and the till both use this, so they always agree.
 */
import { sameName } from "@/react-app/lib/names";
import { useCallback, useMemo } from "react";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  CLOUD_KEYS,
  type LoyaltySettings,
} from "@/react-app/lib/forecourt-features";
import {
  asMember,
  pointsForSale,
  rulesFrom,
  samePhone,
  type LoyaltyRules,
  type Member,
} from "@/react-app/lib/loyalty-member";
import type {
  LoyaltyTransaction,
  StationReward,
} from "@/react-app/lib/loyaltyProgram";
import { getCurrencySymbol } from "./currency";

const newId = (p: string) =>
  `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

function startingRewards(stationId: string): StationReward[] {
  const currency = getCurrencySymbol();
  const reward = (
    n: number,
    name: string,
    description: string,
    category: StationReward["category"],
    pointsCost: number,
    value = 0,
    valueType: StationReward["valueType"] = "free",
  ): StationReward => ({
    id: `${stationId}_r${n}`,
    stationId,
    name,
    description,
    category,
    pointsCost,
    value,
    valueType,
    validFrom: "",
    validUntil: "",
    isActive: true,
    createdAt: "",
    updatedAt: "",
  });
  return [
    reward(8, "Free Tire Pressure", "Tyres checked and filled", "service", 200),
    reward(3, "Free Oil Check", "Engine oil level checked", "service", 300),
    reward(
      1,
      "5% Off Next Fill",
      "On the next fuel purchase",
      "discount",
      500,
      5,
      "percentage",
    ),
    reward(4, "Free Car Wash", "One wash", "service", 1000),
    reward(
      5,
      "Free Engine Oil (1L)",
      "One litre of engine oil",
      "free_item",
      2000,
    ),
    reward(
      6,
      `${currency} 500 Voucher`,
      `${currency} 500 off a purchase`,
      "voucher",
      3000,
      500,
      "fixed",
    ),
  ];
}

export interface PunchCard {
  id: string;
  customerName: string;
  customerId?: string;
  visits: number;
  reward: string;
  /** The last day it was stamped, so one day gives one stamp. */
  lastStamp?: string;
  redeemed?: number;
}

/** One stamp a day on a member's punch card. */
export const stamped = (
  cards: PunchCard[],
  member: { id: string; name: string },
  day = todayLocalISO(),
): PunchCard[] =>
  cards.map((c) =>
    (c.customerId
      ? c.customerId === member.id
      : sameName("customer", c.customerName, member.name)) &&
    c.lastStamp !== day
      ? { ...c, customerId: member.id, visits: c.visits + 1, lastStamp: day }
      : c,
  );

export interface MemberDetails {
  name: string;
  phone: string;
  email?: string;
  vehicleReg?: string;
  preferredFuel?: string;
  birthday?: string;
  notes?: string;
}

export function useLoyalty(stationId: string | undefined) {
  const station = stationId || "default";
  const { data: raw, setData: setRaw } = useCloudKV<any[]>(
    "loyalty_customers",
    stationId,
    [],
  );
  const { data: savedRewards, setData: setRewards } = useCloudKV<
    StationReward[] | null
  >("loyalty_rewards", stationId, null);
  const { data: rawTxns, setData: setTxns } = useCloudKV<LoyaltyTransaction[]>(
    "loyalty_transactions",
    stationId,
    [],
  );
  const { data: configs, setData: setConfigs } = useCloudKV<
    Record<string, LoyaltyRules>
  >("loyalty_config", stationId, {});
  const { data: oldTiers } = useCloudKV<any[]>(
    "loyalty_tier_config",
    stationId,
    [],
  );
  const { data: promo } = useCloudKV<LoyaltySettings | null>(
    CLOUD_KEYS.promoRules,
    stationId,
    null,
  );
  const { setData: setCards } = useCloudKV<PunchCard[]>(
    "punch_cards",
    stationId,
    [],
  );

  const config = useMemo(
    () => rulesFrom(station, configs?.[station], oldTiers),
    [configs, oldTiers, station],
  );
  const customers = useMemo(
    () =>
      (Array.isArray(raw) ? raw : [])
        .filter((c) => c?.id)
        .map((c, i) => asMember(c, station, config, i)),
    [raw, station, config],
  );
  const transactions = useMemo(
    () => (Array.isArray(rawTxns) ? rawTxns : []).filter((t) => t?.id),
    [rawTxns],
  );
  const allRewards = useMemo(() => {
    const list = (Array.isArray(savedRewards) ? savedRewards : []).filter(
      (r) => r?.id,
    );
    return savedRewards === null ? startingRewards(station) : list;
  }, [savedRewards, station]);
  const rewards = useMemo(
    () => allRewards.filter((r) => r.isActive !== false),
    [allRewards],
  );

  /** Change members; each is saved in full, under both sets of names. */
  const edit = useCallback(
    (change: (list: Member[]) => Member[]) =>
      setRaw((list) =>
        change(
          (Array.isArray(list) ? list : [])
            .filter((c) => c?.id)
            .map((c, i) => asMember(c, station, config, i)),
        ).map((c, i) =>
          // Points and visits are changed under one name; the other follows.
          asMember(
            { ...c, loyaltyPoints: c.points, visits: c.totalVisits },
            station,
            config,
            i,
          ),
        ),
      ),
    [config, setRaw, station],
  );

  const addCustomer = useCallback(
    (d: MemberDetails): Member => {
      const now = new Date().toISOString();
      // Counted from the highest card, so a deleted member's number never
      // comes back on someone else's card.
      const last = customers.reduce(
        (m, c) => Math.max(m, Number(c.cardNumber.slice(4, -1)) || 0),
        0,
      );
      const member = asMember(
        {
          ...d,
          id: newId("cust"),
          points: 0,
          joinDate: todayLocalISO(),
          createdAt: now,
          updatedAt: now,
        },
        station,
        config,
        last,
      );
      edit((list) => [member, ...list]);
      return member;
    },
    [config, customers, edit, station],
  );
  const updateCustomer = useCallback(
    (id: string, d: Partial<Member>) =>
      edit((list) =>
        list.map((c) =>
          c.id === id ? { ...c, ...d, updatedAt: new Date().toISOString() } : c,
        ),
      ),
    [edit],
  );
  const deleteCustomer = useCallback(
    (id: string) => edit((list) => list.filter((c) => c.id !== id)),
    [edit],
  );

  const move = useCallback(
    (
      id: string,
      points: number,
      t: Partial<LoyaltyTransaction> &
        Pick<LoyaltyTransaction, "type" | "description">,
      also: Partial<Pick<Member, "totalSpent" | "totalVisits">> = {},
    ): LoyaltyTransaction | null => {
      const c = customers.find((x) => x.id === id);
      if (!c) return null;
      const by = Math.max(-c.points, Math.trunc(points));
      const txn = {
        id: newId("tx"),
        customerId: id,
        stationId: station,
        points: by,
        previousBalance: c.points,
        newBalance: c.points + by,
        processedBy: "",
        processedAt: new Date().toISOString(),
        ...t,
      } as LoyaltyTransaction;
      edit((list) =>
        list.map((m) =>
          m.id === id
            ? {
                ...m,
                points: m.points + by,
                // Points given back after a mistake were never earned.
                lifetimePoints:
                  t.type === "redeem"
                    ? m.lifetimePoints
                    : Math.max(0, m.lifetimePoints + by),
                totalSpent: m.totalSpent + (also.totalSpent || 0),
                totalVisits: m.totalVisits + (also.totalVisits || 0),
                lastVisit: also.totalVisits ? todayLocalISO() : m.lastVisit,
              }
            : m,
        ),
      );
      setTxns((list) => [txn, ...(list || [])].slice(0, 5000));
      return txn;
    },
    [customers, edit, setTxns, station],
  );

  /** Points, visit and punch card stamp for one sale at the till. */
  const earnFromSale = useCallback(
    (
      id: string,
      sale: {
        id: string;
        total: number;
        lines: { fuel: string; litres: number }[];
        by?: string;
      },
    ): number => {
      const c = customers.find((x) => x.id === id);
      if (!c || !config.isEnabled) return 0;
      if (transactions.some((t) => t.saleId === sale.id)) return 0;
      const litres = sale.lines.reduce((s, l) => s + l.litres, 0);
      const { points, via } = pointsForSale(sale.lines, c.tier, config, promo);
      move(
        id,
        points,
        {
          type: "earn",
          saleId: sale.id,
          amount: sale.total,
          liters: litres,
          fuelType: sale.lines[0]?.fuel,
          description: `${points} points for ${litres ? `${litres} L` : "a purchase"}${via && via !== "base rate" ? ` (${via.replace("promo: ", "")})` : ""}`,
          processedBy: sale.by || "POS",
        },
        { totalSpent: sale.total, totalVisits: 1 },
      );
      setCards((cards) => stamped(cards || [], c));
      return points;
    },
    [config, customers, move, promo, setCards, transactions],
  );

  /** Take back what a deleted till sale gave. */
  const reverseSalePoints = useCallback(
    (saleId: string): number => {
      const t = transactions.find(
        (x) => x.type === "earn" && x.saleId === saleId,
      );
      if (!t) return 0;
      setTxns((list) => (list || []).filter((x) => x.id !== t.id));
      edit((list) =>
        list.map((m) =>
          m.id === t.customerId
            ? {
                ...m,
                points: Math.max(0, m.points - t.points),
                lifetimePoints: Math.max(0, m.lifetimePoints - t.points),
                totalSpent: Math.max(0, m.totalSpent - (t.amount || 0)),
                totalVisits: Math.max(0, m.totalVisits - 1),
              }
            : m,
        ),
      );
      return t.points;
    },
    [edit, setTxns, transactions],
  );

  const redeemReward = useCallback(
    (id: string, reward: StationReward, by: string) => {
      const c = customers.find((x) => x.id === id);
      if (!c || c.points < reward.pointsCost) return null;
      if (reward.remainingQuantity !== undefined) {
        if (reward.remainingQuantity <= 0) return null;
        setRewards(() =>
          allRewards.map((r) =>
            r.id === reward.id
              ? { ...r, remainingQuantity: r.remainingQuantity! - 1 }
              : r,
          ),
        );
      }
      return move(id, -reward.pointsCost, {
        type: "redeem",
        description: `Reward: ${reward.name}`,
        rewardId: reward.id,
        rewardName: reward.name,
        processedBy: by,
      });
    },
    [allRewards, customers, move, setRewards],
  );

  const adjustPoints = useCallback(
    (id: string, points: number, reason: string, by: string) =>
      move(id, points, {
        type: "adjustment",
        description: reason,
        processedBy: by,
      }),
    [move],
  );

  /** Pay out points as money off. */
  const spendPoints = useCallback(
    (id: string, points: number, value: number, by: string) => {
      const c = customers.find((x) => x.id === id);
      if (!c || points <= 0 || c.points < points) return null;
      return move(id, -points, {
        type: "redeem",
        amount: value,
        description: `${points} points used for ${getCurrencySymbol()} ${value.toFixed(2)} off`,
        processedBy: by,
      });
    },
    [customers, move],
  );

  const saveReward = useCallback(
    (r: Partial<StationReward> & Pick<StationReward, "name" | "pointsCost">) =>
      setRewards(() => {
        const now = new Date().toISOString();
        const id = r.id || newId(`${station}_r`);
        const old = allRewards.find((x) => x.id === id);
        const full = {
          stationId: station,
          description: "",
          category: "service",
          value: 0,
          valueType: "free",
          validFrom: "",
          validUntil: "",
          isActive: true,
          createdAt: now,
          ...old,
          ...r,
          id,
          updatedAt: now,
        } as StationReward;
        return old
          ? allRewards.map((x) => (x.id === id ? full : x))
          : [...allRewards, full];
      }),
    [allRewards, setRewards, station],
  );
  const deleteReward = useCallback(
    (id: string) => setRewards(() => allRewards.filter((r) => r.id !== id)),
    [allRewards, setRewards],
  );

  const updateConfig = useCallback(
    (d: Partial<LoyaltyRules>) =>
      setConfigs((all) => ({
        ...(all || {}),
        [station]: { ...config, ...d, updatedAt: new Date().toISOString() },
      })),
    [config, setConfigs, station],
  );

  const findCustomerByPhone = useCallback(
    (phone: string) => customers.find((c) => samePhone(c.phone, phone)),
    [customers],
  );
  const findCustomerByCard = useCallback(
    (card: string) =>
      customers.find(
        (c) => c.cardNumber === card.trim().replace(/\s/g, "").toUpperCase(),
      ),
    [customers],
  );

  return {
    customers,
    rewards,
    allRewards,
    transactions,
    config,
    promo,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    findCustomerByPhone,
    findCustomerByCard,
    earnFromSale,
    reverseSalePoints,
    redeemReward,
    spendPoints,
    adjustPoints,
    saveReward,
    deleteReward,
    updateConfig,
  };
}
