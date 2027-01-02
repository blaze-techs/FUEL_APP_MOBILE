/** Shown to somebody who is signed in while no station is open yet. It always
 * says where things stand, and always has a way on. */
import { useEffect, useState } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";

export default function StationWait({ onSetUp }: { onSetUp: () => void }) {
  const { user, logout } = useAuth();
  const { stationAnswer, isBackendSyncing, syncFromBackend } = useStations();
  const [long, setLong] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 10_000);
    const net = () => setOnline(navigator.onLine);
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
    };
  }, []);
  const none = stationAnswer === "ok";
  const title = none
    ? "No station in this account"
    : !online
      ? "You are offline"
      : stationAnswer === "failed"
        ? "The server cannot be reached"
        : long
          ? "This is taking longer than usual"
          : "Loading your station data";
  const words = none
    ? "Set up your station, or sign in with the account that has it."
    : !online
      ? "Your station opens by itself when the internet is back."
      : stationAnswer === "failed"
        ? "Your records are safe. The app tries again by itself every few seconds."
        : "";
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-900 p-4">
      <div className="w-full max-w-md text-center text-white" role="status">
        <div
          className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500 ${none ? "" : "animate-pulse"}`}
        >
          <span className="text-2xl font-bold text-slate-900">F</span>
        </div>
        <h2 className="text-xl font-bold">{title}</h2>
        {words && <p className="mt-2 text-sm text-slate-200">{words}</p>}
        {user?.email && (
          <p className="mt-2 text-sm text-slate-300">
            Signed in as {user.email}
          </p>
        )}
        {(none || long || !online || stationAnswer === "failed") && (
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {none && (
              <button
                type="button"
                className="rounded-lg bg-amber-500 px-4 py-2 font-semibold text-slate-900"
                onClick={onSetUp}
              >
                Set up my station
              </button>
            )}
            <button
              type="button"
              disabled={isBackendSyncing && !long}
              className="rounded-lg border border-slate-400 px-4 py-2 font-semibold disabled:opacity-60"
              onClick={() => void syncFromBackend()}
            >
              {isBackendSyncing ? "Trying" : none ? "Look again" : "Try again"}
            </button>
            <button
              type="button"
              className="rounded-lg px-4 py-2 font-semibold underline"
              onClick={() => void logout()}
            >
              Use another account
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
