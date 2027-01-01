/* The call that is going on, or that comes in, above every tab. */
import {
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneOff,
  Play,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import {
  personWith,
  usePeople,
  type Person,
} from "@/react-app/hooks/usePeople";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";
import {
  answerCall,
  connectLine,
  hangUp,
  phoneContext,
  toggleHold,
  toggleMute,
  usePhone,
} from "@/react-app/lib/phone";
import { getRegionalConfig } from "@/react-app/config/regions";

export const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** Seconds since a moment, counting. */
export function useSeconds(from: number | null): number {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!from) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [from]);
  return from ? Math.max(0, (Date.now() - from) / 1000) : 0;
}

/** Tells the phone who is at it and whose number is whose. */
export function usePhoneContext(people: Person[]): void {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const now = useRef(people);
  now.current = people;
  useEffect(() => {
    phoneContext({
      stationId: currentStation?.id,
      agent: user?.name || user?.email || "",
      country: getRegionalConfig(
        currentStation?.country || "KE",
      ).phoneCode.replace(/\D/g, ""),
      nameFor: (phone) => personWith(now.current, phone)?.name || "",
    });
  }, [currentStation?.id, currentStation?.country, user?.name, user?.email]);
}

export default function PhoneBar({ onCallScreen }: { onCallScreen: boolean }) {
  const { line } = usePhone();
  useEffect(() => {
    void connectLine();
  }, []);
  // Without an internet line no call can come in, and nothing is loaded.
  return line === "off" ? null : <Bar onCallScreen={onCallScreen} />;
}

function Bar({ onCallScreen }: { onCallScreen: boolean }) {
  usePhoneContext(usePeople().people);
  const { call } = usePhone();
  const seconds = useSeconds(call?.answered ?? null);

  if (!call || (onCallScreen && call.answered)) return null;
  const incoming = call.direction === "inbound" && !call.answered;
  const round =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white";
  return (
    <div
      role="alertdialog"
      aria-label={
        incoming ? `Call from ${call.name}` : `Call with ${call.name}`
      }
      className="fixed inset-x-3 top-3 z-[90] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-gray-900 p-3 text-white shadow-2xl"
    >
      <button
        type="button"
        className="min-w-0 flex-1 text-left"
        onClick={() => navigateToTab("communication", { subTab: "calls" })}
      >
        <span className="flex items-center gap-2 text-xs text-gray-300">
          {incoming ? <PhoneIncoming size={14} /> : <Phone size={14} />}
          {incoming
            ? "Incoming call"
            : call.state === "calling"
              ? "Calling"
              : call.state === "held"
                ? "On hold"
                : clock(seconds)}
        </span>
        <span className="block truncate font-semibold">{call.name}</span>
        {call.name !== call.phone && (
          <span className="block truncate text-sm text-gray-300">
            {call.phone}
          </span>
        )}
      </button>
      {call.answered && (
        <>
          <button
            type="button"
            className={`${round} bg-gray-700`}
            aria-label={call.muted ? "Microphone on" : "Microphone off"}
            onClick={toggleMute}
          >
            {call.muted ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <button
            type="button"
            className={`${round} bg-gray-700`}
            aria-label={call.state === "held" ? "Go on" : "Put on hold"}
            onClick={toggleHold}
          >
            {call.state === "held" ? <Play size={18} /> : <Pause size={18} />}
          </button>
        </>
      )}
      {incoming && (
        <button
          type="button"
          className={`${round} bg-emerald-600`}
          aria-label="Answer"
          onClick={answerCall}
        >
          <Phone size={18} />
        </button>
      )}
      <button
        type="button"
        className={`${round} bg-red-600`}
        aria-label={incoming ? "Refuse" : "End call"}
        onClick={hangUp}
      >
        <PhoneOff size={18} />
      </button>
    </div>
  );
}
