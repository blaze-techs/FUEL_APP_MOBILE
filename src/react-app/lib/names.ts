/**
 * One way to tell whether two names mean the same thing.
 *
 * Customers, suppliers, drivers, vehicles and categories are typed by hand, so
 * "Amref", "AMREF " and "Amref Ltd." stood in the books as three. Everything
 * that compares or groups by a name asks here. Three answers are possible:
 *   the same    only capitals, spaces, points or "Ltd" differ: counts as one
 *   linked      a person said that they are the same (`name_links`)
 *   alike       a letter or two differ: a person is asked, never decided here,
 *               because Ekai and Ekal can be two people
 */
export type NameKind =
  | "customer"
  | "supplier"
  | "staff"
  | "driver"
  | "vehicle"
  | "category"
  | "product";

export const KIND_LABELS: Record<NameKind, [one: string, many: string]> = {
  customer: ["Customer", "Customers"],
  supplier: ["Supplier", "Suppliers"],
  staff: ["Worker", "Workers"],
  driver: ["Driver", "Drivers"],
  vehicle: ["Vehicle", "Vehicles"],
  category: ["Category", "Categories"],
  product: ["Product", "Products"],
};

export interface NameLink {
  id: string;
  kind: NameKind;
  /** How it is written from now on. */
  name: string;
  others: string[];
  at: string;
}
export interface NameBook {
  links: NameLink[];
  /** Pairs that a person said are not the same, as `pairKey`. */
  apart: string[];
  /** Write a known name the known way while typing. On unless switched off. */
  correct?: boolean;
}
export const NAMES_KEY = "name_links";
export const EMPTY_BOOK: NameBook = { links: [], apart: [] };

const LEGAL = /\b(ltd|limited|co|company|plc|inc|llc|llp|corp|corporation)\b/g;

const spoken = (name: unknown) =>
  String(name ?? "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Kenyan plates: an O or an I among the figures is a 0 or a 1. */
function plate(name: unknown): string {
  const s = String(name ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const m = /^(K[A-Z]{2})([0-9OIL]{3})([A-Z]?)$/.exec(s);
  return m ? m[1] + m[2].replace(/O/g, "0").replace(/[IL]/g, "1") + m[3] : s;
}

/** Two names with the same key are the same name, written differently. */
export function nameKey(kind: NameKind, name: unknown): string {
  if (kind === "vehicle") return plate(name).toLowerCase();
  const all = spoken(name);
  let words = all;
  if (kind === "customer" || kind === "supplier")
    words = all.replace(LEGAL, " ").trim() || all;
  if (kind === "category")
    words = words
      .split(" ")
      .map((w) => (w.length > 4 ? w.replace(/(?<=[^s])s$/, "") : w))
      .join(" ");
  return words.replace(/ +/g, "");
}

/* What people linked, for the station that is open. Kept outside React, so
 * that plain functions and server code compare in the same way. */
let linked = new Map<string, { key: string; name: string }>();
let version = 0;
const hearing = new Set<() => void>();
const at = (kind: NameKind, key: string) => `${kind}|${key}`;

/** Takes over the links. Says whether anything changed. */
export function takeLinks(links: NameLink[]): boolean {
  const next = new Map<string, { key: string; name: string }>();
  for (const l of links) {
    const key = nameKey(l.kind, l.name);
    if (!key) continue;
    for (const o of l.others) {
      const from = nameKey(l.kind, o);
      if (from && from !== key)
        next.set(at(l.kind, from), { key, name: l.name });
    }
    const self = at(l.kind, key);
    // The newest way to write it, unless the name was linked to another one.
    if (!next.has(self) || next.get(self)!.key === key)
      next.set(self, { key, name: l.name });
  }
  const text = (m: typeof next) =>
    JSON.stringify([...m].sort(([a], [b]) => a.localeCompare(b)));
  if (text(next) === text(linked)) return false;
  linked = next;
  version++;
  hearing.forEach((f) => f());
  return true;
}
export const namesVersion = () => version;
export const onNames = (f: () => void) => {
  hearing.add(f);
  return () => void hearing.delete(f);
};

/** How many names wait for somebody to look at them, for the bell. */
let waiting = 0;
export const namesWaiting = () => waiting;
export function setNamesWaiting(n: number) {
  if (n === waiting) return;
  waiting = n;
  hearing.forEach((f) => f());
}

/** What to group by: the same for every spelling of one name. */
export function groupKey(kind: NameKind, name: unknown): string {
  let key = nameKey(kind, name);
  // A link can lead to a name that was linked again later.
  for (let i = 0; i < 5; i++) {
    const next = linked.get(at(kind, key))?.key;
    if (!next || next === key) break;
    key = next;
  }
  return key;
}
export function sameName(kind: NameKind, a: unknown, b: unknown): boolean {
  const key = groupKey(kind, a);
  return key !== "" && key === groupKey(kind, b);
}
/** The right way to write it, when somebody linked it; else as it is. */
export const rightName = (kind: NameKind, name: string): string =>
  linked.get(at(kind, groupKey(kind, name)))?.name ??
  String(name ?? "")
    .trim()
    .replace(/\s+/g, " ");

/** Adds amounts up by name, over every spelling. */
export function byName<T>(
  kind: NameKind,
  rows: T[],
  nameOf: (row: T) => string,
): Array<{ name: string; rows: T[] }> {
  const out = new Map<string, { name: string; rows: T[] }>();
  for (const r of rows) {
    const name = nameOf(r);
    const key = groupKey(kind, name);
    const g = out.get(key);
    if (g) g.rows.push(r);
    else out.set(key, { name: rightName(kind, name), rows: [r] });
  }
  return [...out.values()];
}

/* ---- names that look alike ------------------------------------------- */

export function lettersApart(a: string, b: string, most = 3): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let two: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j] + 1,
        next[j - 1] + 1,
        row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      // Two letters in the wrong order are one mistake.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j], two[j - 2] + 1);
    }
    two = row;
    row = next;
  }
  return row[b.length];
}

const figures = (s: string) => s.replace(/\D+/g, " ").trim();

export type Alike = "letters" | "order" | "part";
/** How two different names look alike, or null. */
export function alike(kind: NameKind, a: string, b: string): Alike | null {
  const x = nameKey(kind, a);
  const y = nameKey(kind, b);
  if (!x || !y || x === y) return null;
  const long = Math.max(x.length, y.length);
  if (kind === "vehicle")
    return x.length === y.length && long >= 6 && lettersApart(x, y, 1) === 1
      ? "letters"
      : null;
  // "Oil 1L" and "Oil 4L", "Pump 1" and "Pump 2" are not spelling mistakes.
  if (figures(a) !== figures(b)) return null;
  const allowed = long < 5 ? 0 : long < 8 ? 1 : 2;
  if (lettersApart(x, y, allowed) <= allowed) return "letters";
  const wa = spoken(a).replace(LEGAL, " ").split(/ +/).filter(Boolean);
  const wb = spoken(b).replace(LEGAL, " ").split(/ +/).filter(Boolean);
  if (wa.length > 1 && [...wa].sort().join() === [...wb].sort().join())
    return "order";
  const [few, many] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  // "Lokiru" and "Lokiru Transport", but not "John" and "John Ekal".
  return kind !== "staff" &&
    kind !== "driver" &&
    kind !== "category" &&
    few.length < many.length &&
    few.join("").length >= 5 &&
    few.every((w, i) => lettersApart(w, many[i], 1) <= (w.length > 5 ? 1 : 0))
    ? "part"
    : null;
}

export const pairKey = (kind: NameKind, a: string, b: string): string =>
  `${kind}|${[nameKey(kind, a), nameKey(kind, b)].sort().join("|")}`;

export interface SeenName {
  kind: NameKind;
  name: string;
  /** In how many records, by place. */
  places: Record<string, number>;
  times: number;
}
export interface NameGroup {
  id: string;
  kind: NameKind;
  /** The way it is written most often. */
  right: string;
  names: SeenName[];
  /** Counted as one already; only the writing differs. */
  sure: boolean;
  why: Alike | "writing";
}

/** Names that are one, or may be one, and that are written in several ways. */
export function findGroups(seen: SeenName[], book: NameBook): NameGroup[] {
  const out: NameGroup[] = [];
  const apart = new Set(book.apart);
  const best = (l: SeenName[]) =>
    [...l].sort(
      (a, b) =>
        // What the station set up itself, such as an account, before the rest.
        Number(!!b.places.own) - Number(!!a.places.own) ||
        b.times - a.times ||
        a.name.length - b.name.length,
    )[0].name;
  for (const kind of Object.keys(KIND_LABELS) as NameKind[]) {
    const one = new Map<string, SeenName[]>();
    for (const s of seen)
      if (s.kind === kind) {
        const k = groupKey(kind, s.name);
        if (k) one.set(k, [...(one.get(k) || []), s]);
      }
    const keys = [...one.keys()].sort();
    for (const k of keys) {
      const names = one.get(k)!;
      if (names.length > 1)
        out.push({
          id: `${kind}|${k}`,
          kind,
          right: rightName(kind, best(names)),
          names,
          sure: true,
          why: "writing",
        });
    }
    // Beyond this a comparison of all with all takes too long.
    const few = keys.slice(0, 1500);
    const used = new Set<string>();
    for (let i = 0; i < few.length; i++) {
      if (used.has(few[i])) continue;
      const a = one.get(few[i])!;
      const more: SeenName[] = [];
      let why: Alike | null = null;
      for (let j = i + 1; j < few.length; j++) {
        if (used.has(few[j])) continue;
        const b = one.get(few[j])!;
        const how = alike(kind, a[0].name, b[0].name);
        if (!how || apart.has(pairKey(kind, a[0].name, b[0].name))) continue;
        more.push(...b);
        used.add(few[j]);
        why ??= how;
      }
      if (why)
        out.push({
          id: `${kind}|${few[i]}|alike`,
          kind,
          right: best([...a, ...more]),
          names: [...a, ...more],
          sure: false,
          why,
        });
    }
  }
  return out;
}

/** What a typed name should become: known already, or a question. */
export function checkTyped(
  kind: NameKind,
  typed: string,
  known: string[],
  apart: string[],
): { same?: string; maybe?: string } {
  const text = typed.trim().replace(/\s+/g, " ");
  if (text.length < 2 || known.includes(text)) {
    const right = rightName(kind, text);
    return right && right !== text ? { same: right } : {};
  }
  const same = known.find((k) => sameName(kind, k, text));
  if (same) return { same: rightName(kind, same) };
  const near = known
    .filter(
      (k) =>
        alike(kind, k, text) === "letters" || alike(kind, k, text) === "order",
    )
    .filter((k) => !apart.includes(pairKey(kind, k, text)))
    .sort(
      (a, b) =>
        lettersApart(nameKey(kind, a), nameKey(kind, text)) -
        lettersApart(nameKey(kind, b), nameKey(kind, text)),
    )[0];
  return near ? { maybe: rightName(kind, near) } : {};
}
