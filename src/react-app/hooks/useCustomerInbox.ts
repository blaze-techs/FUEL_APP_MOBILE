/** What customers sent from their pages, the same list on every screen. */
import { useEffect, useSyncExternalStore } from "react";
import {
  CHANGED,
  customerUploads,
  readUpload,
  type CustomerUpload,
} from "@/react-app/lib/customer-uploads";
import { toastInfo } from "@/react-app/lib/toast";
import { isWindowVisible } from "@/react-app/lib/visibility";

interface Inbox {
  stationId?: string;
  list: CustomerUpload[];
  loaded: boolean;
}
const NOTHING: Inbox = { list: [], loaded: false };
let inbox: Inbox = NOTHING;
const hearing = new Set<() => void>();
const put = (next: Inbox) => {
  inbox = next;
  hearing.forEach((f) => f());
};
const hear = (f: () => void) => {
  hearing.add(f);
  return () => void hearing.delete(f);
};

export function useCustomerInbox(stationId: string | undefined): Inbox {
  const now = useSyncExternalStore(
    hear,
    () => inbox,
    () => NOTHING,
  );
  return now.stationId === stationId ? now : NOTHING;
}

const OPEN = "fuelpro:open-customer-paper";
export const openCustomerPaper = (id: string) =>
  window.dispatchEvent(new CustomEvent(OPEN, { detail: id }));
export function onOpenCustomerPaper(cb: (id: string) => void): () => void {
  const on = (e: Event) => cb((e as CustomEvent<string>).detail);
  window.addEventListener(OPEN, on);
  return () => window.removeEventListener(OPEN, on);
}

const LOOK_MS = 60_000;

/** Looks for new papers and reads each one once. Used in one place. */
export function useCustomerInboxWatch(
  stationId: string | undefined,
  signedIn: boolean,
): void {
  useEffect(() => {
    put({ stationId, list: [], loaded: false });
    if (!stationId || !signedIn) return;
    let on = true;
    let busy = false;
    const look = async () => {
      if (!on || busy || !isWindowVisible()) return;
      busy = true;
      try {
        const before = inbox;
        const list = await customerUploads(stationId);
        if (!on) return;
        put({ stationId, list, loaded: true });
        if (before.loaded) {
          const known = new Set(before.list.map((u) => u.id));
          const fresh = list.filter((u) => !known.has(u.id));
          if (fresh.length)
            toastInfo(
              fresh.length === 1
                ? `${fresh[0].customerName} sent you a paper. See the bell.`
                : `${fresh.length} papers came from customers. See the bell.`,
            );
        }
        for (const u of list) {
          if (!on) return;
          if (u.status === "new" && u.path && !u.found)
            await readUpload(u, stationId).catch(() => {});
        }
      } catch {
        /* offline: the next look tries again */
      } finally {
        busy = false;
      }
    };
    const changed = (e: Event) => {
      const u = (e as CustomEvent<CustomerUpload | undefined>).detail;
      if (u)
        put({
          ...inbox,
          list: inbox.list.map((x) => (x.id === u.id ? u : x)),
        });
      else void look();
    };
    void look();
    const id = window.setInterval(look, LOOK_MS);
    window.addEventListener(CHANGED, changed);
    document.addEventListener("visibilitychange", look);
    return () => {
      on = false;
      window.clearInterval(id);
      window.removeEventListener(CHANGED, changed);
      document.removeEventListener("visibilitychange", look);
    };
  }, [stationId, signedIn]);
}
