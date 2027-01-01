/**
 * Joins two people's edits of the same saved record.
 *
 * `base` is the value both started from, `remote` what is saved now and `local`
 * what this screen wants to save. With the base known, a missing row can be
 * told apart: it was deleted here, or it was added there. Without it, one side
 * either lost its new rows or brought deleted ones back.
 */
type Rec = Record<string, unknown>;

export interface MergeRules {
  /** Fields that only make sense together: kept from one side as a whole. */
  together?: string[];
  /** Stop here and take one side, instead of mixing the parts. */
  whole?: (path: string[]) => boolean;
  /** Figures that both sides only add to. */
  added?: (path: string[]) => boolean;
}

/** Running totals: both changes count, so neither may replace the other. */
const ADDED_UP = new Set([
  "balanceUsed",
  "totalPayments",
  "totalPurchases",
  "currentPoints",
  "lifetimePoints",
  "redeemedPoints",
  "totalPoints",
  "loyaltyPoints",
  "points",
  "totalSpent",
  "visitCount",
  "visits",
  "totalVisits",
  "litresPurchased",
]);
/** Next document numbers: never go back. */
const HIGHEST = new Set(["invoiceCounter", "pos_last_number"]);

const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Same content, whatever order the database returns the fields in. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (isRec(a) && isRec(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) if (!sameValue(a[k], b[k])) return false;
    return true;
  }
  return false;
}

const ID = /^(id|key|empId|uid)$/i;
function idField(...lists: unknown[][]): string | null {
  const all = lists.flat();
  if (!all.length || !all.every(isRec)) return null;
  const field = Object.keys(all[0] as Rec).find((k) => ID.test(k));
  if (!field) return null;
  for (const list of lists) {
    const ids = list.map((r) => (r as Rec)[field]);
    if (ids.some((v) => v === undefined || v === null || v === "")) return null;
    if (new Set(ids).size !== ids.length) return null;
  }
  return field;
}

function mergeLists(
  base: unknown[],
  remote: unknown[],
  local: unknown[],
  rules: MergeRules,
  path: string[],
): unknown[] {
  const field = idField(base, remote, local);
  if (!field) return local;
  const by = (list: unknown[]) =>
    new Map(list.map((r) => [(r as Rec)[field], r]));
  const [b, r, l] = [by(base), by(remote), by(local)];
  const kept: unknown[] = [];
  for (const [id, mine] of l) {
    if (!r.has(id)) {
      // Deleted on the other device, unless it is new here.
      if (!b.has(id)) kept.push(mine);
      continue;
    }
    kept.push(merge(b.get(id), r.get(id), mine, rules, [...path, String(id)]));
  }
  const added = [...r].filter(([id]) => !l.has(id) && !b.has(id));
  if (!added.length) return kept;
  // Lists here put the newest row either first or last; keep to that side.
  const first = (remote[0] as Rec)[field];
  const atTop = added.some(([id]) => id === first) && remote.length > 1;
  const rows = added.map(([, row]) => row);
  return atTop ? [...rows, ...kept] : [...kept, ...rows];
}

function merge(
  base: unknown,
  remote: unknown,
  local: unknown,
  rules: MergeRules,
  path: string[],
): unknown {
  if (sameValue(local, base)) return remote;
  if (sameValue(remote, base) || sameValue(remote, local)) return local;
  const name = path[path.length - 1] ?? "";
  if (typeof remote === "number" && typeof local === "number") {
    if (HIGHEST.has(name)) return Math.max(remote, local);
    const from = typeof base === "number" ? base : 0;
    if ((ADDED_UP.has(name) && typeof base === "number") || rules.added?.(path))
      return Math.round((remote + local - from) * 1e6) / 1e6;
    return local;
  }
  if (rules.whole?.(path)) return local;
  if (Array.isArray(remote) && Array.isArray(local))
    return mergeLists(
      Array.isArray(base) ? base : [],
      remote,
      local,
      rules,
      path,
    );
  if (isRec(remote) && isRec(local)) {
    const from = isRec(base) ? base : {};
    const out: Rec = {};
    const set = (k: string, v: unknown) => {
      if (v !== undefined) out[k] = v;
    };
    const unit = new Set(path.length === 0 ? (rules.together ?? []) : []);
    const mineAsOne = [...unit].some((k) => !sameValue(local[k], from[k]));
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      if (unit.has(k)) {
        set(k, mineAsOne ? local[k] : remote[k]);
        continue;
      }
      // A field missing on one side was either removed there or added here.
      if (!(k in local)) {
        if (!(k in from)) set(k, remote[k]);
      } else if (!(k in remote)) {
        if (!(k in from) || !sameValue(local[k], from[k])) set(k, local[k]);
      } else if (
        path[0] === "invoices" &&
        path.length === 1 &&
        !(k in from) &&
        !sameValue(remote[k], local[k])
      ) {
        // Two devices gave two invoices the same number: keep both.
        set(k, remote[k]);
        set(`${k}-B`, local[k]);
      } else set(k, merge(from[k], remote[k], local[k], rules, [...path, k]));
    }
    return out;
  }
  return local;
}

/** The shift that is open on this device. Two people may have two shifts open. */
const OPEN_SHIFT = [
  "salesDate",
  "shift",
  "pmsPumps",
  "agoPumps",
  "fuelPumpsByType",
  "fuelTankValuesByType",
  "pmsTankOpening",
  "pmsTankClosing",
  "agoTankOpening",
  "agoTankClosing",
  "expenses",
  "tillPayment",
];

export function rulesFor(key: string): MergeRules {
  if (!key.endsWith("_compact")) return {};
  return {
    together: OPEN_SHIFT,
    // Readings, totals and checks of one shift belong together.
    whole: (path) =>
      path[0] === "salesHistory" && path.length >= 3 && path[2] !== "posSales",
    // Two tills selling in the same shift.
    added: (path) => path[0] === "salesHistory" && path[2] === "posSales",
  };
}

export function mergeEdits<T>(
  base: unknown,
  remote: T,
  local: T,
  rules: MergeRules = {},
): T {
  return merge(base, remote, local, rules, []) as T;
}
