/**
 * Is this an expense, and is it written down already? One set of rules for the
 * expense form, the papers that are read, the shift page and the requests of
 * staff. Kept free of imports: the server uses it too.
 */

const letters = (s: string) => s.replace(/[^\p{L}]/gu, "");
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Words that name nothing. */
const EMPTY =
  /^(other|others|expense|expenses|shift expense|cost|costs|item|items|misc|miscellaneous|general|amount|paid|payment|cash|n a|na|nil|none|no|yes|unknown|ksh|kes|qty|quantity|ltrs|litres|pcs)$/;
/** Lines of a cash sheet that are no expense. */
const TOTALS =
  /^(grand |sub ?)?(total|totals|total sales|total expenses|total cash|sales|balance|balance b ?f|balance c ?f|b ?f|c ?f|cash in hand|cash at hand|cash sales|closing cash|opening cash|banked|banking|cash banked|till|till payment|till total|opening|closing|difference|short|over)$/;

/** Why these words cannot stand as an expense, or null when they can. */
export function unclear(words: unknown): string | null {
  const text = String(words ?? "").trim();
  if (!text) return "It does not say what it was for.";
  if (letters(text).length < 2)
    return `"${text}" does not say what it was for.`;
  const p = plain(text);
  if (EMPTY.test(p)) return `"${text}" does not say what it was for.`;
  if (TOTALS.test(p.replace(/ \d[\d ]*$/, "")))
    return `"${text}" looks like a total, not an expense.`;
  return null;
}

/** A name of a person, a firm or an item has letters in it. */
export const isName = (words: unknown) =>
  letters(String(words ?? "")).length >= 2;

const SMALL =
  /^(the|a|an|for|to|of|and|at|on|in|by|from|paid|payment|cash|day|night|shift|ksh|kes|purchase|expense|station)$/;
const wordsOf = (s: string) =>
  plain(s)
    .split(" ")
    .filter((w) => w && !SMALL.test(w));

/** The same thing in other words: "Lunch", "lunch for staff". */
export function sameWords(a: string, b: string): boolean {
  const [x, y] = [plain(a), plain(b)];
  if (x === y) return true;
  const [p, q] = [wordsOf(a), wordsOf(b)];
  if (!p.length || !q.length) return false;
  const [few, many] = p.length <= q.length ? [p, q] : [q, p];
  const close = (w: string) =>
    many.some(
      (m) =>
        m === w ||
        (w.length > 3 && m.length > 3 && (m.startsWith(w) || w.startsWith(m))),
    );
  return few.every(close);
}

export interface Written {
  id: string;
  date: string;
  amount: number;
  description: string;
  reference?: string;
}

/** The same money: same day, same amount, and the same words or receipt. */
export function sameExpense(
  a: Omit<Written, "id">,
  b: Omit<Written, "id">,
): boolean {
  if (Math.abs(a.amount - b.amount) >= 0.01) return false;
  const [r, s] = [plain(a.reference || ""), plain(b.reference || "")];
  if (r && r === s) return true;
  // Two receipts with their own numbers are two payments.
  if (a.date !== b.date || (r && s)) return false;
  return sameWords(a.description, b.description);
}

export const findCopy = <T extends Written>(
  e: Omit<Written, "id">,
  list: T[],
  except?: string | null,
): T | undefined => list.find((x) => x.id !== except && sameExpense(e, x));
