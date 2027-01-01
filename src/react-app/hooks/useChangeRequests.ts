/** Requests from other pages, the same list on every screen of the main app. */
import { useEffect, useSyncExternalStore } from "react";
import {
  CHANGED,
  changeRequests,
  clearOld,
} from "@/react-app/lib/change-requests";
import type { ChangeRequest } from "@/react-app/lib/change-kinds";
import { isWindowVisible } from "@/react-app/lib/visibility";

interface Box {
  stationId?: string;
  list: ChangeRequest[];
  loaded: boolean;
}
const NOTHING: Box = { list: [], loaded: false };
let box: Box = NOTHING;
const hearing = new Set<() => void>();
const put = (next: Box) => {
  box = next;
  hearing.forEach((f) => f());
};
const hear = (f: () => void) => {
  hearing.add(f);
  return () => void hearing.delete(f);
};

export function useChangeRequests(stationId: string | undefined): Box {
  const now = useSyncExternalStore(
    hear,
    () => box,
    () => NOTHING,
  );
  return now.stationId === stationId ? now : NOTHING;
}

/** They run out, so they are looked for more often than other things. */
const LOOK_MS = 15_000;

/** Used in one place. */
export function useChangeRequestWatch(
  stationId: string | undefined,
  owner: boolean,
): void {
  useEffect(() => {
    put({ stationId, list: [], loaded: false });
    if (!stationId || !owner) return;
    let on = true;
    let busy = false;
    let first = true;
    const look = async () => {
      if (!on || busy || !isWindowVisible()) return;
      busy = true;
      try {
        const list = await changeRequests(stationId);
        if (!on) return;
        put({ stationId, list, loaded: true });
        if (first) void clearOld(list, stationId);
        first = false;
      } catch {
        /* without a connection nothing can be approved either */
      } finally {
        busy = false;
      }
    };
    const answered = (e: Event) => {
      const r = (e as CustomEvent<ChangeRequest>).detail;
      if (on && r)
        put({ ...box, list: box.list.map((x) => (x.id === r.id ? r : x)) });
    };
    void look();
    const t = setInterval(look, LOOK_MS);
    const now = () => void look();
    window.addEventListener(CHANGED, answered);
    window.addEventListener("focus", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      on = false;
      clearInterval(t);
      window.removeEventListener(CHANGED, answered);
      window.removeEventListener("focus", now);
      document.removeEventListener("visibilitychange", now);
    };
  }, [stationId, owner]);
}
