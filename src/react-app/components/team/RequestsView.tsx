/* Changes that people outside the main app asked for, and what became of them. */
import { useState } from "react";
import {
  AnswerButtons,
  RequestText,
  timeLeft,
  useAnswer,
  useClock,
} from "@/react-app/components/ChangeRequests";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { useStations } from "@/react-app/context/StationContext";
import { useChangeRequests } from "@/react-app/hooks/useChangeRequests";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  CHANGE_RULES,
  STATUS_TEXT,
  statusOf,
  WAIT_CHOICES,
  waitMinutes,
  waitText,
} from "@/react-app/lib/change-kinds";
import { SETTINGS_KEY } from "@/react-app/lib/change-requests";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";

export default function RequestsView() {
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const { list, loaded } = useChangeRequests(stationId);
  const { data: settings, setData } = useCloudKV<{ minutes?: number }>(
    SETTINGS_KEY,
    stationId,
    {},
  );
  const [find, setFind] = useState("");
  const now = useClock(list.some((r) => r.status === "waiting"));
  const all = useAnswer();
  const waiting = list.filter((r) => statusOf(r, now) === "waiting");
  const q = find.trim().toLowerCase();
  const done = list.filter(
    (r) =>
      statusOf(r, now) !== "waiting" &&
      (!q ||
        `${r.name} ${CHANGE_RULES[r.kind]?.label} ${Object.values(r.data).join(" ")}`
          .toLowerCase()
          .includes(q)),
  );
  return (
    <div className="space-y-4">
      <section className={`${box} space-y-3 text-sm`}>
        <p>
          People in Station Access and partners on their own page see what is
          in this app, and can ask for a change. The records here always come
          first: nothing is written before you approve it.
        </p>
        <Field
          label="How long a request waits for you"
          hint="Without an answer by then it has no effect."
          className="max-w-xs"
        >
          <select
            className={inputClass}
            value={waitMinutes(settings)}
            onChange={(e) => setData({ minutes: Number(e.target.value) })}
          >
            {WAIT_CHOICES.map((m) => (
              <option key={m} value={m}>
                {waitText(m)}
              </option>
            ))}
          </select>
        </Field>
      </section>
      <section aria-label="Waiting for you" className={box}>
        <h2 className="mb-2 font-semibold">Waiting for you</h2>
        {!waiting.length ? (
          <Empty>{loaded ? "Nothing waits." : "Looking."}</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {waiting.map((r) => (
              <li key={r.id} className="space-y-2 py-3">
                <p className="text-sm">
                  <b>{r.name}</b>, {timeLeft(r.until, now)} left
                </p>
                <RequestText r={r} />
                <AnswerButtons r={r} {...all} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Earlier requests" className={`${box} space-y-2`}>
        <h2 className="font-semibold">Earlier</h2>
        {list.length > 5 && (
          <input
            type="search"
            aria-label="Search"
            placeholder="Who or what"
            className={inputClass}
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        )}
        {!done.length ? (
          <Empty>None.</Empty>
        ) : (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {done.slice(0, 100).map((r) => (
              <li key={r.id} className="py-2 text-sm">
                <p className="break-words">
                  <b>{r.name}</b>: {CHANGE_RULES[r.kind]?.label},{" "}
                  {Object.values(r.data).join(", ")}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  {new Date(r.at).toLocaleString("en-GB", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                  . {STATUS_TEXT[statusOf(r, now)]}
                  {r.answeredBy && `, ${r.answeredBy}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
