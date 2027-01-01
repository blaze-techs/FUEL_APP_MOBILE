/** A phone number as WhatsApp wants it: with the country, without a zero. */
export function intlPhone(phone: string | undefined, country?: string): string {
  const d = String(phone || "").replace(/\D/g, "");
  return (country || "KE") === "KE" && /^0[17]\d{8}$/.test(d)
    ? `254${d.slice(1)}`
    : d;
}
