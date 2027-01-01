/** What the bell shows now, for the rules that send it at a set time. */
let now: Array<{ title: string; message: string }> = [];
export const setOpenAlerts = (list: typeof now) => void (now = list);
export function alertText(most = 8): string {
  if (!now.length) return "Nothing needs attention.";
  const lines = now
    .slice(0, most)
    .map((a) => `- ${a.title}${a.message ? `: ${a.message}` : ""}`);
  if (now.length > most) lines.push(`and ${now.length - most} more`);
  return lines.join("\n");
}
