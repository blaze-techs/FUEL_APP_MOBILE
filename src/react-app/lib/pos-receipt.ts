/** What a sale's receipt may say. Kept apart from the page to test it. */
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Only the tax authority makes a receipt fiscal. Sales from before this was
 * kept have a made-up signature that starts with eight zeros.
 */
export function isFiscal(sale: {
  fiscal?: boolean;
  cuSignature?: string;
}): boolean {
  if (sale.fiscal !== undefined) return sale.fiscal && !!sale.cuSignature;
  return !!sale.cuSignature && !/^0{8}[0-9A-F]{8}$/.test(sale.cuSignature);
}

/** Before VAT and VAT always make the total, to the cent. */
export function saleReceiptSums(sale: {
  total: number;
  totalVat: number;
  vatE?: number;
  items?: Array<{ total: number; vatCategory: string }>;
}): { net: number; vat: number; taxed: number } {
  const vat = cents(Number(sale.totalVat) || 0);
  const net = cents((Number(sale.total) || 0) - vat);
  const without = (sale.items || [])
    .filter((i) => i.vatCategory !== "A")
    .reduce((n, i) => n + (Number(i.total) || 0), 0);
  return { net, vat, taxed: cents(net - without) };
}

/** Numbers that only showed what the field looks like. */
export const realNumber = (v: string | undefined) =>
  v && !/^(P0{9}X|ETR-0+|CU-0+)$/i.test(v.trim()) ? v.trim() : "";
