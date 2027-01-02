/** What is saved for one station, as the database has it. */
import { useState } from "react";
import { Empty, inputClass } from "@/react-app/components/ui/Bits";
import { founder, useDo, useFounder, when } from "./api";
import { BOX, HEAD, Loaded, TEXT } from "./parts";

interface Row {
  id: string;
  name: string;
  at: string;
  bytes: number;
}
const size = (n: number) =>
  n < 1000
    ? `${n} B`
    : n < 1e6
      ? `${Math.round(n / 1000)} kB`
      : `${(n / 1e6).toFixed(1)} MB`;

export default function Records({ station }: { station: string }) {
  const [on, setOn] = useState(false);
  return (
    <section className={`${BOX} space-y-2`}>
      <h3 className={HEAD}>Saved records</h3>
      <p className={TEXT}>
        For finding a fault. Each look into a record is written in the audit
        list, and passwords and keys are left out.
      </p>
      {on ? (
        <List station={station} />
      ) : (
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setOn(true)}
        >
          Show the list
        </button>
      )}
    </section>
  );
}

function List({ station }: { station: string }) {
  const from = useFounder<{ rows: Row[] }>("records", { id: station });
  const [find, setFind] = useState("");
  const [seen, setSeen] = useState<{
    id: string;
    text: string;
    cut: boolean;
  } | null>(null);
  const { doing, run } = useDo();
  return (
    <Loaded from={from}>
      {(d) => (
        <>
          {!d.rows.length && <Empty>Nothing is saved yet.</Empty>}
          {d.rows.length > 10 && (
            <input
              aria-label="Find a record"
              placeholder="Find"
              className={`${inputClass} !w-60`}
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          )}
          <ul className="max-h-96 divide-y divide-gray-100 overflow-y-auto dark:divide-gray-700">
            {d.rows
              .filter((r) => r.name.includes(find.trim().toLowerCase()))
              .map((r) => (
                <li key={r.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-48 break-all text-gray-900 dark:text-white">
                      {r.name}
                      <span className={`block ${TEXT}`}>
                        {size(r.bytes)}, {when(r.at)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={!!doing}
                      aria-expanded={seen?.id === r.id}
                      onClick={() =>
                        seen?.id === r.id
                          ? setSeen(null)
                          : void run("view", async () => {
                              const x = await founder<{
                                text: string;
                                cut: boolean;
                              }>("record-view", { id: r.id });
                              setSeen({ id: r.id, ...x });
                            })
                      }
                    >
                      {seen?.id === r.id ? "Hide" : "Look"}
                    </button>
                  </div>
                  {seen?.id === r.id && (
                    <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-gray-50 p-3 text-xs text-gray-900 dark:bg-gray-900 dark:text-gray-100">
                      {seen.text}
                      {seen.cut && "\n… the rest is too long to show"}
                    </pre>
                  )}
                </li>
              ))}
          </ul>
        </>
      )}
    </Loaded>
  );
}
