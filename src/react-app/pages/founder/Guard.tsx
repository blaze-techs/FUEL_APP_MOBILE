/** Where this console is open, and who tried to open it. */
import { Empty } from "@/react-app/components/ui/Bits";
import { founder, useDo, useFounder, when } from "./api";
import { Again, BOX, HEAD, Loaded, Page, Tag, TEXT } from "./parts";

interface Visit {
  id: string;
  email: string;
  first: string;
  last: string;
  ip: string;
  device: string;
  mine?: boolean;
  ended?: boolean;
}
interface Denied extends Visit {
  total: number;
}

/** "Chrome on Windows" out of the long line that a browser sends. */
export function deviceName(ua: string): string {
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "";
  const on = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone or iPad"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return browser && on
    ? `${browser} on ${on}`
    : browser || on || "Something else";
}

export default function Guard() {
  const from = useFounder<{ visits: Visit[]; denied: Denied[] }>("visits");
  const { doing, run } = useDo(from.load);
  return (
    <Page
      title="Who was here"
      about="End a sign-in that you do not know, and change your password."
      tools={<Again from={from} />}
    >
      <Loaded from={from}>
        {(d) => (
          <>
            <section className={`${BOX} space-y-1`}>
              <h3 className={HEAD}>Signed in to this console</h3>
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {d.visits.map((v) => (
                  <li
                    key={v.id}
                    className="flex flex-wrap items-center gap-2 py-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 basis-60 text-gray-900 dark:text-white">
                      {deviceName(v.device)}
                      <span className={`block break-words ${TEXT}`}>
                        {v.email}, last {when(v.last)}, first {when(v.first)}
                        {v.ip && `, ${v.ip}`}
                      </span>
                    </span>
                    {v.mine ? (
                      <Tag tone="good">This device</Tag>
                    ) : v.ended ? (
                      <Tag>Ended</Tag>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-outline"
                        disabled={!!doing}
                        onClick={() =>
                          void run(
                            v.id,
                            () => founder("visit-end", { id: v.id }),
                            "That device cannot use the console any more.",
                          )
                        }
                      >
                        End it
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
            <section className={`${BOX} space-y-1`}>
              <h3 className={HEAD}>Turned away</h3>
              <p className={TEXT}>
                Accounts that are no founder and tried. After 10 tries the
                server does not answer them for a quarter of an hour.
              </p>
              {!d.denied.length && <Empty>Nobody.</Empty>}
              <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                {d.denied.map((v) => (
                  <li key={v.id} className="py-2 text-sm">
                    <span className="break-words text-gray-900 dark:text-white">
                      {v.email || "An account without an email"}
                    </span>
                    <span className={`block break-words ${TEXT}`}>
                      {v.total} {v.total === 1 ? "try" : "tries"}, last{" "}
                      {when(v.last)}, {deviceName(v.device)}
                      {v.ip && `, ${v.ip}`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </Loaded>
    </Page>
  );
}
