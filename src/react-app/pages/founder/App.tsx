import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Empty, Field, inputClass } from "@/react-app/components/ui/Bits";
import { NoticeCard } from "@/react-app/components/PlatformNotices";
import { NAVIGATION_WORKSPACES } from "@/react-app/config/navigation-config";
import { ALWAYS_ON, type Notice } from "@/react-app/lib/plans";
import { BUILT_IN_TABS } from "@/react-app/context/FuelContext";
import { BOX, HEAD, Loaded, Page, Switch, Tag, TEXT } from "./parts";
import { useSettings } from "./useSettings";

const FRESH: Omit<Notice, "id"> = {
  title: "",
  text: "",
  tone: "info",
  from: "",
  until: "",
  on: true,
};

export function Notices() {
  const s = useSettings("notices");
  const m = useSettings("maintenance");
  const [n, setN] = useState(FRESH);
  const list = s.draft || [];
  return (
    <Page
      title="Messages to everybody"
      about="They show at the top of the app, on every device."
    >
      <form
        className={`${BOX} space-y-3`}
        onSubmit={(e) => {
          e.preventDefault();
          void s
            .save(n.title || n.text.slice(0, 60), [
              { ...n, id: Date.now().toString(36) },
              ...list,
            ])
            .then((ok) => ok && setN(FRESH));
        }}
      >
        <h3 className={HEAD}>New message</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Title" className="sm:col-span-4">
            <input
              required
              maxLength={100}
              className={inputClass}
              value={n.title}
              onChange={(e) => setN({ ...n, title: e.target.value })}
            />
          </Field>
          <Field label="Text" className="sm:col-span-4">
            <textarea
              rows={2}
              maxLength={600}
              className={inputClass}
              value={n.text}
              onChange={(e) => setN({ ...n, text: e.target.value })}
            />
          </Field>
          <Field label="Kind">
            <select
              className={inputClass}
              value={n.tone}
              onChange={(e) =>
                setN({ ...n, tone: e.target.value as Notice["tone"] })
              }
            >
              <option value="info">News</option>
              <option value="warn">Take care</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
          <Field label="From">
            <input
              type="date"
              className={inputClass}
              value={n.from}
              onChange={(e) => setN({ ...n, from: e.target.value })}
            />
          </Field>
          <Field label="Last day">
            <input
              type="date"
              className={inputClass}
              value={n.until}
              onChange={(e) => setN({ ...n, until: e.target.value })}
            />
          </Field>
          <button
            type="submit"
            className="btn btn-primary self-end"
            disabled={s.saving}
          >
            <Plus size={16} /> Send
          </button>
        </div>
        {(n.title || n.text) && (
          <div>
            <p className={`${TEXT} mb-1`}>It looks like this:</p>
            <NoticeCard notice={{ ...n, id: "x" }} />
          </div>
        )}
      </form>
      <Loaded from={s.from}>
        {() => (
          <>
            {!list.length && <Empty>No messages yet.</Empty>}
            <ul className="space-y-2">
              {list.map((x) => (
                <li
                  key={x.id}
                  className={`${BOX} flex flex-wrap items-center gap-3 text-sm`}
                >
                  <span className="min-w-0 flex-1 basis-60">
                    <b className="break-words text-gray-900 dark:text-white">
                      {x.title}
                    </b>
                    <span className={`block break-words ${TEXT}`}>
                      {x.text}
                    </span>
                    <span className={`block ${TEXT}`}>
                      {x.from && `From ${x.from}. `}
                      {x.until
                        ? `Until ${x.until}.`
                        : "Until you take it away."}
                    </span>
                  </span>
                  <Switch
                    on={x.on}
                    disabled={s.saving}
                    label={x.on ? "Shown" : "Hidden"}
                    onChange={(on) =>
                      void s.save(
                        x.title,
                        list.map((y) => (y.id === x.id ? { ...y, on } : y)),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-outline"
                    aria-label={`Delete ${x.title}`}
                    disabled={s.saving}
                    onClick={() =>
                      void s.save(
                        `deleted: ${x.title}`,
                        list.filter((y) => y.id !== x.id),
                      )
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
      <Loaded from={m.from}>
        {() =>
          m.draft && (
            <section className={`${BOX} space-y-3`}>
              <h3 className={HEAD}>Work on the app</h3>
              <p className={TEXT}>
                A red line at the top tells everybody that something may not
                work. Nobody is locked out: a station must be able to sell.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="What they read">
                  <input
                    className={inputClass}
                    placeholder="We are working on FuelPro. Payments may be slow."
                    value={m.draft.text}
                    onChange={(e) =>
                      m.setDraft({ ...m.draft!, text: e.target.value })
                    }
                  />
                </Field>
                <Field label="Until about">
                  <input
                    className={inputClass}
                    placeholder="18:00 today"
                    value={m.draft.until}
                    onChange={(e) =>
                      m.setDraft({ ...m.draft!, until: e.target.value })
                    }
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <Switch
                  on={m.draft.on}
                  label="Show it"
                  onChange={(on) => m.setDraft({ ...m.draft!, on })}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!m.changed || m.saving}
                  onClick={() => void m.save(m.draft?.on ? "on" : "off")}
                >
                  Save
                </button>
              </div>
            </section>
          )
        }
      </Loaded>
    </Page>
  );
}

export function PagesOnOff() {
  const s = useSettings("hidden");
  const off = s.draft || [];
  const label = (id: string) =>
    BUILT_IN_TABS.find((t) => t.id === id)?.label || id;
  return (
    <Page
      title="Pages on and off"
      about="Take a page away for everybody, for example while it has a fault. The records in it stay."
    >
      <Loaded from={s.from}>
        {() => (
          <>
            {NAVIGATION_WORKSPACES.map((w) => (
              <section key={w.id} className={`${BOX} space-y-3`}>
                <h3 className={HEAD}>{w.label}</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {w.modules.map((m) =>
                    ALWAYS_ON.includes(m) ? (
                      <p key={m} className={TEXT}>
                        {label(m)} <Tag>always on</Tag>
                      </p>
                    ) : (
                      <Switch
                        key={m}
                        on={!off.includes(m)}
                        label={label(m)}
                        onChange={(on) =>
                          s.setDraft(
                            on ? off.filter((x) => x !== m) : [...off, m],
                          )
                        }
                      />
                    ),
                  )}
                </div>
              </section>
            ))}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!s.changed || s.saving}
              onClick={() =>
                void s.save(off.length ? `off: ${off.join(", ")}` : "all on")
              }
            >
              {s.saving ? "Saving…" : "Save"}
            </button>
          </>
        )}
      </Loaded>
    </Page>
  );
}
