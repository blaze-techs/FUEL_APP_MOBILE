/**
 * An earlier fault recorded one stock change several times. The copies have the
 * same product, type and before/after quantities, written seconds apart. Stock
 * cannot go from 0 to 20 twice in a row, so these are never separate movements.
 * They are folded into one line for display; nothing is deleted.
 */
const WINDOW_MS = 15_000;

export function foldRepeats<T extends Record<string, any>>(
  rows: T[],
): Array<T & { repeats: number }> {
  const last = new Map<string, { at: number; row: T & { repeats: number } }>();
  const out: Array<T & { repeats: number }> = [];
  for (const row of rows) {
    const at = new Date(row.created_at).getTime();
    const moved = Number(row.previous_quantity) !== Number(row.new_quantity);
    const id = [
      row.product_id,
      row.transaction_type,
      row.previous_quantity,
      row.new_quantity,
    ].join("|");
    const seen = last.get(id);
    if (moved && seen && Math.abs(seen.at - at) <= WINDOW_MS) {
      seen.row.repeats += 1;
      continue;
    }
    const kept = { ...row, repeats: 1 };
    out.push(kept);
    last.set(id, { at, row: kept });
  }
  return out;
}
