/**
 * Signs out after some minutes without a touch, for a shared computer.
 * The choice is kept on the device: a manager's own phone may stay signed in.
 */
import { useEffect } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";

export const IDLE_KEY = "fuelpro_idle_minutes";
export function idleMinutes(): number {
  try {
    return Math.max(0, Number(localStorage.getItem(IDLE_KEY)) || 0);
  } catch {
    return 0;
  }
}
export function useIdleSignOut() {
  const { user, logout } = useAuth();
  useEffect(() => {
    if (!user) return;
    let last = Date.now();
    const touch = () => void (last = Date.now());
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) =>
      window.addEventListener(e, touch, { passive: true, capture: true }),
    );
    const t = setInterval(() => {
      const minutes = idleMinutes();
      if (!minutes || Date.now() - last < minutes * 60_000) return;
      // Signing out forgets changes that are waiting to be sent, and without a
      // connection nobody could sign in again.
      if (!navigator.onLine || cloudStorageService.hasOfflineWritesPending())
        return;
      last = Date.now();
      logout();
    }, 15_000);
    return () => {
      clearInterval(t);
      events.forEach((e) =>
        window.removeEventListener(e, touch, { capture: true }),
      );
    };
  }, [user, logout]);
}
