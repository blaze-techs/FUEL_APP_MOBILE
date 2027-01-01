/**
 * Requests from Station Access and the partner pages, wherever you are in the
 * main app. Each has a clock: without an approval in time nothing changes.
 */
import { Check, Inbox, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useStations } from "@/react-app/context/StationContext";
import { useAuth } from "@/react-app/context/AuthContext";
import { useFuel } from "@/react-app/context/FuelContext";
import { useStationFuelTypes } from "@/react-app/hooks/useStationFuelTypes";
import {
  useChangeRequests,
  useChangeRequestWatch,
} from "@/react-app/hooks/useChangeRequests";
import {
  CHANGE_RULES,
  statusOf,
  type ChangeRequest,
} from "@/react-app/lib/change-kinds";
import { answerChange } from "@/react-app/lib/change-requests";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { accountNamed } from "@/react-app/lib/customer-names";
import { creditBalance } from "@/react-app/lib/record-fields";
import { resolveCurrencySymbol } from "@/react-app/lib/currency";
import { epraNow } from "@/react-app/lib/epra-guard";
import { normalizeFuelType } from "@/react-app/config/pricing";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

/** The time that is left, as 4:05 or 2 h 10 min. */
export function timeLeft(until: string, now = Date.now()): string {
  const s = Math.max(0, Math.ceil((Date.parse(until) - now) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h
    ? `${h} h ${m} min`
    : `${m}:${String(s % 60).padStart(2, "0")}`;
}
export function useClock(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** What it says, and what the main app has now. */
export function RequestText({ r }: { r: ChangeRequest }) {
  const { currentStation } = useStations();
  const { state } = useFuel();
  const fuels = useStationFuelTypes(currentStation?.id);
  const symbol = resolveCurrencySymbol(
    state.companyData?.currency,
    currentStation?.currency,
  );
  const money = (n: unknown) =>
    `${symbol} ${Number(n).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const d = r.data;
  const now: string[] = [];
  if (r.kind === "price") {
    const f = fuels.findFuelType(String(d.fuel));
    now.push(f ? `Now ${money(f.price)}` : "This fuel is not in your list");
    const kind = normalizeFuelType(String(d.fuel));
    const epra = epraNow(currentStation?.id);
    const official =
      epra && kind && kind in epra.prices
        ? epra.prices[kind as keyof typeof epra.prices]
        : undefined;
    if (official) now.push(`EPRA for ${epra!.town}: ${money(official)}`);
  }
  if (r.kind === "payment" || r.kind === "fuel") {
    const a = accountNamed(
      cloudStorageService.getCached<any[]>(
        "credit_accounts",
        currentStation?.id,
      ) || [],
      String(d.customer),
    );
    now.push(
      a ? `Owes ${money(creditBalance(a))} now` : "Has no credit account",
    );
  }
  return (
    <div className="text-sm text-gray-800 dark:text-gray-100">
      <p className="font-semibold">{CHANGE_RULES[r.kind].label}</p>
      <dl>
        {CHANGE_RULES[r.kind].fields
          .filter((f) => d[f.key] !== undefined)
          .map((f) => (
            <div key={f.key} className="flex flex-wrap gap-x-2">
              <dt className="text-gray-600 dark:text-gray-300">{f.label}:</dt>
              <dd className="min-w-0 break-words font-medium">
                {f.key === "amount" || f.key === "price"
                  ? money(d[f.key])
                  : String(d[f.key])}
              </dd>
            </div>
          ))}
      </dl>
      {now.length > 0 && (
        <p className="mt-1 text-gray-600 dark:text-gray-300">
          {now.join(". ")}.
        </p>
      )}
    </div>
  );
}

export function useAnswer() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const [busy, setBusy] = useState("");
  const answer = async (r: ChangeRequest, yes: boolean) => {
    if (!currentStation || busy) return;
    setBusy(r.id);
    try {
      await answerChange(
        r,
        yes,
        currentStation.id,
        user?.name || user?.email || "the owner",
      );
      toastSuccess(
        yes ? "Approved and written down." : "Refused. Nothing was changed.",
      );
    } catch (e) {
      toastError((e as Error).message || "It did not work.");
    } finally {
      setBusy("");
    }
  };
  return { busy, answer };
}

export function AnswerButtons({
  r,
  busy,
  answer,
}: { r: ChangeRequest } & ReturnType<typeof useAnswer>) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={!!busy}
        onClick={() => void answer(r, true)}
      >
        <Check size={14} /> Approve
      </button>
      <button
        type="button"
        className="btn btn-outline btn-sm"
        disabled={!!busy}
        onClick={() => void answer(r, false)}
      >
        <X size={14} /> Refuse
      </button>
    </div>
  );
}

/** In the corner of every screen while something waits. */
export default function ChangeRequests() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const stationId = currentStation?.id;
  const owner =
    !!user &&
    !!stationId &&
    (!currentStation?.ownerId ||
      [user.id, (user as { authId?: string }).authId].includes(
        currentStation.ownerId,
      ));
  useChangeRequestWatch(stationId, owner);
  const { list } = useChangeRequests(stationId);
  const [away, setAway] = useState<string[]>([]);
  const maybe = list.filter((r) => r.status === "waiting");
  const now = useClock(maybe.length > 0);
  const waiting = maybe
    .filter((r) => statusOf(r, now) === "waiting" && !away.includes(r.id))
    .sort((a, b) => a.until.localeCompare(b.until));
  const all = useAnswer();
  const r = waiting[0];
  if (!r) return null;
  const whole = Date.parse(r.until) - Date.parse(r.at);
  const part = Math.max(0, (Date.parse(r.until) - now) / whole);
  return (
    <section
      role="alertdialog"
      aria-label="Somebody asks for a change"
      className="fixed inset-x-3 bottom-24 z-50 mx-auto max-w-sm space-y-3 rounded-xl border border-sky-500 bg-white p-4 shadow-2xl dark:bg-gray-800 md:bottom-6 md:right-24 md:left-auto md:mx-0 md:w-96"
    >
      <div className="flex items-start gap-2 text-sm text-gray-900 dark:text-white">
        <Inbox size={18} className="mt-0.5 shrink-0 text-sky-600" />
        <h2 className="min-w-0 flex-1 font-semibold">
          {r.name} asks
          <span className="block text-xs font-normal text-gray-600 dark:text-gray-300">
            {r.from === "partner" ? "From their own page" : "Station Access"}
            {waiting.length > 1 && `, ${waiting.length - 1} more waiting`}
          </span>
        </h2>
        <button
          type="button"
          aria-label="Answer later"
          onClick={() => setAway((a) => [...a, r.id])}
        >
          <X size={18} />
        </button>
      </div>
      <RequestText r={r} />
      <div>
        <div
          aria-hidden
          className="h-1.5 overflow-hidden rounded bg-gray-200 dark:bg-gray-700"
        >
          <div
            className={`h-full ${part < 0.2 ? "bg-red-600" : "bg-sky-600"}`}
            style={{ width: `${part * 100}%` }}
          />
        </div>
        <p className="mt-1 text-xs text-gray-700 dark:text-gray-200">
          <b role="timer">{timeLeft(r.until, now)}</b> left. Without your
          approval nothing changes.
        </p>
      </div>
      <AnswerButtons r={r} {...all} />
    </section>
  );
}
