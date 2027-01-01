/**
 * The phone of the Call Center.
 *
 * Two lines, both real:
 *  - "this phone": the number is handed to the phone itself, which calls from
 *    its own SIM. On a computer this opens Phone Link, or whatever is set up
 *    for calls there.
 *  - "internet line": a SIP account from a phone company or an office
 *    exchange. Calls go through the microphone and speaker of this device,
 *    come in on any tab, and use the number that the account is registered to.
 *
 * It lives outside React so that a call goes on when another tab is opened.
 */
import { useSyncExternalStore } from "react";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";

export type CallOutcome =
  "resolved" | "follow-up" | "voicemail" | "abandoned" | "not-set";
export interface CallRecord {
  id: string;
  contactName: string;
  phone: string;
  direction: "inbound" | "outbound";
  status: "ringing" | "in-progress" | "completed" | "missed" | "failed";
  outcome: CallOutcome;
  durationSec: number;
  agent: string;
  notes: string;
  queueName: string;
  startedAt: string;
  stationId: string;
  /** Which line it went through. */
  line?: "phone" | "internet";
}
export const CALLS_KEY = "call_center_calls";

export interface PhoneLine {
  /** wss://... */
  server: string;
  user: string;
  password: string;
  /** Left empty, the server's own name is used. */
  domain: string;
  /** What others see, and what the station calls this line. */
  number: string;
  name: string;
  /** Optional relay, for networks that block calls. */
  turn?: string;
  turnUser?: string;
  turnPassword?: string;
  on: boolean;
}
export const NO_LINE: PhoneLine = {
  server: "",
  user: "",
  password: "",
  domain: "",
  number: "",
  name: "",
  on: false,
};
/** On this device only: every worker has their own extension. */
const LINE_KEY = "fuelpro_phone_line";
export function readLine(): PhoneLine {
  try {
    return {
      ...NO_LINE,
      ...JSON.parse(localStorage.getItem(LINE_KEY) || "{}"),
    };
  } catch {
    return NO_LINE;
  }
}

export interface LiveCall {
  id: string;
  name: string;
  phone: string;
  direction: "inbound" | "outbound";
  state: "ringing" | "calling" | "talking" | "held";
  since: number;
  /** When it was answered. */
  answered: number | null;
  muted: boolean;
}
export interface PhoneState {
  line: "off" | "connecting" | "ready" | "failed";
  problem: string;
  call: LiveCall | null;
  /** A call that this phone's own SIM made and that was not written down yet. */
  ask: { id: string; name: string; phone: string; at: number } | null;
  /** The last finished call, for a note about it. */
  last: CallRecord | null;
}
let state: PhoneState = {
  line: "off",
  problem: "",
  call: null,
  ask: null,
  last: null,
};
const watching = new Set<() => void>();
const set = (d: Partial<PhoneState>) => {
  state = { ...state, ...d };
  watching.forEach((w) => w());
};
const subscribe = (w: () => void) => {
  watching.add(w);
  return () => void watching.delete(w);
};
export const phoneState = () => state;
export const usePhone = (): PhoneState =>
  useSyncExternalStore(subscribe, phoneState, phoneState);

/** Digits only, with the country code when the number has none. */
export function dialable(raw: string, countryCode = "254"): string {
  const s = String(raw || "").trim();
  const plus = s.startsWith("+") || s.startsWith("00");
  let d = s.replace(/[^\d*#]/g, "");
  if (s.startsWith("00")) d = d.slice(2);
  if (/[*#]/.test(d)) return d;
  if (plus) return `+${d}`;
  if (countryCode && d.startsWith(countryCode) && d.length >= 11)
    return `+${d}`;
  if (countryCode && d.startsWith("0") && d.length >= 9 && d.length <= 11)
    return `+${countryCode}${d.slice(1)}`;
  if (countryCode === "254" && /^[17]\d{8}$/.test(d)) return `+254${d}`;
  // Short codes, extensions and emergency numbers stay as they are.
  return d;
}
export const sameNumber = (a: string, b: string) => {
  const x = a.replace(/\D/g, "");
  const y = b.replace(/\D/g, "");
  return x.length >= 7 && y.length >= 7
    ? x.slice(-9) === y.slice(-9)
    : !!x && x === y;
};

/** Who is calling, for what the log and the screen show. */
let who = { stationId: "", agent: "", country: "254" };
let nameFor: (phone: string) => string = () => "";
export function phoneContext(d: {
  stationId?: string;
  agent?: string;
  country?: string;
  nameFor?: (phone: string) => string;
}): void {
  who = {
    stationId: d.stationId ?? who.stationId,
    agent: d.agent ?? who.agent,
    country: d.country ?? who.country,
  };
  if (d.nameFor) nameFor = d.nameFor;
}

export const callId = () =>
  `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/** Adds a call to the station's log, or changes the one with its id. */
export async function logCall(
  c: Partial<CallRecord> & { id: string },
): Promise<void> {
  const stationId = who.stationId || undefined;
  const now = await cloudStorageService
    .get<CallRecord[]>(CALLS_KEY, stationId)
    .catch(() => null);
  const list = Array.isArray(now) ? now : [];
  const old = list.find((x) => x?.id === c.id);
  const full: CallRecord = {
    contactName: "",
    phone: "",
    direction: "outbound",
    status: "completed",
    outcome: "not-set",
    durationSec: 0,
    agent: who.agent,
    notes: "",
    queueName: "",
    startedAt: new Date().toISOString(),
    stationId: who.stationId || "default",
    ...old,
    ...c,
  };
  await cloudStorageService.set(
    CALLS_KEY,
    old ? list.map((x) => (x?.id === c.id ? full : x)) : [full, ...list],
    stationId,
  );
}

// ---- This phone's own line -------------------------------------------------

export function callWithThisPhone(phone: string, name = ""): void {
  const number = dialable(phone, who.country);
  if (!number) return;
  const ask = {
    id: callId(),
    name: name || nameFor(number),
    phone: number,
    at: Date.now(),
  };
  set({ ask });
  const a = document.createElement("a");
  a.href = `tel:${number.replace(/#/g, "%23")}`;
  a.click();
}
export const answerAsk = () => set({ ask: null });
export const clearLast = () => set({ last: null });

// ---- Sounds ----------------------------------------------------------------

let audio: AudioContext | null = null;
let ringing: ReturnType<typeof setInterval> | null = null;
function tone(freqs: number[], ms: number, volume = 0.08): void {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const gain = audio.createGain();
    gain.gain.value = volume;
    gain.connect(audio.destination);
    for (const f of freqs) {
      const o = audio.createOscillator();
      o.frequency.value = f;
      o.connect(gain);
      o.start();
      o.stop(audio.currentTime + ms / 1000);
    }
  } catch {
    /* a device without sound still calls */
  }
}
const ROWS = [697, 770, 852, 941];
const COLS = [1209, 1336, 1477];
export function keySound(key: string): void {
  const at = "123456789*0#".indexOf(key);
  if (at >= 0) tone([ROWS[Math.floor(at / 3)], COLS[at % 3]], 110);
}
function ring(on: "in" | "out" | null): void {
  if (ringing) clearInterval(ringing);
  ringing = null;
  if (!on) return navigator.vibrate?.(0) as unknown as void;
  const once = () => {
    tone(on === "in" ? [440, 480] : [425], on === "in" ? 1200 : 900, 0.06);
    if (on === "in") navigator.vibrate?.([600, 300, 600]);
  };
  once();
  ringing = setInterval(once, on === "in" ? 3000 : 4000);
}

// ---- Internet line ---------------------------------------------------------

let ua: any = null;
let session: any = null;
let hungUp = false;
let speaker: HTMLAudioElement | null = null;

const hostOf = (server: string) => {
  try {
    return new URL(server).hostname;
  } catch {
    return "";
  }
};
/** What is missing or wrong in a line, in plain words. */
export function lineProblem(l: PhoneLine): string {
  if (!/^wss?:\/\/.+/.test(l.server.trim()))
    return "The server address starts with wss://.";
  if (
    /^ws:/.test(l.server.trim()) &&
    !/^(localhost|127\.0\.0\.1)$/.test(hostOf(l.server.trim()))
  )
    return "Use the wss:// address, which is protected.";
  if (!l.user.trim()) return "Enter the user name or extension.";
  if (!l.password) return "Enter the password of the line.";
  return "";
}

export async function saveLine(l: PhoneLine): Promise<void> {
  const clean = {
    ...l,
    server: l.server.trim(),
    user: l.user.trim(),
    domain: l.domain.trim(),
    number: l.number.trim(),
  };
  localStorage.setItem(LINE_KEY, JSON.stringify(clean));
  await connectLine();
}

/** Registers the line of this device. Does nothing when it has none. */
export async function connectLine(): Promise<void> {
  const l = readLine();
  const old = ua;
  ua = null;
  old?.stop();
  if (!l.on) return set({ line: "off", problem: "" });
  const wrong = lineProblem(l);
  if (wrong) return set({ line: "failed", problem: wrong });
  set({ line: "connecting", problem: "" });
  let phone: any;
  try {
    const JsSIP = (await import("jssip")).default;
    phone = new JsSIP.UA({
      sockets: [new JsSIP.WebSocketInterface(l.server)],
      uri: `sip:${l.user}@${l.domain || hostOf(l.server)}`,
      password: l.password,
      display_name: l.name || l.number || undefined,
      session_timers: false,
      user_agent: "FuelPro",
    });
  } catch (e) {
    return set({
      line: "failed",
      problem: `The line's details are not right: ${(e as Error).message}`,
    });
  }
  ua = phone;
  const mine = (fn: (e: any) => void) => (e: any) => {
    if (ua === phone) fn(e);
  };
  phone.on(
    "registered",
    mine(() => set({ line: "ready", problem: "" })),
  );
  phone.on(
    "registrationFailed",
    mine((e) =>
      set({
        line: "failed",
        problem: /40[137]|Auth|Reject/i.test(
          `${e?.response?.status_code || ""} ${e?.cause || ""}`,
        )
          ? "The phone company refused the user name or password."
          : `The line could not be registered: ${e?.cause || "no answer"}.`,
      }),
    ),
  );
  phone.on(
    "disconnected",
    mine(() =>
      set({
        line: "connecting",
        problem: "No connection to the phone company. Trying again.",
      }),
    ),
  );
  phone.on(
    "newRTCSession",
    mine((e) => {
      if (e.originator === "local") return;
      // Busy: one call at a time.
      if (session) return e.session.terminate({ status_code: 486 });
      const phoneNo = e.request?.from?.uri?.user || "";
      const name = nameFor(phoneNo) || e.request?.from?.display_name || phoneNo;
      follow(e.session, {
        id: callId(),
        name,
        phone: phoneNo,
        direction: "inbound",
        state: "ringing",
        since: Date.now(),
        answered: null,
        muted: false,
      });
      ring("in");
      try {
        if (document.hidden && Notification.permission === "granted")
          new Notification("Incoming call", {
            body: name,
            tag: "fuelpro-call",
          });
      } catch {
        /* phones only allow this from a service worker */
      }
    }),
  );
  phone.start();
}

const rtc = () => {
  const l = readLine();
  return {
    mediaConstraints: { audio: true, video: false },
    pcConfig: {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        ...(l.turn
          ? [
              {
                urls: l.turn,
                username: l.turnUser || "",
                credential: l.turnPassword || "",
              },
            ]
          : []),
      ],
    },
  };
};

function hear(pc: RTCPeerConnection): void {
  pc.addEventListener("track", (e) => {
    speaker ??= new Audio();
    speaker.autoplay = true;
    speaker.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    void speaker.play().catch(() => {});
  });
}

function follow(s: any, call: LiveCall): void {
  session = s;
  hungUp = false;
  set({ call, last: null });
  const change = (d: Partial<LiveCall>) => {
    if (session === s && state.call) set({ call: { ...state.call, ...d } });
  };
  if (s.connection) hear(s.connection);
  s.on("peerconnection", (e: any) => hear(e.peerconnection));
  s.on("accepted", () => {
    ring(null);
    change({ state: "talking", answered: Date.now() });
  });
  s.on("hold", () => change({ state: "held" }));
  s.on("unhold", () => change({ state: "talking" }));
  s.on("muted", () => change({ muted: true }));
  s.on("unmuted", () => change({ muted: false }));
  const over = (e: any, failed: boolean) => {
    if (session !== s) return;
    session = null;
    ring(null);
    const c = state.call!;
    const missed = c.direction === "inbound" && !c.answered && !hungUp;
    const cause = String(e?.cause || "");
    const record: CallRecord = {
      id: c.id,
      contactName: c.name === c.phone ? "" : c.name,
      phone: c.phone,
      direction: c.direction,
      status: c.answered
        ? "completed"
        : c.direction === "inbound"
          ? "missed"
          : "failed",
      outcome: "not-set",
      durationSec: c.answered
        ? Math.round((Date.now() - c.answered) / 1000)
        : 0,
      agent: who.agent,
      notes: "",
      queueName: "",
      startedAt: new Date(c.since).toISOString(),
      stationId: who.stationId || "default",
      line: "internet",
    };
    void logCall(record).catch(() => {});
    set({
      call: null,
      last: record,
      problem: !failed || hungUp || missed ? "" : whyFailed(cause),
    });
  };
  s.on("ended", (e: any) => over(e, false));
  s.on("failed", (e: any) => over(e, true));
}

const whyFailed = (cause: string) =>
  /User Denied/i.test(cause)
    ? "The microphone is not allowed. Allow it for this site, then call again."
    : /Busy/i.test(cause)
      ? "The line is busy."
      : /Not Found|Address Incomplete/i.test(cause)
        ? "That number does not exist."
        : /No Answer|Canceled|Unavailable/i.test(cause)
          ? "Nobody answered."
          : /Rejected/i.test(cause)
            ? "The call was refused."
            : `The call did not go through: ${cause || "no reason given"}.`;

export function callWithLine(phone: string, name = ""): string {
  const number = dialable(phone, who.country);
  if (!number) return "Enter a number.";
  if (session) return "End the call you are on first.";
  if (!ua || state.line !== "ready") return "The internet line is not ready.";
  if (number.replace(/\D/g, "") === readLine().user.replace(/\D/g, ""))
    return "That is this line's own number.";
  const l = readLine();
  try {
    const s = ua.call(
      `sip:${encodeURIComponent(number).replace(/%2B/g, "+")}@${l.domain || hostOf(l.server)}`,
      rtc(),
    );
    follow(s, {
      id: callId(),
      name: name || nameFor(number) || number,
      phone: number,
      direction: "outbound",
      state: "calling",
      since: Date.now(),
      answered: null,
      muted: false,
    });
    ring("out");
    return "";
  } catch (e) {
    session = null;
    ring(null);
    return (e as Error).message;
  }
}
export const answerCall = () => {
  ring(null);
  session?.answer(rtc());
};
export function hangUp(): void {
  hungUp = true;
  try {
    session?.terminate();
  } catch {
    session = null;
    ring(null);
    set({ call: null });
  }
}
export const toggleMute = () =>
  session?.isMuted().audio ? session.unmute() : session?.mute();
export const toggleHold = () =>
  session?.isOnHold().local ? session.unhold() : session?.hold();
export function sendKey(key: string): void {
  keySound(key);
  if (state.call?.answered) session?.sendDTMF(key);
}
export function transferTo(phone: string): void {
  const number = dialable(phone, who.country);
  const l = readLine();
  if (number && session)
    session.refer(`sip:${number}@${l.domain || hostOf(l.server)}`);
}
