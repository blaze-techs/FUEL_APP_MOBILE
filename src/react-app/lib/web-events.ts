/**
 * Sends what happens at the station to the owner's own systems (webhooks).
 *
 * Every record that changes here is described by `activity-log`. That list is
 * what other systems get, so a webhook can follow any part of the app. Names of
 * staff and amounts of pay are never in it.
 */
import { KINDS, PARTS, type Activity } from "@/react-app/lib/activity-log";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { fireWebhook } from "@/react-app/lib/integrations-client";

export const HOOKS_KEY = "integration_webhooks";
export const DELIVERY_KEY = "integration_deliveries";
export interface Hook {
  id: string;
  name: string;
  url: string;
  secret: string;
  /** Tabs to follow. Empty means all of them. */
  tabs: string[];
  active: boolean;
  created?: string;
}
export interface Delivery {
  id: string;
  at: string;
  kind: "webhook" | "test" | "rule";
  name: string;
  ok: boolean;
  text: string;
  hookId?: string;
  /** Kept when it failed, to send it again. */
  payload?: Record<string, unknown>;
}

/** The parts of the app that can be followed: tab id and its name. */
export const FOLLOWABLE: Array<[string, string]> = [
  ...[...Object.values(KINDS), ...Object.values(PARTS)]
    // The first name of a tab is the one in the menu.
    .reduce(
      (m, k) => (m.has(k.tab) ? m : m.set(k.tab, k.area)),
      new Map<string, string>(),
    ),
].sort((a, b) => a[1].localeCompare(b[1]));

/** What is wrong with an address, or nothing. */
export function badAddress(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return "That is not a web address.";
  }
  if (u.protocol !== "https:") return "The address must start with https://";
  if (
    /^(localhost|.*\.local|.*\.internal)$|^(127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^\[/i.test(
      u.hostname,
    )
  )
    return "This address is only known inside your own network.";
  return null;
}

/** Older versions saved hooks in another shape, and never sent them. */
export function readHooks(v: unknown): Hook[] {
  return (Array.isArray(v) ? v : [])
    .filter((h) => h && h.id && h.url)
    .map((h) => ({
      id: String(h.id),
      name: String(h.name || "Webhook"),
      url: String(h.url),
      secret: String(h.secret || ""),
      tabs: Array.isArray(h.tabs) ? h.tabs.map(String) : [],
      active: !!h.active && Array.isArray(h.tabs),
      created: h.created,
    }));
}
export const wants = (h: Hook, a: Pick<Activity, "tab">) =>
  h.active && (!h.tabs.length || h.tabs.includes(a.tab));

export async function noteDelivery(
  stationId: string | undefined,
  d: Omit<Delivery, "id" | "at">,
): Promise<void> {
  const now = await cloudStorageService
    .get<Delivery[]>(DELIVERY_KEY, stationId)
    .catch(() => null);
  const one: Delivery = {
    ...d,
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
  };
  await cloudStorageService
    .set(
      DELIVERY_KEY,
      [one, ...(Array.isArray(now) ? now : [])].slice(0, 200),
      stationId,
    )
    .catch(() => null);
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Sends to one hook, up to three times, and writes down how it went. */
export async function deliver(
  hook: Hook,
  payload: Record<string, unknown>,
  stationId: string | undefined,
  kind: Delivery["kind"] = "webhook",
  waits = [2_000, 10_000],
): Promise<boolean> {
  let error = "";
  for (let i = 0; ; i++) {
    const r = await fireWebhook(
      hook.url,
      String(payload.event || "change"),
      payload,
      hook.secret || undefined,
    ).catch((e) => ({ success: false, error: (e as Error).message }));
    if (r.success) {
      await noteDelivery(stationId, {
        kind,
        name: hook.name,
        ok: true,
        hookId: hook.id,
        text: `${payload.summary || payload.event}`,
      });
      return true;
    }
    error = r.error || "No answer";
    if (i >= waits.length || kind === "test") break;
    await pause(waits[i]);
  }
  await noteDelivery(stationId, {
    kind,
    name: hook.name,
    ok: false,
    hookId: hook.id,
    text: `${payload.summary || payload.event}: ${error}`,
    payload,
  });
  return false;
}

/** Everything that changed together goes out in one message. */
export function messageOf(
  stationName: string,
  items: Activity[],
): Record<string, unknown> {
  const one = (a: Activity) => `${a.what} ${a.action}`;
  return {
    event:
      items.length === 1 ? `${items[0].tab}.${items[0].action}` : "changes",
    station: stationName,
    summary:
      items.length === 1
        ? one(items[0])
        : `${items.length} changes: ${items.slice(0, 3).map(one).join(", ")}`,
    changes: items.map(({ tab, area, action, what, details, at, by }) => ({
      tab,
      area,
      action,
      what,
      ...(details && { details }),
      at,
      by,
    })),
  };
}
