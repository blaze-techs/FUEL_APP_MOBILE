import { useMemo, useState } from "react";
import { Download, KeyRound, Lock, Unlock } from "lucide-react";
import { Ask, Empty, inputClass } from "@/react-app/components/ui/Bits";
import { founder, onDay, saveCsv, useDo, useFounder, when } from "./api";
import { Again, BOX, Loaded, Page, Tag, TEXT } from "./parts";

export interface Person {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
  lastSignIn: string | null;
  confirmed: boolean;
  blocked: boolean;
  secondStep: boolean;
  how: string;
  stations: Array<{ id: string; name: string }>;
}

const SHOW = {
  all: "Everybody",
  active: "Signed in this month",
  quiet: "Not seen for a month",
  none: "Without a station",
  blocked: "Blocked",
};

export default function People({
  open,
}: {
  open: (page: string, id?: string) => void;
}) {
  const from = useFounder<{ users: Person[] }>("users");
  const { doing, run } = useDo(from.load);
  const [find, setFind] = useState("");
  const [show, setShow] = useState<keyof typeof SHOW>("all");
  const [most, setMost] = useState(30);
  const [ask, setAsk] = useState<Person | null>(null);
  const list = useMemo(() => {
    const q = find.trim().toLowerCase();
    const recent = (u: Person) =>
      !!u.lastSignIn && Date.now() - Date.parse(u.lastSignIn) < 30 * 864e5;
    return (from.data?.users || []).filter(
      (u) =>
        (show === "all" ||
          (show === "active" && recent(u)) ||
          (show === "quiet" && !recent(u)) ||
          (show === "none" && !u.stations.length) ||
          (show === "blocked" && u.blocked)) &&
        (!q ||
          [u.email, u.name, ...u.stations.map((s) => s.name)]
            .join(" ")
            .toLowerCase()
            .includes(q)),
    );
  }, [from.data, find, show]);

  return (
    <Page
      title="People"
      about="Everybody with an account, from the sign-in service itself."
      tools={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!list.length}
            onClick={() =>
              saveCsv("fuelpro-people.csv", [
                [
                  "Email",
                  "Name",
                  "Role",
                  "Signed up",
                  "Last sign-in",
                  "Stations",
                  "Blocked",
                ],
                ...list.map((u) => [
                  u.email,
                  u.name,
                  u.role,
                  u.createdAt,
                  u.lastSignIn || "",
                  u.stations.map((s) => s.name).join("; "),
                  u.blocked ? "yes" : "",
                ]),
              ])
            }
          >
            <Download size={16} /> Excel
          </button>
          <Again from={from} />
        </>
      }
    >
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          aria-label="Find a person"
          placeholder="Email, name or station"
          className={`${inputClass} flex-1 basis-56`}
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <select
          aria-label="Which people"
          className={`${inputClass} !w-auto`}
          value={show}
          onChange={(e) => setShow(e.target.value as keyof typeof SHOW)}
        >
          {Object.entries(SHOW).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <Loaded from={from}>
        {() => (
          <>
            <p className={TEXT}>{list.length} people</p>
            {!list.length && <Empty>Nobody fits this.</Empty>}
            <ul className="space-y-2">
              {list.slice(0, most).map((u) => (
                <li key={u.id} className={`${BOX} flex flex-wrap gap-3`}>
                  <div className="min-w-0 flex-1 basis-64 text-sm">
                    <p className="break-words font-medium text-gray-900 dark:text-white">
                      {u.name || u.email || "Without a name"}{" "}
                      {u.role !== "user" && <Tag tone="warn">{u.role}</Tag>}{" "}
                      {u.blocked && <Tag tone="bad">Blocked</Tag>}{" "}
                      {!u.confirmed && <Tag>Email not confirmed</Tag>}
                    </p>
                    <p className={`break-words ${TEXT}`}>{u.email}</p>
                    <p className={TEXT}>
                      Since {onDay(u.createdAt)}. Last sign-in{" "}
                      {when(u.lastSignIn)}, with {u.how}.
                    </p>
                    {u.stations.length > 0 && (
                      <p className="mt-1 flex flex-wrap gap-2">
                        {u.stations.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className="text-sm text-blue-700 underline dark:text-blue-300"
                            onClick={() => open("stations", s.id)}
                          >
                            {s.name || "Station"}
                          </button>
                        ))}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={!!doing || !u.email}
                      onClick={() =>
                        void run(
                          u.id,
                          () =>
                            founder("user-reset", {
                              id: u.id,
                              site: location.origin,
                            }),
                          `An email to choose a new password went to ${u.email}.`,
                        )
                      }
                    >
                      <KeyRound size={16} /> New password
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={!!doing}
                      onClick={() =>
                        u.blocked
                          ? void run(
                              u.id,
                              () =>
                                founder("user-block", {
                                  id: u.id,
                                  blocked: false,
                                }),
                              "They can sign in again.",
                            )
                          : setAsk(u)
                      }
                    >
                      {u.blocked ? <Unlock size={16} /> : <Lock size={16} />}
                      {u.blocked ? "Unblock" : "Block"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {list.length > most && (
              <button
                type="button"
                className="btn btn-outline w-full"
                onClick={() => setMost(most + 50)}
              >
                Show more
              </button>
            )}
          </>
        )}
      </Loaded>
      {ask && (
        <Ask
          title={`Block ${ask.email}?`}
          yes="Block"
          onNo={() => setAsk(null)}
          onYes={() => {
            const u = ask;
            setAsk(null);
            void run(
              u.id,
              () => founder("user-block", { id: u.id, blocked: true }),
              `${u.email} is blocked.`,
            );
          }}
        >
          They cannot sign in any more, and are signed out everywhere within an
          hour. Their records stay, and you can unblock them at any time.
        </Ask>
      )}
    </Page>
  );
}
