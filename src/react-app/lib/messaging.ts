/**
 * Sending a text, WhatsApp or email.
 *
 * With a message service set up in Communication, Settings, it goes out from
 * the station's own account. Without one, the message opens ready-written in
 * the phone's own app, and the person sends it there.
 */
import { callIntegration } from "@/react-app/lib/integrations-client";
import { dialable } from "@/react-app/lib/phone";

export type Channel = "sms" | "whatsapp" | "email";
export const CHANNELS: Record<Channel, string> = {
  sms: "SMS",
  whatsapp: "WhatsApp",
  email: "Email",
};

export interface CommConfig {
  stationName: string;
  senderPhone: string;
  senderEmail: string;
  smsEnabled: boolean;
  /** "twilio" | "africa-talking" | "custom" */
  smsProvider: string;
  smsApiKey: string;
  smsSender: string;
  smsAccountSid: string;
  smsAuthToken: string;
  smsFromNumber: string;
  smsUsername: string;
  smsCustomUrl: string;
  emailEnabled: boolean;
  /** "sendgrid" | "mailgun" | "resend" */
  emailProvider: string;
  emailApiKey: string;
  emailDomain: string;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPassword: string;
  whatsappEnabled: boolean;
  whatsappPhone: string;
  whatsappApiUrl: string;
  whatsappToken: string;
}
export const NO_COMM_CONFIG: CommConfig = {
  stationName: "",
  senderPhone: "",
  senderEmail: "",
  smsEnabled: false,
  smsProvider: "africa-talking",
  smsApiKey: "",
  smsSender: "",
  smsAccountSid: "",
  smsAuthToken: "",
  smsFromNumber: "",
  smsUsername: "",
  smsCustomUrl: "",
  emailEnabled: false,
  emailProvider: "sendgrid",
  emailApiKey: "",
  emailDomain: "",
  smtpHost: "",
  smtpPort: "587",
  smtpUser: "",
  smtpPassword: "",
  whatsappEnabled: false,
  whatsappPhone: "",
  whatsappApiUrl: "",
  whatsappToken: "",
};

/** What is missing before this channel can send by itself. */
export function missingFor(
  c: Partial<CommConfig> | null | undefined,
  channel: Channel,
): string[] {
  const need = (list: Array<[unknown, string]>) =>
    list.filter(([v]) => !String(v || "").trim()).map(([, name]) => name);
  if (channel === "sms") {
    if (!c?.smsEnabled) return ["SMS is off"];
    if (c.smsProvider === "twilio")
      return need([
        [c.smsAccountSid, "Account SID"],
        [c.smsAuthToken, "Auth token"],
        [c.smsFromNumber, "From number"],
      ]);
    if (c.smsProvider === "custom")
      return need([[c.smsCustomUrl, "Gateway address"]]);
    return need([
      [c.smsApiKey, "API key"],
      [c.smsUsername, "Username"],
    ]);
  }
  if (channel === "whatsapp") {
    if (!c?.whatsappEnabled) return ["WhatsApp is off"];
    return need([
      [c.whatsappPhone, "Phone number ID"],
      [c.whatsappToken, "Access token"],
    ]);
  }
  if (!c?.emailEnabled) return ["Email is off"];
  if (c.emailProvider === "smtp")
    return ["SendGrid, Mailgun or Resend (SMTP cannot be reached from here)"];
  return need([
    [c.emailApiKey, "API key"],
    [c.senderEmail, "Sender email"],
    ...(c.emailProvider === "mailgun"
      ? ([[c.emailDomain, "Mailgun domain"]] as Array<[unknown, string]>)
      : []),
  ]);
}
export const isReady = (
  c: Partial<CommConfig> | null | undefined,
  channel: Channel,
) => missingFor(c, channel).length === 0;

export interface Outgoing {
  to: string;
  text: string;
  subject?: string;
}

/** Sends through the station's own service. */
export async function sendBy(
  c: CommConfig,
  channel: Channel,
  m: Outgoing,
  country = "254",
): Promise<{ ok: boolean; error?: string }> {
  if (!m.to) return { ok: false, error: "No number or address" };
  const to = channel === "email" ? m.to : dialable(m.to, country);
  try {
    const r =
      channel === "sms"
        ? await callIntegration("sms-send", {
            provider: c.smsProvider,
            to,
            message: m.text,
            accountSid: c.smsAccountSid,
            authToken: c.smsAuthToken,
            fromNumber: c.smsFromNumber,
            apiKey: c.smsApiKey,
            username: c.smsUsername,
            senderId: c.smsSender,
            customUrl: c.smsCustomUrl,
          })
        : channel === "whatsapp"
          ? await callIntegration("whatsapp-send", {
              phoneNumberId: c.whatsappPhone,
              token: c.whatsappToken,
              to,
              message: m.text,
            })
          : await callIntegration("email-send", {
              provider: c.emailProvider,
              to,
              subject:
                m.subject || `Message from ${c.stationName || "the station"}`,
              text: m.text,
              fromEmail: c.senderEmail || c.smtpUser,
              fromName: c.stationName,
              apiKey: c.emailApiKey,
              domain: c.emailDomain,
            });
    return r.success
      ? { ok: true }
      : { ok: false, error: r.error || "It was not accepted" };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** The link that opens the message, ready-written, in this phone's own app. */
export function messageLink(
  channel: Channel,
  m: Outgoing,
  country = "254",
): string {
  const text = encodeURIComponent(m.text);
  if (channel === "email")
    return `mailto:${m.to}?subject=${encodeURIComponent(m.subject || "")}&body=${text}`;
  const number = dialable(m.to, country);
  return channel === "sms"
    ? `sms:${number}?body=${text}`
    : `https://wa.me/${number.replace(/\D/g, "")}?text=${text}`;
}
export function openMessage(
  channel: Channel,
  m: Outgoing,
  country = "254",
): void {
  const url = messageLink(channel, m, country);
  if (channel === "whatsapp") window.open(url, "_blank", "noopener");
  else {
    const a = document.createElement("a");
    a.href = url;
    a.click();
  }
}

/** {name}, {balance}, {station} and {date} become the person's own. */
export const fillIn = (
  text: string,
  v: { name?: string; balance?: string; station?: string; date?: string },
): string =>
  text.replace(/\{(name|balance|station|date)\}/gi, (_, k: string) =>
    String(v[k.toLowerCase() as keyof typeof v] ?? ""),
  );

/** An SMS is charged per part: 160 plain letters, 70 with others. */
export function smsParts(text: string): { length: number; parts: number } {
  // eslint-disable-next-line no-control-regex
  const plain = /^[\x00-\x7F£¥èéùìòÇØøÅåÄÖÑÜäöñüà§¿¡]*$/.test(text);
  const [one, more] = plain ? [160, 153] : [70, 67];
  return {
    length: text.length,
    parts: !text.length
      ? 0
      : text.length <= one
        ? 1
        : Math.ceil(text.length / more),
  };
}
