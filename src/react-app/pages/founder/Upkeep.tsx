import { useState } from "react";
import { Play, Trash2 } from "lucide-react";
import { Ask, Empty } from "@/react-app/components/ui/Bits";
import { founder, onDay, useDo, useFounder, when } from "./api";
import { Again, BOX, HEAD, Loaded, Page, Tag, TEXT } from "./parts";

interface Part {
  ok: boolean;
  ms: number;
  why: string;
}
interface HealthData {
  database: Part & { records: number };
  signIn: Part;
  files: Part & { buckets: Array<{ name: string; open: boolean }> };
  sites: Array<Part & { name: string; version: string; built: string }>;
  epra: {
    ok: boolean;
    from?: string;
    until?: string;
    towns?: number;
    why?: string;
  };
  keys: Array<{ id: string; label: string; missing: string[] }>;
  jobs: Array<{
    name: string;
    ok: boolean;
    at: string;
    detail: string;
    by: string;
  }>;
  waiting: { sync: number; etims: number };
}
const JOBS = [
  {
    name: "payments",
    label: "Payments that were not finished",
    when: "every night at 5:00",
  },
  { name: "prices", label: "Fuel prices", when: "every night at 5:00" },
  {
    name: "etims",
    label: "Invoices to KRA eTIMS",
    when: "every night at 6:00",
  },
];

export function Health() {
  const from = useFounder<HealthData>("health");
  const { doing, run } = useDo(from.load);
  const Line = ({
    name,
    ok,
    children,
  }: {
    name: string;
    ok: boolean;
    children: React.ReactNode;
  }) => (
    <li className="flex flex-wrap items-center gap-2 py-2 text-sm">
      <span className="min-w-0 flex-1 basis-48 break-words">
        <b className="text-gray-900 dark:text-white">{name}</b>
        <span className={`block ${TEXT}`}>{children}</span>
      </span>
      <Tag tone={ok ? "good" : "bad"}>{ok ? "Works" : "Fault"}</Tag>
    </li>
  );
  return (
    <Page
      title="Health"
      about="Asked at this moment, not remembered."
      tools={<Again from={from} />}
    >
      <Loaded from={from}>
        {(h) => {
          const same = h.sites.every(
            (s) => s.ok && s.version === h.sites[0].version,
          );
          return (
            <>
              <section className={BOX}>
                <h3 className={HEAD}>Parts</h3>
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                  <Line name="Database" ok={h.database.ok}>
                    {h.database.ok
                      ? `${h.database.records.toLocaleString()} records, answered in ${h.database.ms} ms`
                      : h.database.why}
                  </Line>
                  <Line name="Sign-in" ok={h.signIn.ok}>
                    {h.signIn.ok
                      ? `answered in ${h.signIn.ms} ms`
                      : h.signIn.why}
                  </Line>
                  <Line name="Files and photos" ok={h.files.ok}>
                    {h.files.ok
                      ? `${h.files.buckets.length} stores, ${h.files.buckets.filter((b) => b.open).length} of them open to everybody`
                      : h.files.why}
                  </Line>
                  {h.sites.map((s) => (
                    <Line key={s.name} name={s.name} ok={s.ok}>
                      {s.ok
                        ? `version ${s.version.slice(0, 8)}, made ${when(s.built)}`
                        : s.why}
                    </Line>
                  ))}
                  <Line name="Both sites the same version" ok={same}>
                    {same
                      ? "yes"
                      : "One is still being updated, or its update failed."}
                  </Line>
                  <Line name="EPRA prices" ok={h.epra.ok}>
                    {h.epra.ok
                      ? `${h.epra.towns} towns, ${onDay(h.epra.from)} to ${onDay(h.epra.until)}`
                      : h.epra.why}
                  </Line>
                </ul>
              </section>
              <section className={BOX}>
                <h3 className={HEAD}>Keys on the server</h3>
                <p className={TEXT}>
                  Only whether they are there. Their values are never shown.
                </p>
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                  {h.keys.map((k) => (
                    <li
                      key={k.id}
                      className="flex flex-wrap items-center gap-2 py-2 text-sm"
                    >
                      <span className="min-w-0 flex-1 basis-48 break-words">
                        <b className="text-gray-900 dark:text-white">
                          {k.label}
                        </b>
                        {k.missing.length > 0 && (
                          <span className={`block ${TEXT}`}>
                            Missing: {k.missing.join(", ")}. Add them in Vercel,
                            under Environment Variables.
                          </span>
                        )}
                      </span>
                      <Tag tone={k.missing.length ? "warn" : "good"}>
                        {k.missing.length ? "Not set up" : "Set up"}
                      </Tag>
                    </li>
                  ))}
                </ul>
              </section>
              <section className={BOX}>
                <h3 className={HEAD}>Jobs</h3>
                <ul className="divide-y divide-gray-100 dark:divide-gray-700">
                  {JOBS.map((j) => {
                    const last = h.jobs.find((x) => x.name === j.name);
                    return (
                      <li
                        key={j.name}
                        className="flex flex-wrap items-center gap-2 py-2 text-sm"
                      >
                        <span className="min-w-0 flex-1 basis-52 break-words">
                          <b className="text-gray-900 dark:text-white">
                            {j.label}
                          </b>
                          , {j.when}
                          <span className={`block ${TEXT}`}>
                            {last
                              ? `Last run ${when(last.at)}: ${last.detail}`
                              : "Has not run since this page exists."}
                          </span>
                        </span>
                        {last && (
                          <Tag tone={last.ok ? "good" : "bad"}>
                            {last.ok ? "Worked" : "Failed"}
                          </Tag>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={!!doing}
                          onClick={() =>
                            void run(
                              j.name,
                              () => founder("job-run", { name: j.name }),
                              `${j.label}: done.`,
                            )
                          }
                        >
                          <Play size={16} />{" "}
                          {doing === j.name ? "Running…" : "Run now"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className={`mt-2 ${TEXT}`}>
                  Waiting: {h.waiting.sync} records to bring together,{" "}
                  {h.waiting.etims} invoices for KRA.
                </p>
              </section>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}

interface AppError {
  id: string;
  message: string;
  stack: string;
  page: string;
  version: string;
  device: string;
  count: number;
  first: string;
  last: string;
}
export function Errors() {
  const from = useFounder<{ errors: AppError[] }>("errors");
  const { doing, run } = useDo(from.load);
  const [ask, setAsk] = useState(false);
  const list = from.data?.errors || [];
  return (
    <Page
      title="Errors"
      about="What went wrong on the devices of the people, each kind once. Emails, numbers and keys are taken out."
      tools={
        <>
          <button
            type="button"
            className="btn btn-outline"
            disabled={!list.length || !!doing}
            onClick={() => setAsk(true)}
          >
            <Trash2 size={16} /> Clear all
          </button>
          <Again from={from} />
        </>
      }
    >
      <Loaded from={from}>
        {() => (
          <>
            {!list.length && (
              <Empty>No errors. They are collected from today on.</Empty>
            )}
            <ul className="space-y-2">
              {list.map((e) => (
                <li key={e.id} className={`${BOX} text-sm`}>
                  <div className="flex flex-wrap items-start gap-2">
                    <p className="min-w-0 flex-1 basis-60 break-words font-medium text-gray-900 dark:text-white">
                      {e.message}
                    </p>
                    <Tag
                      tone={
                        e.count > 20 ? "bad" : e.count > 3 ? "warn" : "plain"
                      }
                    >
                      {e.count} times
                    </Tag>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={!!doing}
                      onClick={() =>
                        void run(
                          e.id,
                          () => founder("error-clear", { id: e.id }),
                          "Cleared.",
                        )
                      }
                    >
                      Solved
                    </button>
                  </div>
                  <p className={`break-words ${TEXT}`}>
                    Last {when(e.last)}, first {when(e.first)}.{" "}
                    {e.page && `Page ${e.page}. `}
                    {e.device}
                  </p>
                  {e.stack && (
                    <details>
                      <summary className="cursor-pointer text-blue-700 dark:text-blue-300">
                        For a programmer
                      </summary>
                      <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-100 p-2 text-xs dark:bg-gray-900">
                        {e.stack}
                        {"\n"}version {e.version}
                      </pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
      {ask && (
        <Ask
          title="Clear all errors?"
          yes="Clear"
          onNo={() => setAsk(false)}
          onYes={() => {
            setAsk(false);
            void run("all", () => founder("error-clear"), "Cleared.");
          }}
        >
          One that still happens comes back by itself.
        </Ask>
      )}
    </Page>
  );
}

const TABLE: Record<string, string> = {
  app_kv: "Records of the stations",
  stations: "Stations",
  profiles: "Profiles of people",
  station_members: "Memberships",
  payment_transactions: "M-PESA requests",
  sales_ledger: "Sales in the ledger",
  etims_documents: "KRA invoices",
  user_documents: "Documents",
  immutable_audit_log: "Traces of the stations",
  founder_audit_log: "Traces of the founders",
  platform_records: "Plans, payments and settings",
};
export function Data({ open }: { open: (page: string) => void }) {
  const from = useFounder<{
    counts: Array<{ table: string; rows: number | null }>;
  }>("data");
  return (
    <Page title="Data and backups" tools={<Again from={from} />}>
      <section className={`${BOX} space-y-2`}>
        <h3 className={HEAD}>Backup of a station</h3>
        <p className={TEXT}>
          Open a station and press Backup. You get one packed file with
          everything it saved, without its passwords and keys.
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => open("stations")}
        >
          Choose a station
        </button>
      </section>
      <Loaded from={from}>
        {(d) => (
          <section className={BOX}>
            <h3 className={HEAD}>What the database holds</h3>
            <dl className="mt-2 divide-y divide-gray-100 dark:divide-gray-700">
              {d.counts.map((c) => (
                <div
                  key={c.table}
                  className="flex justify-between gap-3 py-2 text-sm"
                >
                  <dt className={TEXT}>{TABLE[c.table] || c.table}</dt>
                  <dd className="font-medium tabular-nums text-gray-900 dark:text-white">
                    {c.rows == null ? "not there" : c.rows.toLocaleString()}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </Loaded>
    </Page>
  );
}
