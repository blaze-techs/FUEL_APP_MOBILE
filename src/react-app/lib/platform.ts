/**
 * What the founder set for everybody: messages, and pages that are off. Asked
 * when the app opens and every few minutes. Without an answer the app goes on
 * with what it last knew.
 */
import { useSyncExternalStore } from "react";
import { isWindowVisible } from "@/react-app/lib/visibility";
import { ALWAYS_ON, type Notice } from "@/react-app/lib/plans";

export interface Platform {
  notices: Notice[];
  maintenance: { text: string; until: string } | null;
  hidden: string[];
}
const KEY = "fuelpro_platform_v1";
const NONE: Platform = { notices: [], maintenance: null, hidden: [] };
const whole = (d: any): Platform => ({
  notices: Array.isArray(d?.notices) ? d.notices : [],
  maintenance: d?.maintenance || null,
  hidden: Array.isArray(d?.hidden)
    ? d.hidden.filter((x: string) => !ALWAYS_ON.includes(x))
    : [],
});

let now: Platform = NONE;
try {
  now = whole(JSON.parse(localStorage.getItem(KEY) || "{}"));
} catch {
  /* nothing kept */
}
const listeners = new Set<() => void>();
let started = false;

export async function readPlatform(): Promise<void> {
  try {
    const res = await fetch("/api/platform");
    const d = await res.json();
    if (!res.ok || !d?.success) return;
    const next = whole(d);
    if (JSON.stringify(next) === JSON.stringify(now)) return;
    now = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(now));
    } catch {
      /* full: it is asked again next time */
    }
    listeners.forEach((l) => l());
  } catch {
    /* offline */
  }
}
function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  void readPlatform();
  setInterval(() => isWindowVisible() && void readPlatform(), 5 * 60_000);
}
const subscribe = (l: () => void) => {
  start();
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const usePlatform = () =>
  useSyncExternalStore(
    subscribe,
    () => now,
    () => NONE,
  );

let told = 0;
/** One error of the app for the founder's list. Never more than 10 a visit. */
export function tellError(message: string, stack?: string | null): void {
  // Broken connections and add-ons of the browser are not faults of the app.
  if (
    told >= 10 ||
    !import.meta.env.PROD ||
    !navigator.onLine ||
    /extension:\/\//.test(stack || "") ||
    /^(Failed to fetch|Load failed|NetworkError|Script error|ResizeObserver|AbortError|The operation was aborted)/i.test(
      message,
    )
  )
    return;
  told++;
  const body = JSON.stringify({
    action: "error",
    message: message.slice(0, 400),
    stack: (stack || "").slice(0, 1500),
    page: location.hash.split("?")[0].slice(0, 120),
    version: document.documentElement.dataset.version || "",
    device: navigator.userAgent.slice(0, 160),
  });
  void fetch("/api/platform", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}
