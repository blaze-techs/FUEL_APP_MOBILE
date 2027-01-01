/** One ranked list for the search palette: places, actions and own records. */
import { SITE_ACTIONS, SITE_SUBTABS } from "@/react-app/lib/site-search-index";

export interface SearchHit {
  id: string;
  group: "Recent" | "Actions" | "Pages" | "Your records";
  label: string;
  note?: string;
  tab: string;
  subTab?: string;
  /** Written into the search box of the page that opens. */
  find?: string;
}
export interface SearchTab {
  id: string;
  label: string;
  description?: string;
  visible?: boolean;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** One letter wrong, missing, extra or swapped is still the same word. */
function near(a: string, b: string): boolean {
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const restA = a.slice(i);
  const restB = b.slice(i);
  return (
    restA.slice(1) === restB.slice(1) ||
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    (restA[0] === restB[1] &&
      restA[1] === restB[0] &&
      restA.slice(2) === restB.slice(2))
  );
}

/** How well the words fit. Every word must be found somewhere. 0 is no match. */
export function fit(query: string, label: string, more: string = ""): number {
  const q = plain(query);
  const name = plain(label);
  const rest = plain(more);
  if (!q) return 0;
  if (name === q) return 200;
  let sum = name.startsWith(q) ? 60 : 0;
  const nameWords = name.split(" ");
  const restWords = rest.split(" ");
  for (const w of q.split(" ")) {
    if (nameWords.some((n) => n === w)) sum += 40;
    else if (nameWords.some((n) => n.startsWith(w))) sum += 30;
    else if (w.length > 2 && name.includes(w)) sum += 16;
    else if (restWords.some((n) => n.startsWith(w))) sum += 10;
    else if (nameWords.some((n) => near(w, n))) sum += 8;
    else return 0;
  }
  return sum - Math.min(6, nameWords.length);
}

export function searchSite(
  query: string,
  tabs: SearchTab[],
  records: SearchHit[],
  most = 30,
): SearchHit[] {
  const name = new Map(tabs.map((t) => [t.id, t.label]));
  const all: Array<[number, SearchHit]> = [];
  const add = (score: number, hit: SearchHit) => {
    if (score > 0) all.push([score, hit]);
  };
  for (const t of tabs)
    add(fit(query, t.label, `${t.description || ""} ${t.id}`) + 0.5, {
      id: `tab-${t.id}`,
      group: "Pages",
      label: t.label,
      note: t.description,
      tab: t.id,
    });
  for (const s of SITE_SUBTABS) {
    if (!name.has(s.hostTab)) continue;
    add(
      fit(
        query,
        s.label,
        `${s.keywords || ""} ${s.description || ""} ${name.get(s.hostTab)}`,
      ),
      {
        id: `sub-${s.hostTab}-${s.subId}`,
        group: "Pages",
        label: s.label,
        note: `In ${name.get(s.hostTab)}`,
        tab: s.hostTab,
        subTab: s.subId,
      },
    );
  }
  for (const a of SITE_ACTIONS)
    if (name.has(a.hostTab))
      add(fit(query, a.label, `${a.description} ${a.keywords || ""}`), {
        id: `act-${a.label}`,
        group: "Actions",
        label: a.label,
        note: a.description,
        tab: a.hostTab,
        subTab: a.subId,
      });
  for (const r of records)
    if (name.has(r.tab)) add(fit(query, r.label, r.note), r);
  // The score of 0.5 above must not let a page in that does not fit.
  const good = all.filter(([s]) => s >= 1).sort((a, b) => b[0] - a[0]);
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  const perGroup: Record<string, number> = {};
  for (const [, h] of good) {
    // "Invoice" the page and "Invoice" its first part are one place.
    const key = `${h.group}|${plain(h.label)}|${h.tab}|${h.find || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    perGroup[h.group] = (perGroup[h.group] || 0) + 1;
    if (perGroup[h.group] > 12) continue;
    out.push(h);
  }
  // The group with the best match comes first.
  const order = [...new Set(out.map((h) => h.group))];
  return order.flatMap((g) => out.filter((h) => h.group === g)).slice(0, most);
}

/** Writes words into the search box of the page, once it is there. */
export function findInPage(words: string): void {
  let tries = 0;
  const go = () => {
    const box = [
      ...document.querySelectorAll<HTMLInputElement>(
        'main input[type="search"], .fp-scroll input[type="search"], .fp-scroll input[placeholder*="earch"], .fp-scroll input[aria-label*="earch"]',
      ),
    ].find((i) => i.offsetParent !== null && !i.disabled);
    if (!box) {
      if (++tries < 20) setTimeout(go, 250);
      return;
    }
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.scrollIntoView({ block: "center" });
  };
  setTimeout(go, 400);
}
