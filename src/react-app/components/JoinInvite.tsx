/* Opened from an invitation: joins the station once the person is logged in.
 * The link only opened the app before, and nothing said what to do next. */
import { useEffect, useState } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import {
  acceptInvite,
  checkPendingInvite,
} from "@/react-app/lib/station-share-service";

const token = () => {
  try {
    return new URLSearchParams(window.location.search).get("invite") || "";
  } catch {
    return "";
  }
};
const leave = (reload: boolean) => {
  const url = new URL(window.location.href);
  url.searchParams.delete("invite");
  window.history.replaceState(null, "", url);
  if (reload) window.location.reload();
};

export default function JoinInvite() {
  const { user, syncBindingsFromCloud } = useAuth();
  const [invite] = useState(token);
  const [state, setState] = useState<"ask" | "busy" | "gone" | "closed">(
    invite ? "ask" : "closed",
  );
  const [error, setError] = useState("");
  const email = user?.email;
  useEffect(() => {
    if (!invite || !email) return;
    let off = false;
    void checkPendingInvite().then((found) => {
      if (!off) setState(found ? "ask" : "gone");
    });
    return () => {
      off = true;
    };
  }, [invite, email]);
  if (state === "closed" || !user) return null;
  const join = async () => {
    setState("busy");
    const r = await acceptInvite(invite);
    if (!r.success) {
      setError(r.error || "It did not work. Try again.");
      return setState("ask");
    }
    if (r.stationId)
      try {
        localStorage.setItem(
          "fuelpro_current_station_v3",
          JSON.stringify(r.stationId),
        );
      } catch {
        /* it can be chosen in the station list */
      }
    await syncBindingsFromCloud().catch(() => {});
    leave(true);
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Invitation"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4"
    >
      <div className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 text-gray-900 shadow-2xl dark:bg-gray-800 dark:text-white">
        <h2 className="text-lg font-semibold">
          {state === "gone"
            ? "This invitation is not for you"
            : "Join the station"}
        </h2>
        <p className="text-sm">
          {state === "gone"
            ? `It was used already, it ran out, or it was sent to another email than ${email}. Log in with the email that it was sent to, or ask for a new one.`
            : `You were invited as ${email}.`}
        </p>
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              leave(false);
              setState("closed");
            }}
          >
            {state === "gone" ? "Close" : "Not now"}
          </button>
          {state !== "gone" && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={state === "busy"}
              onClick={() => void join()}
            >
              {state === "busy" ? "Joining" : "Join"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
