/** Runs the station's rules and webhooks while the app is open. See `lib/rules`. */
import { useEffect, useRef } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import type { Activity } from "@/react-app/lib/activity-log";
import cloudStorageService from "@/react-app/lib/cloud-storage-service";
import { missingFor, NO_COMM_CONFIG, sendBy } from "@/react-app/lib/messaging";
import { alertText } from "@/react-app/lib/open-alerts";
import {
  dueDay,
  fill,
  matches,
  readRules,
  RULES_KEY,
  RUNS_KEY,
  tooMany,
  type Rule,
  type Run,
  type Words,
} from "@/react-app/lib/rules";
import {
  deliver,
  HOOKS_KEY,
  messageOf,
  readHooks,
  wants,
} from "@/react-app/lib/web-events";

interface Station {
  id: string;
  name: string;
}
const runsOf = async (stationId: string): Promise<Run[]> => {
  const r = await cloudStorageService
    .get<Run[]>(RUNS_KEY, stationId)
    .catch(() => null);
  return Array.isArray(r) ? r : [];
};

/** Does what a rule says, and writes down how it went. */
export async function runRule(
  rule: Rule,
  station: Station,
  a: Activity | null,
  day?: string,
): Promise<Run> {
  const d = new Date();
  const words: Words = {
    station: station.name,
    what: a?.what || "",
    details: a?.details || "",
    who: a?.by || "",
    date: d.toLocaleDateString(),
    time: d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    alerts: alertText(),
  };
  const run: Run = {
    id: crypto.randomUUID(),
    ruleId: rule.id,
    name: rule.name,
    at: d.toISOString(),
    ok: true,
    text: "",
    ...(day && { day }),
  };
  const before = await runsOf(station.id);
  // Written first: a second device that looks now must see that it ran.
  if (day)
    await cloudStorageService.set(RUNS_KEY, [run, ...before], station.id);
  try {
    if (rule.then.kind === "show") {
      run.text = fill(rule.then.text, words);
      window.dispatchEvent(
        new CustomEvent("automation:notify", {
          detail: { title: rule.name, message: run.text },
        }),
      );
      if (
        document.hidden &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      )
        new Notification(rule.name, { body: run.text });
    } else if (rule.then.kind === "send") {
      const text = fill(rule.then.text, words);
      const config = await cloudStorageService.get<object>(
        "comm_integration_config",
        station.id,
      );
      const comm = { ...NO_COMM_CONFIG, ...(config || {}) };
      const missing = missingFor(comm, rule.then.channel);
      const sent = missing.length
        ? { ok: false, error: missing.join(", ") }
        : await sendBy(comm, rule.then.channel, {
            to: rule.then.to,
            text,
            subject: rule.name,
          });
      run.ok = sent.ok;
      run.text = sent.ok
        ? `Sent to ${rule.then.to}: ${text}`
        : `Not sent to ${rule.then.to}: ${sent.error}`;
    } else {
      const id = rule.then.hookId;
      const hook = readHooks(
        await cloudStorageService.get(HOOKS_KEY, station.id),
      ).find((h) => h.id === id);
      if (!hook) throw new Error("The webhook was deleted.");
      run.ok = await deliver(
        hook,
        {
          ...messageOf(station.name, a ? [a] : []),
          ...(!a && { event: "time", summary: rule.name }),
          rule: rule.name,
          ...(!a && { alerts: words.alerts }),
        },
        station.id,
        "rule",
      );
      run.text = run.ok
        ? `Sent to ${hook.name}`
        : `${hook.name} did not answer`;
    }
  } catch (e) {
    run.ok = false;
    run.text = (e as Error).message || "It did not work.";
  }
  const now = (await runsOf(station.id)).filter((x) => x.id !== run.id);
  await cloudStorageService
    .set(RUNS_KEY, [run, ...now].slice(0, 300), station.id)
    .catch(() => null);
  return run;
}

export function useStationRules() {
  const { currentStation, stations } = useStations();
  const stationId = currentStation?.id;
  const { data: rules } = useCloudKV<Rule[]>(RULES_KEY, stationId, []);
  const { data: hooks } = useCloudKV<unknown[]>(HOOKS_KEY, stationId, []);
  const now = useRef({ rules, hooks, stations });
  now.current = { rules, hooks, stations };

  useEffect(() => {
    if (!stationId) return;
    const station: Station = {
      id: stationId,
      name: now.current.stations?.find((s) => s.id === stationId)?.name || "",
    };
    // One after the other: each run is added to the same list.
    let turn: Promise<unknown> = Promise.resolve();
    const onChange = (e: Event) => {
      const { stationId: at, items } = (e as CustomEvent).detail as {
        stationId: string;
        items: Activity[];
      };
      if (at !== stationId) return;
      for (const hook of readHooks(now.current.hooks)) {
        const mine = items.filter((a) => wants(hook, a));
        if (mine.length)
          void deliver(hook, messageOf(station.name, mine), stationId);
      }
      for (const rule of readRules(now.current.rules))
        for (const a of items.filter((x) => matches(rule, x)).slice(0, 5))
          turn = turn
            .then(async () => {
              if (!tooMany(rule, await runsOf(stationId)))
                await runRule(rule, station, a);
            })
            .catch(() => null);
    };
    const look = () => {
      if (!navigator.onLine) return;
      const timed = readRules(now.current.rules).filter(
        (r) => r.on && r.when.kind === "time",
      );
      if (!timed.length) return;
      turn = turn
        .then(async () => {
          for (const rule of timed) {
            if (!dueDay(rule, [])) continue;
            // From the cloud, not from this device's copy.
            const runs = await cloudStorageService.getStationAuthoritative<
              Run[]
            >(RUNS_KEY, stationId);
            const day = dueDay(rule, Array.isArray(runs) ? runs : []);
            if (day) await runRule(rule, station, null, day);
          }
        })
        .catch(() => null);
    };
    window.addEventListener("fuelpro:activity", onChange);
    // The bell needs a moment to work out what is open.
    const first = setTimeout(look, 20_000);
    const t = setInterval(look, 60_000);
    return () => {
      window.removeEventListener("fuelpro:activity", onChange);
      clearTimeout(first);
      clearInterval(t);
    };
  }, [stationId]);
}
