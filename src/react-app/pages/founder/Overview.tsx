import { Stat } from "@/react-app/components/ui/Bits";
import { money, useFounder } from "./api";
import { Again, BOX, HEAD, Loaded, Page, TEXT } from "./parts";

interface Data {
  people: number;
  newPeople: number;
  activePeople: number;
  stations: number;
  activeStations: number;
  paying: number;
  trials: number;
  received: Record<string, number>;
  waiting: number;
  errors: number;
  mpesa: { paid: number; amount: number; open: number };
  odd: number;
  days: Array<{ day: string; people: number }>;
}

export default function Overview({ open }: { open: (page: string) => void }) {
  const from = useFounder<Data>("overview");
  return (
    <Page title="Overview" tools={<Again from={from} />}>
      <Loaded from={from}>
        {(d) => {
          const todo = [
            d.waiting && {
              page: "payments",
              text: `${d.waiting} payment${d.waiting > 1 ? "s" : ""} to look up`,
            },
            d.odd && {
              page: "till",
              text: `${d.odd} odd payment${d.odd > 1 ? "s" : ""} or meter${d.odd > 1 ? "s" : ""} at the stations`,
            },
            d.errors && {
              page: "errors",
              text: `${d.errors} kind${d.errors > 1 ? "s" : ""} of errors on people's devices`,
            },
          ].filter(Boolean) as Array<{ page: string; text: string }>;
          const top = Math.max(1, ...d.days.map((x) => x.people));
          return (
            <>
              {todo.length > 0 && (
                <section className={`${BOX} space-y-2 !border-amber-400`}>
                  <h3 className={HEAD}>To do</h3>
                  {todo.map((t) => (
                    <button
                      key={t.page}
                      type="button"
                      className="block text-left text-sm text-blue-700 underline dark:text-blue-300"
                      onClick={() => open(t.page)}
                    >
                      {t.text}
                    </button>
                  ))}
                </section>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat
                  label="People"
                  value={d.people}
                  note={`${d.newPeople} new this week`}
                />
                <Stat label="Signed in this week" value={d.activePeople} />
                <Stat
                  label="Stations"
                  value={d.stations}
                  note={`${d.activeStations} used this week`}
                />
                <Stat
                  label="Paying"
                  value={d.paying}
                  tone={d.paying ? "good" : "plain"}
                  note={`${d.trials} on trial`}
                />
                <Stat
                  label="Received for plans"
                  value={
                    Object.entries(d.received)
                      .map(([c, n]) => money(n, c))
                      .join(" + ") || "0"
                  }
                />
                <Stat
                  label="M-PESA at the tills, 30 days"
                  value={money(d.mpesa.amount, "KES")}
                  note={`${d.mpesa.paid} payments`}
                />
              </div>
              <section className={BOX}>
                <h3 className={HEAD}>New people in 14 days</h3>
                <div
                  className="mt-3 flex h-24 items-end gap-1"
                  role="img"
                  aria-label={d.days
                    .map((x) => `${x.day}: ${x.people}`)
                    .join(", ")}
                >
                  {d.days.map((x) => (
                    <div
                      key={x.day}
                      title={`${x.day}: ${x.people}`}
                      className="flex-1 rounded-t bg-blue-600 dark:bg-blue-400"
                      style={{
                        height: `${Math.max(2, (x.people / top) * 100)}%`,
                      }}
                    />
                  ))}
                </div>
                <div className={`mt-1 flex justify-between ${TEXT}`}>
                  <span>{d.days[0].day.slice(5)}</span>
                  <span>{d.days[13].day.slice(5)}</span>
                </div>
              </section>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
