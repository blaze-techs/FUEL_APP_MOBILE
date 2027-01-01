/* Communication: everyone the station knows, writing to one or to many of
 * them, ready texts, the phone, complaints, and the message services. */
import {
  Archive,
  Check,
  Download,
  FileText,
  Mail,
  MessageSquare,
  MessageSquareWarning,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  Settings,
  Star,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CallCenter from "@/react-app/components/CallCenter";
import CustomerComplaintsLog from "@/react-app/components/CustomerComplaintsLog";
import MiniSiteLink from "@/react-app/components/MiniSiteLink";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { getRegionalConfig } from "@/react-app/config/regions";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  GROUPS,
  usePeople,
  type Contact,
  type Group,
  type Person,
} from "@/react-app/hooks/usePeople";
import {
  useSubTabDeepLink,
  type SubTabPayload,
} from "@/react-app/hooks/useSubTabDeepLink";
import { sameCustomer } from "@/react-app/lib/customer-records";
import { getCurrencySymbol } from "@/react-app/lib/currency";
import { todayLocalISO } from "@/react-app/lib/dates";
import { downloadCsv, parseCsv } from "@/react-app/lib/forecourt-features";
import {
  CHANNELS,
  fillIn,
  isReady,
  missingFor,
  NO_COMM_CONFIG,
  openMessage,
  sendBy,
  smsParts,
  type Channel,
  type CommConfig,
} from "@/react-app/lib/messaging";
import { sameNumber } from "@/react-app/lib/phone";
import { toastError, toastSuccess } from "@/react-app/lib/toast";
import { formatNumber } from "@/react-app/utils/formatUtils";

interface Message {
  id: string;
  contactId: string;
  /** Kept with the message: the person may have no contact entry. */
  name?: string;
  to?: string;
  type: Channel | "call";
  content: string;
  subject?: string;
  /** "pending": opened in the phone's own app, or never sent. */
  status: "sent" | "delivered" | "failed" | "pending";
  error?: string;
  timestamp: string;
  sentBy: string;
}
interface Template {
  id: string;
  name: string;
  type: Channel;
  subject?: string;
  content: string;
  category: string;
}
/** Shown until the station writes its own. */
const READY_TEXTS: Omit<Template, "id">[] = [
  {
    name: "Balance reminder",
    type: "sms",
    category: "payment",
    content:
      "Hello {name}, your balance at {station} is {balance}. Kindly pay when you can. Thank you.",
  },
  {
    name: "New price",
    type: "sms",
    category: "price",
    content: "Hello {name}, fuel prices at {station} changed today, {date}.",
  },
  {
    name: "Thank you",
    type: "whatsapp",
    category: "general",
    content: "Thank you for fuelling with {station}, {name}. See you again.",
  },
];
const KINDS = ["general", "payment", "price", "order", "staff"];
const newId = (p: string) =>
  `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const list = <T,>(v: T[] | null | undefined): T[] =>
  Array.isArray(v) ? v.filter(Boolean) : [];
const when = (at: string) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
};
type View =
  "contacts" | "messages" | "templates" | "calls" | "complaints" | "settings";

interface Draft {
  channel: Channel;
  to: Person[];
  subject: string;
  text: string;
}

export default function Communication() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id;
  const currency = getCurrencySymbol(currentStation?.currency);
  const country = getRegionalConfig(
    currentStation?.country || "KE",
  ).phoneCode.replace(/\D/g, "");
  const { people, contacts, setContacts } = usePeople();
  const { data: rawMessages, setData: setMessages } = useCloudKV<Message[]>(
    "comm_messages",
    stationId,
    [],
  );
  const { data: rawTemplates, setData: setTemplates } = useCloudKV<Template[]>(
    "comm_templates",
    stationId,
    [],
  );
  const { data: saved } = useCloudKV<Partial<CommConfig>>(
    "comm_integration_config",
    stationId,
    {},
  );
  const { data: complaints } = useCloudKV<Array<{ resolved?: boolean }>>(
    "customer_complaints",
    stationId,
    [],
  );
  const config = useMemo<CommConfig>(
    () => ({ ...NO_COMM_CONFIG, ...(saved || {}) }),
    [saved],
  );
  const station = config.stationName || currentStation?.name || "";
  const messages = list(rawMessages);
  const templates: Template[] = list(rawTemplates).length
    ? list(rawTemplates)
    : READY_TEXTS.map((t, i) => ({ ...t, id: `ready_${i}` }));

  const [view, setView] = useState<View>("contacts");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<Group | "all" | "owes" | "starred">("all");
  const [tag, setTag] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(40);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [form, setForm] = useState<Partial<Contact> | null>(null);
  const [text, setText] = useState<Partial<Template> | null>(null);
  const [asking, setAsking] = useState<{
    title: string;
    body: string;
    yes: string;
    act: () => void;
  } | null>(null);
  const [openThread, setOpenThread] = useState<string | null>(null);
  const [callNo, setCallNo] = useState("");
  const importer = useRef<HTMLInputElement>(null);

  // Credit, Customers and others send a person or a text here.
  const take = useCallback((payload: SubTabPayload) => {
    const p = payload as {
      call?: string;
      /** Names of everyone to write to. */
      people?: string[];
      /** A text to send; the person chooses to whom. */
      text?: string;
      prefill?: {
        customer?: string;
        phone?: string;
        email?: string;
        message?: string;
        type?: Channel;
      };
    };
    if (p.call) {
      setCallNo(String(p.call));
      setView("calls");
    }
    if (p.people?.length) setNames(p.people);
    if (p.text) {
      setView("messages");
      setDraft({ channel: "sms", to: [], subject: "", text: String(p.text) });
    }
    if (p.prefill?.customer || p.prefill?.phone) {
      const f = p.prefill;
      setView("messages");
      setDraft({
        channel: f.type || "sms",
        subject: "",
        text: f.message || "",
        to: [
          {
            id: `p:${(f.customer || f.phone || "").toLowerCase()}`,
            name: f.customer || f.phone || "",
            phone: f.phone || "",
            email: f.email || "",
            groups: [],
            owes: 0,
          },
        ],
      });
    }
  }, []);
  useSubTabDeepLink("communication", setView, take);

  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    if (!names || !people.length) return;
    setNames(null);
    setView("messages");
    setDraft({
      channel: "sms",
      subject: "",
      text: "",
      to: people.filter((p) => names.some((n) => sameCustomer(n, p.name))),
    });
  }, [names, people]);

  const tags = [...new Set(contacts.flatMap((c) => c.tags))].sort();
  const q = search.trim().toLowerCase();
  const shown = people.filter(
    (p) =>
      (group === "all" ||
        (group === "owes"
          ? p.owes > 0
          : group === "starred"
            ? p.contact?.starred
            : p.groups.includes(group))) &&
      (!tag || p.contact?.tags.includes(tag)) &&
      (!q ||
        `${p.name} ${p.phone} ${p.email} ${p.contact?.company || ""} ${p.contact?.notes || ""}`
          .toLowerCase()
          .includes(q)),
  );
  const write = (to: Person[], channel?: Channel, d?: Partial<Draft>) =>
    setDraft({
      channel:
        channel ||
        (to.every((p) => !p.phone) && to.some((p) => p.email)
          ? "email"
          : isReady(config, "sms") || !isReady(config, "whatsapp")
            ? "sms"
            : "whatsapp"),
      to,
      subject: "",
      text: "",
      ...d,
    });

  /** One line of talk per person. */
  const threads = useMemo(() => {
    const out = new Map<string, { name: string; items: Message[] }>();
    for (const m of messages) {
      const known = people.find(
        (p) =>
          p.id === m.contactId ||
          (m.to && p.phone && sameNumber(p.phone, m.to)),
      );
      const name = known?.name || m.name || m.to || "Deleted contact";
      const t = out.get(name) ?? { name, items: [] };
      t.items.push(m);
      out.set(name, t);
    }
    return [...out.values()].map((t) => ({
      ...t,
      items: t.items.sort((a, b) =>
        String(b.timestamp).localeCompare(String(a.timestamp)),
      ),
    }));
  }, [rawMessages, people]); // eslint-disable-line react-hooks/exhaustive-deps
  const talks = threads
    .filter((t) => !q || t.name.toLowerCase().includes(q))
    .sort((a, b) => b.items[0].timestamp.localeCompare(a.items[0].timestamp));
  const month = todayLocalISO().slice(0, 7);
  const thisMonth = messages.filter((m) => m.timestamp?.startsWith(month));

  const saveContact = () => {
    if (!form) return;
    const name = form.name?.trim() || "";
    if (!name) return toastError("Enter a name.");
    const phone = form.phone?.trim() || "";
    const email = form.email?.trim() || "";
    if (email && !/^\S+@\S+\.\S+$/.test(email))
      return toastError("That email address is not complete.");
    const twin = contacts.find(
      (c) =>
        c.id !== form.id &&
        c.name.toLowerCase() === name.toLowerCase() &&
        (!phone || !c.phone || sameNumber(c.phone, phone)),
    );
    if (twin) return toastError(`${twin.name} is in the contacts already.`);
    const full: Contact = {
      company: "",
      balance: 0,
      lastContact: "",
      notes: "",
      starred: false,
      tags: [],
      ...form,
      id: form.id || newId("ct"),
      name,
      phone,
      email,
    };
    setContacts((l) =>
      form.id
        ? list(l).map((c) => (c.id === form.id ? full : c))
        : [...list(l), full],
    );
    setForm(null);
    toastSuccess("Contact saved.");
  };
  const star = (p: Person) =>
    setContacts((l) =>
      p.contact
        ? list(l).map((c) =>
            c.id === p.contact!.id ? { ...c, starred: !c.starred } : c,
          )
        : [
            ...list(l),
            {
              id: newId("ct"),
              name: p.name,
              phone: p.phone,
              email: p.email,
              company: "",
              tags: [],
              balance: 0,
              lastContact: "",
              notes: "",
              starred: true,
            },
          ],
    );

  const importCsv = async (file?: File) => {
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      const head = (rows[0] || []).map((h) => h.toLowerCase().trim());
      const at = (...names: string[]) =>
        head.findIndex((h) => names.some((n) => h.includes(n)));
      const [n, p, e, c] = [
        at("name"),
        at("phone", "mobile", "tel", "number"),
        at("mail"),
        at("company", "organi"),
      ];
      if (n < 0 || (p < 0 && e < 0))
        return toastError(
          "The first line needs the words Name and Phone (or Email).",
        );
      const fresh: Contact[] = [];
      for (const r of rows.slice(1)) {
        const name = (r[n] || "").trim();
        const phone = p < 0 ? "" : (r[p] || "").trim();
        if (!name) continue;
        if (
          [...contacts, ...fresh].some(
            (x) =>
              x.name.toLowerCase() === name.toLowerCase() &&
              (!phone || !x.phone || sameNumber(x.phone, phone)),
          )
        )
          continue;
        fresh.push({
          id: newId("ct"),
          name,
          phone,
          email: e < 0 ? "" : (r[e] || "").trim(),
          company: c < 0 ? "" : (r[c] || "").trim(),
          tags: [],
          balance: 0,
          lastContact: "",
          notes: "",
          starred: false,
        });
      }
      setContacts((l) => [...list(l), ...fresh]);
      toastSuccess(
        `${fresh.length} added, ${rows.length - 1 - fresh.length} left out (in the list already, or no name).`,
      );
    } catch {
      toastError("That file could not be read.");
    }
  };

  const open = list(complaints).filter((c) => !c.resolved).length;

  return (
    <div className="space-y-5" data-ux-surface="communication">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-2xl font-bold">
            <MessageSquare
              size={24}
              className="text-amber-600 dark:text-amber-400"
            />
            Communication
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Customers, members, suppliers and staff are in the list by
            themselves.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setView("messages");
            write(people.filter((p) => chosen.has(p.id)));
          }}
        >
          <Send size={16} /> New message
        </button>
      </div>
      <SubTabBar
        host="communication"
        tabs={[
          { id: "contacts", label: "Contacts", icon: Users },
          { id: "messages", label: "Messages", icon: MessageSquare },
          { id: "templates", label: "Templates", icon: FileText },
          { id: "calls", label: "Call Center", icon: Phone },
          {
            id: "complaints",
            label: open ? `Complaints (${open})` : "Complaints",
            icon: MessageSquareWarning,
          },
          { id: "settings", label: "Settings", icon: Settings },
        ]}
        active={view}
        onChange={(id) => setView(id as View)}
      />

      {draft && (
        <Compose
          key={draft.to.map((p) => p.id).join() + draft.text.slice(0, 20)}
          draft={draft}
          people={people}
          templates={templates}
          config={config}
          country={country}
          station={station}
          money={(n) => `${currency} ${formatNumber(n, 0)}`}
          onClose={() => setDraft(null)}
          onSaved={(sent) => {
            setMessages((l) => [
              ...sent.map((m) => ({
                ...m,
                id: newId("msg"),
                timestamp: new Date().toISOString(),
                sentBy: user?.name || user?.email || "",
              })),
              ...list(l),
            ]);
            const now = new Date().toISOString();
            const ids = new Set(sent.map((m) => m.contactId));
            if (contacts.some((c) => ids.has(c.id)))
              setContacts((l) =>
                list(l).map((c) =>
                  ids.has(c.id) ? { ...c, lastContact: now } : c,
                ),
              );
            setChosen(new Set());
          }}
        />
      )}

      {view === "contacts" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="People" value={people.length} />
            <Stat
              label="With a phone number"
              value={people.filter((p) => p.phone).length}
            />
            <Stat
              label="Owe money"
              value={people.filter((p) => p.owes > 0).length}
            />
            <Stat label="Messages this month" value={thisMonth.length} />
          </div>
          <div className="card space-y-3">
            <div className="flex flex-wrap gap-2">
              <SearchBox
                value={search}
                onChange={setSearch}
                label="Search people"
              />
              <select
                aria-label="Group"
                className={`${inputClass} !w-auto`}
                value={group}
                onChange={(e) => setGroup(e.target.value as typeof group)}
              >
                <option value="all">Everyone</option>
                {Object.entries(GROUPS).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
                <option value="owes">Owe money</option>
                <option value="starred">Starred</option>
              </select>
              {tags.length > 0 && (
                <select
                  aria-label="Tag"
                  className={`${inputClass} !w-auto`}
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                >
                  <option value="">Any tag</option>
                  {tags.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setForm({})}
              >
                <Plus size={16} /> Add contact
              </button>
              <input
                ref={importer}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                aria-label="Contacts file"
                data-intake="off"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void importCsv(f);
                }}
              />
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => importer.current?.click()}
              >
                <Upload size={16} /> Import CSV
              </button>
              <button
                type="button"
                className="btn btn-outline"
                disabled={!shown.length}
                onClick={() =>
                  downloadCsv(`contacts-${todayLocalISO()}.csv`, [
                    [
                      "Name",
                      "Phone",
                      "Email",
                      "Company",
                      "Groups",
                      "Tags",
                      "Owes",
                      "Notes",
                    ],
                    ...shown.map((p) => [
                      p.name,
                      p.phone,
                      p.email,
                      p.contact?.company,
                      p.groups.map((g) => GROUPS[g]).join("; "),
                      p.contact?.tags.join("; "),
                      p.owes || "",
                      p.contact?.notes,
                    ]),
                  ])
                }
              >
                <Download size={16} /> CSV
              </button>
            </div>
            {form && (
              <form
                className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900"
                aria-label="Contact"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveContact();
                }}
              >
                <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      ["name", "Name", "text"],
                      ["phone", "Phone", "tel"],
                      ["email", "Email", "email"],
                      ["company", "Company", "text"],
                      ["notes", "Notes", "text"],
                    ] as const
                  ).map(([k, label, mode]) => (
                    <Field key={k} label={label}>
                      <input
                        className={inputClass}
                        inputMode={mode}
                        value={String(form[k] ?? "")}
                        onChange={(e) =>
                          setForm({ ...form, [k]: e.target.value })
                        }
                      />
                    </Field>
                  ))}
                  <Field label="Tags, with commas">
                    <input
                      className={inputClass}
                      defaultValue={(form.tags || []).join(", ")}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          tags: e.target.value
                            .split(",")
                            .map((t) => t.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </Field>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!form.quiet}
                    onChange={(e) =>
                      setForm({ ...form, quiet: e.target.checked })
                    }
                  />
                  Asked not to get messages
                </label>
                <div className="flex gap-2">
                  <button type="submit" className="btn btn-primary">
                    Save contact
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setForm(null)}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {shown.length > 0 && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shown.every((p) => chosen.has(p.id))}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? new Set(shown.map((p) => p.id))
                          : new Set(),
                      )
                    }
                  />
                  Choose all {shown.length}
                </label>
                {chosen.size > 0 && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      setView("messages");
                      write(people.filter((p) => chosen.has(p.id)));
                    }}
                  >
                    <Send size={14} /> Write to {chosen.size}
                  </button>
                )}
              </div>
            )}
            {shown.length === 0 ? (
              <Empty>
                {people.length ? "Nothing matches." : "No contacts yet."}
              </Empty>
            ) : (
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                {shown.slice(0, limit).map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  >
                    <input
                      type="checkbox"
                      aria-label={`Choose ${p.name}`}
                      checked={chosen.has(p.id)}
                      onChange={() =>
                        setChosen((s) => {
                          const n = new Set(s);
                          if (!n.delete(p.id)) n.add(p.id);
                          return n;
                        })
                      }
                    />
                    <span className="min-w-[10rem] flex-1">
                      <span className="font-medium">{p.name}</span>
                      <span className="block break-words text-sm text-gray-600 dark:text-gray-300">
                        {[
                          p.phone || "no number",
                          p.email,
                          p.contact?.company,
                          p.groups
                            .filter((g) => g !== "contact")
                            .map((g) => GROUPS[g].replace(/s$/, ""))
                            .join(", "),
                          p.contact?.quiet ? "no messages" : "",
                          ...(p.contact?.tags || []),
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                    {p.owes > 0 && (
                      <span className="text-sm font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                        owes {currency} {formatNumber(p.owes, 0)}
                      </span>
                    )}
                    <span className="flex">
                      <button
                        type="button"
                        className="p-2"
                        aria-label={`${p.contact?.starred ? "Unstar" : "Star"} ${p.name}`}
                        onClick={() => star(p)}
                      >
                        <Star
                          size={16}
                          className={
                            p.contact?.starred
                              ? "fill-amber-500 text-amber-500"
                              : ""
                          }
                        />
                      </button>
                      <button
                        type="button"
                        className="p-2 disabled:opacity-30"
                        aria-label={`Call ${p.name}`}
                        disabled={!p.phone}
                        onClick={() => {
                          setCallNo(p.phone);
                          setView("calls");
                        }}
                      >
                        <Phone size={16} />
                      </button>
                      <button
                        type="button"
                        className="p-2 disabled:opacity-30"
                        aria-label={`Write to ${p.name}`}
                        disabled={!p.phone && !p.email}
                        onClick={() => {
                          setView("messages");
                          write([p]);
                        }}
                      >
                        <MessageSquare size={16} />
                      </button>
                      <button
                        type="button"
                        className="p-2"
                        aria-label={`Change ${p.name}`}
                        onClick={() => {
                          setForm(
                            p.contact ?? {
                              name: p.name,
                              phone: p.phone,
                              email: p.email,
                            },
                          );
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        <Pencil size={16} />
                      </button>
                      {p.contact && (
                        <button
                          type="button"
                          className="p-2 text-red-600"
                          aria-label={`Delete ${p.name}`}
                          onClick={() =>
                            setAsking({
                              title: "Delete this contact?",
                              yes: "Delete contact",
                              body: `${p.name}. The messages stay${p.groups.length > 1 ? ", and so does the entry in the other tabs" : ""}.`,
                              act: () =>
                                setContacts((l) =>
                                  list(l).filter((c) => c.id !== p.contact!.id),
                                ),
                            })
                          }
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {shown.length > limit && (
              <button
                type="button"
                className="btn btn-outline w-full"
                onClick={() => setLimit(limit + 40)}
              >
                Show more ({shown.length - limit} left)
              </button>
            )}
          </div>
        </div>
      )}

      {view === "messages" && (
        <div className="card space-y-3">
          <div className="flex flex-wrap gap-2">
            <SearchBox
              value={search}
              onChange={setSearch}
              label="Search messages by person"
            />
            <button
              type="button"
              className="btn btn-outline"
              disabled={!messages.length}
              onClick={() =>
                downloadCsv(`messages-${todayLocalISO()}.csv`, [
                  [
                    "When",
                    "To",
                    "Number or email",
                    "By",
                    "Result",
                    "Subject",
                    "Text",
                    "Sent by",
                  ],
                  ...threads.flatMap((t) =>
                    t.items.map((m) => [
                      when(m.timestamp),
                      t.name,
                      m.to,
                      m.type,
                      m.status,
                      m.subject,
                      m.content,
                      m.sentBy,
                    ]),
                  ),
                ])
              }
            >
              <Download size={16} /> CSV
            </button>
          </div>
          {talks.length === 0 ? (
            <Empty>
              {messages.length ? "Nothing matches." : "No messages yet."}
            </Empty>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {talks.slice(0, limit).map((t) => {
                const last = t.items[0];
                const person = people.find((p) => p.name === t.name);
                return (
                  <li key={t.name} className="py-2">
                    <button
                      type="button"
                      aria-expanded={openThread === t.name}
                      className="flex w-full items-start gap-3 text-left"
                      onClick={() =>
                        setOpenThread(openThread === t.name ? null : t.name)
                      }
                    >
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{t.name}</span>
                        <span className="block truncate text-sm text-gray-600 dark:text-gray-300">
                          {last.content}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-gray-600 dark:text-gray-300">
                        {when(last.timestamp)}
                        <Result m={last} />
                      </span>
                    </button>
                    {openThread === t.name && (
                      <div className="mt-2 space-y-2 pl-2">
                        {t.items.map((m) => (
                          <div
                            key={m.id}
                            className="rounded-xl bg-gray-100 p-3 text-sm dark:bg-gray-700"
                          >
                            {m.subject && (
                              <p className="font-semibold">{m.subject}</p>
                            )}
                            <p className="whitespace-pre-wrap break-words">
                              {m.content}
                            </p>
                            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                              {[
                                m.type === "call" ? "Call" : CHANNELS[m.type],
                                when(m.timestamp),
                                m.sentBy,
                                m.error,
                              ]
                                .filter(Boolean)
                                .join(", ")}
                              <Result m={m} />
                              {m.status === "pending" && (
                                <button
                                  type="button"
                                  className="underline"
                                  onClick={() =>
                                    setMessages((l) =>
                                      list(l).map((x) =>
                                        x.id === m.id
                                          ? { ...x, status: "sent" }
                                          : x,
                                      ),
                                    )
                                  }
                                >
                                  <Check size={12} className="inline" /> It was
                                  sent
                                </button>
                              )}
                              {m.type !== "call" && person && (
                                <button
                                  type="button"
                                  className="underline"
                                  onClick={() =>
                                    write([person], m.type as Channel, {
                                      text: m.content,
                                      subject: m.subject || "",
                                    })
                                  }
                                >
                                  Send again
                                </button>
                              )}
                              <button
                                type="button"
                                className="text-red-700 underline dark:text-red-400"
                                onClick={() =>
                                  setAsking({
                                    title: "Delete this message?",
                                    yes: "Delete message",
                                    body: m.content.slice(0, 120),
                                    act: () =>
                                      setMessages((l) =>
                                        list(l).filter((x) => x.id !== m.id),
                                      ),
                                  })
                                }
                              >
                                Delete
                              </button>
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {view === "templates" && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {"{name}, {balance}, {station} and {date}"} are filled in for each
              person.
            </p>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setText({ type: "sms", category: "general" })}
            >
              <Plus size={16} /> Add template
            </button>
          </div>
          {text && (
            <form
              className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900"
              aria-label="Template"
              onSubmit={(e) => {
                e.preventDefault();
                if (!text.name?.trim() || !text.content?.trim())
                  return toastError("Enter a name and the text.");
                const full: Template = {
                  type: "sms",
                  category: "general",
                  ...text,
                  id: text.id || newId("tpl"),
                  name: text.name.trim(),
                  content: text.content.trim(),
                };
                // The ready-made ones become the station's own on a change.
                setTemplates((l) => {
                  const now = list(l).length ? list(l) : templates;
                  return now.some((t) => t.id === full.id)
                    ? now.map((t) => (t.id === full.id ? full : t))
                    : [...now, full];
                });
                setText(null);
                toastSuccess("Template saved.");
              }}
            >
              <div className="grid items-start gap-3 sm:grid-cols-3">
                <Field label="Name">
                  <input
                    className={inputClass}
                    value={text.name || ""}
                    onChange={(e) => setText({ ...text, name: e.target.value })}
                  />
                </Field>
                <Field label="Goes by">
                  <select
                    className={inputClass}
                    value={text.type}
                    onChange={(e) =>
                      setText({ ...text, type: e.target.value as Channel })
                    }
                  >
                    {Object.entries(CHANNELS).map(([id, l]) => (
                      <option key={id} value={id}>
                        {l}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Kind">
                  <select
                    className={inputClass}
                    value={text.category}
                    onChange={(e) =>
                      setText({ ...text, category: e.target.value })
                    }
                  >
                    {[...new Set([...KINDS, text.category || "general"])].map(
                      (k) => (
                        <option key={k}>{k}</option>
                      ),
                    )}
                  </select>
                </Field>
              </div>
              {text.type === "email" && (
                <Field label="Subject">
                  <input
                    className={inputClass}
                    value={text.subject || ""}
                    onChange={(e) =>
                      setText({ ...text, subject: e.target.value })
                    }
                  />
                </Field>
              )}
              <Field label="Text">
                <textarea
                  rows={4}
                  className={inputClass}
                  value={text.content || ""}
                  onChange={(e) =>
                    setText({ ...text, content: e.target.value })
                  }
                />
              </Field>
              <div className="flex gap-2">
                <button type="submit" className="btn btn-primary">
                  Save template
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => setText(null)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
          <ul className="grid gap-3 md:grid-cols-2">
            {templates.map((t) => (
              <li
                key={t.id}
                className="rounded-xl border border-gray-200 p-3 dark:border-gray-700"
              >
                <p className="font-semibold">{t.name}</p>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  {CHANNELS[t.type] || t.type}, {t.category}
                </p>
                <p className="my-2 whitespace-pre-wrap text-sm">{t.content}</p>
                <div className="flex gap-2 text-sm">
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setView("messages");
                      write(
                        people.filter((p) => chosen.has(p.id)),
                        t.type,
                        { text: t.content, subject: t.subject || "" },
                      );
                    }}
                  >
                    Use
                  </button>
                  <button
                    type="button"
                    className="underline"
                    onClick={() => setText(t)}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    className="text-red-700 underline dark:text-red-400"
                    onClick={() =>
                      setAsking({
                        title: "Delete this template?",
                        yes: "Delete template",
                        body: t.name,
                        act: () =>
                          setTemplates((l) =>
                            (list(l).length ? list(l) : templates).filter(
                              (x) => x.id !== t.id,
                            ),
                          ),
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {view === "calls" && <CallCenter call={callNo} />}
      {view === "complaints" && <CustomerComplaintsLog />}
      {view === "settings" && (
        <MessageServices stationId={stationId} country={country} />
      )}

      {asking && (
        <Ask
          title={asking.title}
          yes={asking.yes}
          onNo={() => setAsking(null)}
          onYes={() => {
            asking.act();
            setAsking(null);
          }}
        >
          {asking.body}
        </Ask>
      )}
    </div>
  );
}

function SearchBox({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div className="relative min-w-[12rem] flex-1">
      <Search
        size={16}
        className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
      />
      <input
        aria-label={label}
        placeholder="Name or number"
        className={`${inputClass} pl-9`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function Result({ m }: { m: Message }) {
  const [label, tone] =
    m.status === "failed"
      ? ["not sent", "text-red-700 dark:text-red-400"]
      : m.status === "pending"
        ? ["not confirmed", "text-amber-800 dark:text-amber-300"]
        : ["sent", "text-emerald-700 dark:text-emerald-400"];
  return <span className={`block font-semibold ${tone}`}>{label}</span>;
}

type Sent = Omit<Message, "id" | "timestamp" | "sentBy">;

function Compose({
  draft,
  people,
  templates,
  config,
  country,
  station,
  money,
  onClose,
  onSaved,
}: {
  draft: Draft;
  people: Person[];
  templates: Template[];
  config: CommConfig;
  country: string;
  station: string;
  money: (n: number) => string;
  onClose: () => void;
  onSaved: (m: Sent[]) => void;
}) {
  const [d, setD] = useState(draft);
  const [add, setAdd] = useState("");
  const [busy, setBusy] = useState(0);
  /** With no service, one at a time in the phone's own app. */
  const [byHand, setByHand] = useState<number | null>(null);
  const auto = isReady(config, d.channel);
  const addressOf = (p: Person) => (d.channel === "email" ? p.email : p.phone);
  const reach = d.to.filter((p) => addressOf(p) && !p.contact?.quiet);
  const left = d.to.length - reach.length;
  const textFor = (p?: Person) =>
    fillIn(d.text, {
      name: p?.name || "",
      balance: money(p?.owes || 0),
      station,
      date: new Date().toLocaleDateString("en-GB", { dateStyle: "medium" }),
    }).trim();
  const size = smsParts(textFor(reach[0]));
  const made = (
    p: Person,
    status: Message["status"],
    error?: string,
  ): Sent => ({
    contactId: p.id,
    name: p.name,
    to: addressOf(p),
    type: d.channel,
    content: textFor(p),
    ...(d.channel === "email" && {
      subject: fillIn(d.subject, { name: p.name, station }),
    }),
    status,
    ...(error && { error }),
  });

  const ready = (): boolean => {
    if (!d.text.trim()) toastError("Write the message first.");
    else if (!reach.length)
      toastError(
        d.to.length
          ? `None of them has ${d.channel === "email" ? "an email address" : "a phone number"}.`
          : "Choose who it goes to.",
      );
    else return true;
    return false;
  };
  const send = async () => {
    if (!ready()) return;
    const out: Sent[] = [];
    setBusy(1);
    for (const p of reach) {
      const r = await sendBy(
        config,
        d.channel,
        {
          to: addressOf(p),
          text: textFor(p),
          subject: made(p, "sent").subject,
        },
        country,
      );
      out.push(made(p, r.ok ? "sent" : "failed", r.error));
      setBusy(out.length + 1);
    }
    setBusy(0);
    onSaved(out);
    const bad = out.filter((m) => m.status === "failed");
    if (!bad.length) toastSuccess(`Sent to ${out.length}.`);
    else
      toastError(
        `${bad.length} of ${out.length} not sent: ${bad[0].error}. See Messages.`,
      );
    onClose();
  };
  const openNext = (i: number) => {
    const p = reach[i];
    openMessage(
      d.channel,
      {
        to: addressOf(p),
        text: textFor(p),
        subject: made(p, "pending").subject,
      },
      country,
    );
    onSaved([made(p, "pending")]);
    if (i + 1 < reach.length) setByHand(i + 1);
    else onClose();
  };

  return (
    <form
      className="card space-y-3"
      aria-label="Write a message"
      onSubmit={(e) => {
        e.preventDefault();
        if (auto) void send();
        else if (ready()) openNext(byHand ?? 0);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        {(Object.keys(CHANNELS) as Channel[]).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={d.channel === c}
            className={`btn ${d.channel === c ? "btn-primary" : "btn-outline"}`}
            onClick={() => {
              setD({ ...d, channel: c });
              setByHand(null);
            }}
          >
            {c === "email" ? <Mail size={16} /> : <MessageSquare size={16} />}
            {CHANNELS[c]}
          </button>
        ))}
        <select
          aria-label="Use a template"
          className={`${inputClass} !w-auto`}
          value=""
          onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            if (t)
              setD({
                ...d,
                text: t.content,
                subject: t.subject || d.subject,
              });
          }}
        >
          <option value="">Use a template</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <Field
        label={`To (${d.to.length})`}
        hint={
          left > 0
            ? `${left} left out: no ${d.channel === "email" ? "email address" : "phone number"}, or asked not to get messages.`
            : undefined
        }
      >
        <input
          className={inputClass}
          list="write-to"
          placeholder="Add a person, or everyone in a group"
          value={add}
          onChange={(e) => {
            const v = e.target.value;
            const g = (Object.keys(GROUPS) as Group[]).find(
              (x) => `All ${GROUPS[x].toLowerCase()}` === v,
            );
            const more =
              v === "All who owe money"
                ? people.filter((p) => p.owes > 0)
                : g
                  ? people.filter((p) => p.groups.includes(g))
                  : people.filter((p) => p.name === v).slice(0, 1);
            if (!more.length) return setAdd(v);
            setAdd("");
            setD({
              ...d,
              to: [
                ...d.to,
                ...more.filter((p) => !d.to.some((x) => x.id === p.id)),
              ],
            });
          }}
        />
      </Field>
      <datalist id="write-to">
        <option value="All who owe money" />
        {Object.values(GROUPS).map((g) => (
          <option key={g} value={`All ${g.toLowerCase()}`} />
        ))}
        {people.map((p) => (
          <option key={p.id} value={p.name}>
            {p.phone || p.email}
          </option>
        ))}
      </datalist>
      {d.to.length > 0 && (
        <div className="flex max-h-32 flex-wrap gap-1 overflow-auto">
          {d.to.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-label={`Take ${p.name} off`}
              className={`rounded-full border border-gray-400 px-2 py-1 text-xs text-gray-900 dark:border-gray-500 dark:text-white ${reach.includes(p) ? "" : "line-through opacity-70"}`}
              onClick={() =>
                setD({ ...d, to: d.to.filter((x) => x.id !== p.id) })
              }
            >
              {p.name} ×
            </button>
          ))}
        </div>
      )}
      {d.channel === "email" && (
        <Field label="Subject">
          <input
            className={inputClass}
            value={d.subject}
            onChange={(e) => setD({ ...d, subject: e.target.value })}
          />
        </Field>
      )}
      <Field
        label="Message"
        hint={
          d.channel === "sms" && size.length > 0
            ? `${size.length} letters, charged as ${size.parts} SMS each${reach.length > 1 ? `, ${size.parts * reach.length} in all` : ""}.`
            : undefined
        }
      >
        <textarea
          rows={4}
          className={inputClass}
          value={d.text}
          onChange={(e) => setD({ ...d, text: e.target.value })}
        />
      </Field>
      <MiniSiteLink variant="inline" />
      {/\{\w+\}/.test(d.text) && reach[0] && (
        <p className="rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-900">
          <span className="font-semibold">{reach[0].name} gets:</span>{" "}
          {textFor(reach[0])}
        </p>
      )}
      {!auto && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Opens ready-written in the {CHANNELS[d.channel]} app, where you press
          send. To send by itself, and to many at once, set up{" "}
          {CHANNELS[d.channel]} under Settings.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn btn-primary" disabled={busy > 0}>
          <Send size={16} />
          {busy > 0
            ? `Sending ${Math.min(busy, reach.length)} of ${reach.length}`
            : auto
              ? `Send${reach.length > 1 ? ` to ${reach.length}` : ""}`
              : reach.length > 1
                ? `Open for ${reach[byHand ?? 0]?.name} (${(byHand ?? 0) + 1} of ${reach.length})`
                : `Open in ${CHANNELS[d.channel]}`}
        </button>
        <button type="button" className="btn btn-outline" onClick={onClose}>
          Close
        </button>
      </div>
    </form>
  );
}

function MessageServices({
  stationId,
  country,
}: {
  stationId?: string;
  country: string;
}) {
  const { data, setData } = useCloudKV<Partial<CommConfig>>(
    "comm_integration_config",
    stationId,
    {},
  );
  const [edits, setEdits] = useState<Partial<CommConfig>>({});
  const c: CommConfig = { ...NO_COMM_CONFIG, ...(data || {}), ...edits };
  const [testing, setTesting] = useState<Channel | null>(null);
  const [testTo, setTestTo] = useState<Partial<Record<Channel, string>>>({});
  const set = (d: Partial<CommConfig>) => setEdits({ ...edits, ...d });
  const field = (
    k: keyof CommConfig,
    label: string,
    secret = false,
    placeholder = "",
  ) => (
    <Field label={label}>
      <input
        type={secret ? "password" : "text"}
        autoComplete="off"
        placeholder={placeholder}
        className={inputClass}
        value={String(c[k] ?? "")}
        onChange={(e) => set({ [k]: e.target.value })}
      />
    </Field>
  );
  const save = () => {
    // Joined with what is saved now: another device may have changed a part.
    setData((now) => ({ ...NO_COMM_CONFIG, ...(now || {}), ...edits }));
    setEdits({});
    toastSuccess("Settings saved.");
  };
  const card = (
    channel: Channel,
    on: "smsEnabled" | "whatsappEnabled" | "emailEnabled",
    body: React.ReactNode,
  ) => {
    const missing = missingFor(c, channel);
    return (
      <section className="card space-y-3" aria-label={CHANNELS[channel]}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{CHANNELS[channel]}</h3>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={c[on]}
              onChange={(e) => set({ [on]: e.target.checked })}
            />
            Send by itself
          </label>
        </div>
        {c[on] && (
          <>
            {body}
            {missing.length > 0 ? (
              <p className="text-sm text-amber-800 dark:text-amber-300">
                Still needed: {missing.join(", ")}.
              </p>
            ) : (
              <div className="flex items-end gap-2">
                <Field
                  label={
                    channel === "email"
                      ? "Test to this email"
                      : "Test to this number"
                  }
                  className="flex-1"
                >
                  <input
                    className={inputClass}
                    value={testTo[channel] || ""}
                    onChange={(e) =>
                      setTestTo({ ...testTo, [channel]: e.target.value })
                    }
                  />
                </Field>
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={!testTo[channel] || testing !== null}
                  onClick={async () => {
                    setTesting(channel);
                    const r = await sendBy(
                      c,
                      channel,
                      {
                        to: testTo[channel]!,
                        subject: "Test",
                        text: `Test from ${c.stationName || "the station"}. It works.`,
                      },
                      country,
                    );
                    setTesting(null);
                    if (r.ok) toastSuccess("Accepted. Look for the message.");
                    else toastError(`Not sent: ${r.error}`);
                  }}
                >
                  {testing === channel ? "Sending" : "Send test"}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    );
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <section className="card space-y-3">
        <h3 className="font-semibold">Sender</h3>
        <div className="grid items-start gap-3 sm:grid-cols-3">
          {field("stationName", "Station name")}
          {field("senderPhone", "Phone")}
          {field("senderEmail", "Email")}
        </div>
      </section>
      {card(
        "sms",
        "smsEnabled",
        <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Service">
            <select
              className={inputClass}
              value={c.smsProvider}
              onChange={(e) => set({ smsProvider: e.target.value })}
            >
              <option value="africa-talking">Africa's Talking</option>
              <option value="twilio">Twilio</option>
              <option value="custom">Other, by web address</option>
            </select>
          </Field>
          {c.smsProvider === "twilio" ? (
            <>
              {field("smsAccountSid", "Account SID")}
              {field("smsAuthToken", "Auth token", true)}
              {field("smsFromNumber", "From number")}
            </>
          ) : c.smsProvider === "custom" ? (
            <>
              {field("smsCustomUrl", "Gateway address", false, "https://")}
              {field("smsApiKey", "API key, if any", true)}
            </>
          ) : (
            <>
              {field("smsApiKey", "API key", true)}
              {field("smsUsername", "Username")}
              {field("smsSender", "Sender ID, if any")}
            </>
          )}
        </div>,
      )}
      {card(
        "whatsapp",
        "whatsappEnabled",
        <>
          <div className="grid items-start gap-3 sm:grid-cols-2">
            {field("whatsappPhone", "Phone number ID")}
            {field("whatsappToken", "Access token", true)}
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300">
            From the WhatsApp Business account at Meta. WhatsApp only lets a
            business write freely to people who wrote to it in the last 24
            hours.
          </p>
        </>,
      )}
      {card(
        "email",
        "emailEnabled",
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <Field label="Service">
            <select
              className={inputClass}
              value={c.emailProvider}
              onChange={(e) => set({ emailProvider: e.target.value })}
            >
              <option value="sendgrid">SendGrid</option>
              <option value="mailgun">Mailgun</option>
              <option value="resend">Resend</option>
            </select>
          </Field>
          {field("emailApiKey", "API key", true)}
          {c.emailProvider === "mailgun" &&
            field("emailDomain", "Mailgun domain")}
        </div>,
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!Object.keys(edits).length}
        >
          <Archive size={16} /> Save settings
        </button>
        {Object.keys(edits).length > 0 && (
          <span className="text-sm">Not saved yet.</span>
        )}
      </div>
    </form>
  );
}
