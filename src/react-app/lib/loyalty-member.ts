/**
 * One loyalty member, whoever wrote it.
 *
 * Customer Loyalty saved `loyaltyPoints` and `visits`; the till looked for
 * `points`, `totalVisits` and a station id. Both used the same list, so a
 * member added in the tab was never found at the till, and points earned at
 * the till were erased when the tab saved.
 */
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  earnForLitres,
  type LoyaltySettings,
} from "@/react-app/lib/forecourt-features";
import {
  DEFAULT_TIER_THRESHOLDS,
  calculateCheckDigit,
  generateCardNumber,
  type CustomerTier,
  type LoyaltyCustomer,
  type StationLoyaltyConfig,
} from "@/react-app/lib/loyaltyProgram";

export const TIERS: CustomerTier[] = ["Bronze", "Silver", "Gold", "Platinum"];

export interface LoyaltyRules extends StationLoyaltyConfig {
  /** What moves a member up: points ever earned, or money ever spent. */
  tierBasis?: "points" | "spend";
  /** What each tier gets, in the station's own words. */
  tierBenefits?: Partial<Record<CustomerTier, string>>;
}

export interface Member extends LoyaltyCustomer {
  /** DD/MM */
  birthday?: string;
  /** The same figures under the names other screens read. */
  loyaltyPoints: number;
  visits: number;
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function defaultRules(stationId: string): LoyaltyRules {
  return {
    stationId,
    stationName: "",
    isEnabled: true,
    pointsPerLiter: 1,
    minimumLiters: 1,
    pointsMultiplier: { Bronze: 1, Silver: 1.25, Gold: 1.5, Platinum: 2 },
    tierThresholds: DEFAULT_TIER_THRESHOLDS,
    autoUpgradeTier: true,
    upgradeNotifications: true,
    pointsExpirationMonths: 0,
    cardPrefix: "FP",
    cardBgColor: "#1a1a2e",
    cardTextColor: "#ffffff",
    tierBasis: "points",
    updatedAt: "",
  };
}

/** Tiers once set up by money spent, which nothing used. */
export function rulesFrom(
  stationId: string,
  saved: LoyaltyRules | undefined,
  old: { name?: string; minSpend?: number; reward?: string }[] | undefined,
): LoyaltyRules {
  const base = defaultRules(stationId);
  const rules = { ...base, ...saved };
  const named = (Array.isArray(old) ? old : []).filter((t) =>
    TIERS.some((x) => x.toLowerCase() === t.name?.trim().toLowerCase()),
  );
  if (saved?.tierBasis || !named.length) return rules;
  const of = (x: CustomerTier) =>
    named.find((t) => t.name?.trim().toLowerCase() === x.toLowerCase());
  return {
    ...rules,
    tierBasis: "spend",
    tierThresholds: Object.fromEntries(
      TIERS.map((x) => [
        x,
        x === "Bronze" ? 0 : (of(x)?.minSpend ?? Number.MAX_SAFE_INTEGER),
      ]),
    ) as LoyaltyRules["tierThresholds"],
    tierBenefits: Object.fromEntries(
      TIERS.flatMap((x) => (of(x)?.reward ? [[x, of(x)!.reward]] : [])),
    ),
  };
}

export function tierFor(
  m: Pick<LoyaltyCustomer, "lifetimePoints" | "totalSpent">,
  rules: LoyaltyRules,
): CustomerTier {
  // Points ever earned: using points must not take a member's tier away.
  const value = rules.tierBasis === "spend" ? m.totalSpent : m.lifetimePoints;
  return [...TIERS]
    .reverse()
    .find((t) => value >= (rules.tierThresholds[t] ?? 0)) as CustomerTier;
}

/** What is still needed for the next tier, or null at the top. */
export function toNextTier(m: Member, rules: LoyaltyRules) {
  const next = TIERS[TIERS.indexOf(m.tier) + 1];
  const goal = next && rules.tierThresholds[next];
  if (!next || !goal || goal >= Number.MAX_SAFE_INTEGER) return null;
  const value = rules.tierBasis === "spend" ? m.totalSpent : m.lifetimePoints;
  return { tier: next, left: Math.max(0, goal - value), goal, value };
}

export function asMember(
  raw: any,
  stationId: string,
  rules: LoyaltyRules,
  index = 0,
): Member {
  const points = num(raw.points ?? raw.loyaltyPoints);
  const visits = num(raw.totalVisits ?? raw.visits);
  // Cards made before had "NaN" where the check digit belongs.
  const card = String(raw.cardNumber || "").replace(
    /^(.*)NaN$/,
    (_, base) => base + calculateCheckDigit(base),
  );
  const m = {
    ...raw,
    stationId: raw.stationId || stationId,
    name: raw.name || "",
    phone: raw.phone || "",
    email: raw.email || "",
    vehicleReg: raw.vehicleReg || "",
    points,
    lifetimePoints: Math.max(points, num(raw.lifetimePoints)),
    totalSpent: num(raw.totalSpent),
    totalVisits: visits,
    lastVisit: raw.lastVisit || "",
    joinDate: raw.joinDate || "",
    preferredFuel: raw.preferredFuel || "Both",
    cardNumber:
      card ||
      generateCardNumber(
        stationId,
        (parseInt(stationId.slice(0, 2), 16) || 0) % 100,
        index + 1,
      ),
    cardStatus: raw.cardStatus || "active",
    notes: raw.notes || "",
    birthday:
      raw.birthday ||
      /birthday\s*:\s*(\d{1,2}\/\d{1,2})/i.exec(raw.notes || "")?.[1] ||
      "",
    loyaltyPoints: points,
    visits,
  } as Member;
  m.tier = rules.autoUpgradeTier ? tierFor(m, rules) : raw.tier || "Bronze";
  return m;
}

export const samePhone = (a = "", b = ""): boolean => {
  const x = a.replace(/\D/g, "").slice(-9);
  return x.length === 9 && x === b.replace(/\D/g, "").slice(-9);
};

/** Points for one sale: the running promotion, times what the tier earns. */
export function pointsForSale(
  lines: { fuel: string; litres: number }[],
  tier: CustomerTier,
  rules: LoyaltyRules,
  promo: LoyaltySettings | null,
  day = todayLocalISO(),
): { points: number; via: string } {
  const litres = lines.reduce((s, l) => s + l.litres, 0);
  if (litres < rules.minimumLiters) return { points: 0, via: "" };
  const settings: LoyaltySettings = promo || {
    basePointsPerLitre: rules.pointsPerLiter,
    redemptionPointsPerCurrency: 0,
    redemptionRate: 0,
    rules: [],
  };
  let points = 0;
  let via = "base rate";
  for (const l of lines) {
    const earned = earnForLitres(l.litres, l.fuel, settings, day);
    points += earned.points;
    if (earned.via !== "base rate") via = earned.via;
  }
  const more = rules.pointsMultiplier?.[tier] || 1;
  return { points: Math.floor(points * more + 1e-9), via };
}
