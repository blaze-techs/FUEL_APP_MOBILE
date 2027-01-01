/* Document Center: files of the station, opened on upload and put into folders
 * by what they say. The rules are in lib/document-filing.ts. */
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Loader2,
  Pencil,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DocumentConverter from "@/react-app/components/DocumentConverter";
import SubTabBar from "@/react-app/components/SubTabBar";
import {
  Ask,
  Empty,
  Field,
  inputClass,
  Stat,
} from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { useStations } from "@/react-app/context/StationContext";
import { useSubTabDeepLink } from "@/react-app/hooks/useSubTabDeepLink";
import type { Facts } from "@/react-app/lib/document-filing";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  droppedFiles,
  examine,
  fileAway,
  isZip,
  unzip,
} from "@/react-app/lib/document-upload";
import {
  CATEGORIES,
  deleteDocument,
  deleteFolder,
  getDocument,
  getSavedFolders,
  inFolder,
  listDocuments,
  renameDocument,
  renameFolder,
  saveDocument,
  updateDocumentFolder,
  updateSavedFolders,
  type DocMetadata,
} from "@/react-app/lib/documentStore";
import {
  canRead,
  readsUploads,
  requestIntake,
  setReadsUploads,
} from "@/react-app/lib/intake-read";
import { toastError, toastInfo, toastSuccess } from "@/react-app/lib/toast";

/** Photos are sent to the AI reader one by one, and not by the hundred. */
const AI_AT_ONCE = 10;
const PER_FOLDER = 20;
const MAX_SIZE = 100_000_000;

interface Item {
  id: string;
  name: string;
  state: "waiting" | "storing" | "reading" | "filed" | "error";
  folder?: string;
  error?: string;
}

const size = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${(bytes / 1024).toFixed(1)} KB`
      : bytes < 1073741824
        ? `${(bytes / 1048576).toFixed(1)} MB`
        : `${(bytes / 1073741824).toFixed(1)} GB`;
const day = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const iconOf = (d: DocMetadata) =>
  d.type.startsWith("image/")
    ? ImageIcon
    : /\.(xlsx?|csv)$/i.test(d.name)
      ? FileSpreadsheet
      : /\.(zip|rar)$/i.test(d.name)
        ? Archive
        : /\.(pdf|docx?|txt)$/i.test(d.name)
          ? FileText
          : FileIcon;
const sorted = (d: DocMetadata) => d.tags.some((t) => t.startsWith("~"));
const label = (path: string) => path.split("/").pop() || path;

async function openFile(doc: DocMetadata): Promise<File | null> {
  const r = await getDocument(doc.id).catch(() => null);
  if (!r) {
    toastError(`Could not open ${doc.name}. Check your connection.`);
    return null;
  }
  return new File([r.data], doc.name, { type: doc.type });
}

async function download(doc: DocMetadata) {
  const file = await openFile(doc);
  if (!file) return;
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = doc.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function FolderSelect({
  value,
  folders,
  onChange,
  ...rest
}: {
  value: string;
  folders: string[];
  onChange: (f: string) => void;
  "aria-label"?: string;
}) {
  return (
    <select
      {...rest}
      className={inputClass}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Not in a folder</option>
      {folders.map((f) => (
        <option key={f} value={f}>
          {f.split("/").join(" / ")}
        </option>
      ))}
    </select>
  );
}

/** One document, opened. */
function Viewer({
  doc,
  folders,
  onClose,
  onChanged,
  onDelete,
}: {
  doc: DocMetadata;
  folders: string[];
  onClose: () => void;
  onChanged: () => Promise<void>;
  onDelete: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState(doc.name);

  useEffect(() => {
    let made = "";
    let gone = false;
    setLoading(true);
    void openFile(doc).then(async (f) => {
      if (gone || !f) return setLoading(false);
      setFile(f);
      if (/^(image\/|application\/pdf)/.test(doc.type)) {
        made = URL.createObjectURL(f);
        setUrl(made);
      } else if (canRead(f)) {
        const { printedText } = await import("@/react-app/lib/file-text");
        const t = await printedText(f).catch(() => "");
        if (!gone) setText(t.slice(0, 100_000));
      }
      if (!gone) setLoading(false);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [doc.id]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const act = async (work: () => Promise<void>, done: string) => {
    try {
      await work();
      await onChanged();
      toastSuccess(done);
    } catch (e) {
      toastError(e instanceof Error ? e.message : "That did not work.");
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={doc.name}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white text-gray-900 dark:bg-gray-800 dark:text-white">
        <div className="flex items-start gap-3 border-b border-gray-200 p-3 dark:border-gray-700">
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold">{doc.name}</p>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {[
                doc.summary,
                doc.category === "General" ? "" : doc.category,
                size(doc.size),
                day(doc.uploadedAt),
              ]
                .filter(Boolean)
                .join(", ")}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="p-2"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        <div className="min-h-[10rem] flex-1 overflow-auto bg-gray-100 dark:bg-gray-900">
          {loading ? (
            <p className="flex items-center justify-center gap-2 p-10">
              <Loader2 size={18} className="animate-spin" /> Opening
            </p>
          ) : url && doc.type.startsWith("image/") ? (
            <img src={url} alt={doc.name} className="mx-auto max-w-full" />
          ) : url ? (
            <iframe src={url} title={doc.name} className="h-[60vh] w-full" />
          ) : text ? (
            <pre className="whitespace-pre-wrap break-words p-4 text-sm">
              {text}
            </pre>
          ) : (
            <p className="p-10 text-center text-sm">
              This kind of file cannot be shown here. Download it to open it.
            </p>
          )}
        </div>
        <div className="space-y-3 border-t border-gray-200 p-3 dark:border-gray-700">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => {
                  const n = name.trim();
                  if (!n) return setName(doc.name);
                  if (n !== doc.name)
                    void act(() => renameDocument(doc.id, n), "Name changed.");
                }}
              />
            </Field>
            <Field label="Folder">
              <FolderSelect
                value={doc.folderPath || ""}
                folders={folders}
                onChange={(f) =>
                  void act(
                    () => updateDocumentFolder(doc.id, f),
                    f ? `Moved to ${f}.` : "Taken out of its folder.",
                  )
                }
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void download(doc)}
            >
              <Download size={16} /> Download
            </button>
            <button
              type="button"
              className="btn btn-outline"
              disabled={!file}
              onClick={() => {
                if (!file) return;
                if (!canRead(file))
                  return toastInfo(
                    "This kind of file has no records that can be read.",
                  );
                requestIntake({ files: [file], asked: true });
                onClose();
              }}
            >
              <ScanText size={16} /> Send its data to the tabs
            </button>
            <button
              type="button"
              className="btn btn-outline text-red-700 dark:text-red-400"
              onClick={onDelete}
            >
              <Trash2 size={16} /> Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Library() {
  const { user } = useAuth();
  const { currentStation } = useStations();
  const stationId = currentStation?.id ?? null;
  const [docs, setDocs] = useState<DocMetadata[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [sorting, setSorting] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [order, setOrder] = useState<"date" | "name" | "size">("date");
  const [target, setTarget] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [viewing, setViewing] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<DocMetadata[] | null>(null);
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [naming, setNaming] = useState<{ old: string; name: string } | null>(
    null,
  );
  const [over, setOver] = useState(false);
  const [reads, setReads] = useState(readsUploads);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const station = useRef(stationId);
  station.current = stationId;

  const load = useCallback(async () => {
    const [d, f] = await Promise.all([
      listDocuments({ stationId }),
      getSavedFolders(stationId).catch(() => []),
    ]);
    if (station.current !== stationId) return;
    setDocs(d);
    setSaved(f);
    setLoaded(true);
  }, [stationId]);
  useEffect(() => {
    setDocs([]);
    setSaved([]);
    setLoaded(false);
    setPicked(new Set());
    setViewing(null);
    setTarget("");
    if (user) void load();
  }, [load, user]);

  /** Every folder, with the ones above it. */
  const folders = useMemo(() => {
    const all = new Set<string>();
    for (const path of [...saved, ...docs.map((d) => d.folderPath || "")])
      path
        .split("/")
        .forEach((_, i, parts) => all.add(parts.slice(0, i + 1).join("/")));
    all.delete("");
    return [...all].sort((a, b) => {
      // Level by level, so a folder and the ones inside it stay together.
      const x = a.split("/");
      const y = b.split("/");
      for (let i = 0; i < Math.min(x.length, y.length); i++)
        if (x[i] !== y[i]) return x[i].localeCompare(y[i]);
      return x.length - y.length;
    });
  }, [saved, docs]);
  const foldersNow = useRef(folders);
  foldersNow.current = folders;

  const own = useMemo(
    () => [currentStation?.name || "", user?.name || ""].filter(Boolean),
    [currentStation?.name, user?.name],
  );

  /* ---- Uploading ---- */
  const busy = useRef(false);
  const queue = useRef<Array<{ id: string; file: File; target: string }>>([]);
  const patch = (id: string, d: Partial<Item>) =>
    setItems((list) => list.map((x) => (x.id === id ? { ...x, ...d } : x)));

  const work = async () => {
    if (busy.current) return;
    busy.current = true;
    const forStation = stationId;
    try {
      // Store everything first: nothing is lost when the reading fails.
      const stored: Array<{
        id: string;
        file: File;
        doc: DocMetadata;
        kept: boolean;
        facts: Promise<Facts | null>;
      }> = [];
      let sent = 0;
      // Three are read at a time, while the next ones are being stored.
      let running = 0;
      const waiting: Array<() => void> = [];
      const inTurn = async <T,>(job: () => Promise<T>): Promise<T> => {
        if (running >= 3) await new Promise<void>((go) => waiting.push(go));
        running += 1;
        try {
          return await job();
        } finally {
          running -= 1;
          waiting.shift()?.();
        }
      };
      while (queue.current.length || stored.length) {
        const next = queue.current.shift();
        if (next) {
          patch(next.id, { state: "storing" });
          try {
            if (next.file.size > MAX_SIZE)
              throw new Error("Bigger than 100 MB.");
            const doc = await saveDocument(next.file, {
              stationId: forStation,
              folderPath: next.target,
            });
            const ai = readsUploads() && sent < AI_AT_ONCE;
            if (ai) sent += 1;
            const facts = inTurn(() =>
              examine(next.file, { ai, today: todayLocalISO(), own }),
            );
            // Dealt with below, when it is this file's turn.
            facts.catch(() => {});
            stored.push({ ...next, doc, kept: !!next.target, facts });
            patch(next.id, { state: "reading" });
          } catch (e) {
            patch(next.id, {
              state: "error",
              error: e instanceof Error ? e.message : "Not saved.",
            });
          }
          if (!queue.current.length) await load();
          continue;
        }
        const s = stored.shift()!;
        try {
          const facts = await s.facts;
          const folder = facts
            ? await fileAway(s.doc, facts, {
                stationId: forStation,
                folders: foldersNow.current,
                keepFolder: s.kept,
              })
            : s.doc.folderPath || "";
          patch(s.id, { state: "filed", folder });
        } catch (e) {
          patch(s.id, {
            state: "filed",
            folder: s.doc.folderPath || "",
            error: e instanceof Error ? e.message : "Not read.",
          });
        }
        await load();
      }
    } finally {
      busy.current = false;
    }
  };

  const add = async (files: File[], offer = false) => {
    const list: File[] = [];
    for (const f of files) {
      if (!isZip(f)) {
        list.push(f);
        continue;
      }
      try {
        const inside = await unzip(f);
        list.push(...(inside.length ? inside : [f]));
        offer = true;
      } catch (e) {
        toastError(
          e instanceof Error && /too big/.test(e.message)
            ? e.message
            : `${f.name} could not be opened. It is stored as it is.`,
        );
        list.push(f);
      }
    }
    if (!list.length) return;
    const made = list.map((file) => ({
      id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      target,
    }));
    queue.current.push(...made);
    setItems((now) => [
      ...now.filter((x) => x.state !== "filed"),
      ...made.map((m) => ({
        id: m.id,
        name: m.file.name,
        state: "waiting" as const,
      })),
    ]);
    // Files from a folder or ZIP: the records reader did not see these.
    if (offer && readsUploads())
      requestIntake({ files: list.filter(canRead).slice(0, AI_AT_ONCE) });
    void work();
  };

  /* ---- Sorting what is there already ---- */
  const loose = docs.filter((d) => !d.folderPath || !sorted(d));
  const sortAll = async () => {
    if (busy.current) return;
    busy.current = true;
    let done = 0;
    let sent = 0;
    try {
      for (const d of loose) {
        setSorting(`${done + 1} of ${loose.length}: ${d.name}`);
        const file = await openFile(d);
        if (!file) continue;
        const ai = readsUploads() && sent < AI_AT_ONCE && canRead(file);
        if (ai) sent += 1;
        const facts = await examine(file, {
          ai,
          today: d.uploadedAt.slice(0, 10),
          own,
        }).catch(() => null);
        if (!facts) continue;
        await fileAway(d, facts, {
          stationId,
          folders: foldersNow.current,
          // One that a person put somewhere stays there.
          keepFolder: !!d.folderPath,
        });
        done += 1;
      }
      toastSuccess(
        done < loose.length
          ? `${done} sorted. Press again for the other ${loose.length - done}.`
          : `${done} sorted.`,
      );
    } catch (e) {
      toastError(e instanceof Error ? e.message : "The sorting stopped.");
    } finally {
      busy.current = false;
      setSorting("");
      await load();
    }
  };

  /* ---- Folders and files ---- */
  const attempt = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toastSuccess(done);
      return true;
    } catch (e) {
      toastError(e instanceof Error ? e.message : "That did not work.");
      return false;
    } finally {
      await load();
    }
  };
  const saveName = async () => {
    if (!naming) return;
    const name = naming.name
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .join("/");
    if (!name) return toastError("Enter a folder name.");
    if (name === naming.old) return setNaming(null);
    if (folders.some((f) => f.toLowerCase() === name.toLowerCase()))
      return toastError("There is a folder with this name.");
    if (naming.old && inFolder(name, naming.old))
      return toastError("A folder cannot go inside itself.");
    const ok = await attempt(
      () =>
        naming.old
          ? renameFolder(naming.old, name, { stationId })
          : updateSavedFolders((l) => [...l, name], stationId),
      naming.old ? "Folder renamed." : "Folder made.",
    );
    if (ok) setNaming(null);
  };

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return docs
      .filter((d) => {
        if (category !== "All" && d.category !== category) return false;
        const all =
          `${d.name} ${d.category} ${d.summary} ${d.folderPath} ${d.tags.join(" ")}`.toLowerCase();
        return q.every((w) => all.includes(w));
      })
      .sort((a, b) =>
        order === "name"
          ? a.name.localeCompare(b.name)
          : order === "size"
            ? b.size - a.size
            : b.uploadedAt.localeCompare(a.uploadedAt),
      );
  }, [docs, search, category, order]);
  const filtered = search.trim() !== "" || category !== "All";
  const view = docs.find((d) => d.id === viewing);
  const waiting = items.filter(
    (x) => x.state !== "filed" && x.state !== "error",
  ).length;

  const row = (d: DocMetadata) => {
    const Icon = iconOf(d);
    return (
      <li key={d.id} className="flex items-center gap-2 py-1.5">
        <input
          type="checkbox"
          aria-label={`Choose ${d.name}`}
          checked={picked.has(d.id)}
          onChange={() =>
            setPicked((s) => {
              const n = new Set(s);
              if (!n.delete(d.id)) n.add(d.id);
              return n;
            })
          }
        />
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-left hover:bg-gray-100 dark:hover:bg-gray-700"
          onClick={() => setViewing(d.id)}
        >
          <Icon
            size={18}
            className="shrink-0 text-gray-500 dark:text-gray-300"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{d.name}</span>
            <span className="block truncate text-xs text-gray-600 dark:text-gray-300">
              {[d.summary || d.category, size(d.size), day(d.uploadedAt)].join(
                ", ",
              )}
            </span>
          </span>
          <Eye size={16} className="shrink-0" aria-hidden />
        </button>
        <button
          type="button"
          className="p-2"
          aria-label={`Download ${d.name}`}
          onClick={() => void download(d)}
        >
          <Download size={16} />
        </button>
        <button
          type="button"
          className="p-2 text-red-600"
          aria-label={`Delete ${d.name}`}
          onClick={() => setDeleting([d])}
        >
          <Trash2 size={16} />
        </button>
      </li>
    );
  };
  const files = (path: string) => {
    const list = shown.filter((d) => (d.folderPath || "") === path);
    const most = limits[path] || PER_FOLDER;
    return (
      <>
        <ul>{list.slice(0, most).map(row)}</ul>
        {list.length > most && (
          <button
            type="button"
            className="py-1 text-sm underline"
            onClick={() => setLimits({ ...limits, [path]: most + PER_FOLDER })}
          >
            Show more ({list.length - most} left)
          </button>
        )}
      </>
    );
  };

  return (
    <div className="space-y-4">
      <div
        className={`card space-y-3 border-2 border-dashed ${over ? "!border-amber-600 bg-amber-50 dark:bg-amber-950/40" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const dirs = [...e.dataTransfer.items].some(
            (i) => i.webkitGetAsEntry?.()?.isDirectory,
          );
          void droppedFiles(e.dataTransfer).then((f) => add(f, dirs));
        }}
        onPaste={(e) => {
          const f = [...e.clipboardData.files];
          if (f.length) void add(f, true);
        }}
        tabIndex={0}
      >
        <p className="text-sm">
          Each file is opened and put in a folder by what it says. Files of the
          same kind go together. Drop or paste files, folders or a ZIP here.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => fileInput.current?.click()}
          >
            <Upload size={16} /> Select Files
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => folderInput.current?.click()}
          >
            <FolderUp size={16} /> Select Folder
          </button>
          <Field label="Put in" className="min-w-[12rem]">
            <select
              className={inputClass}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            >
              <option value="">The folder that fits</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f.split("/").join(" / ")}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="hidden"
          aria-label="Files to keep"
          onChange={(e) => {
            const f = [...(e.target.files || [])];
            e.target.value = "";
            void add(f);
          }}
        />
        <input
          ref={folderInput}
          type="file"
          // @ts-expect-error - not in React's types, but browsers have it
          webkitdirectory=""
          multiple
          className="hidden"
          aria-label="Folder to keep"
          onChange={(e) => {
            const f = [...(e.target.files || [])].filter(
              (x) => !x.name.startsWith("."),
            );
            e.target.value = "";
            void add(f);
          }}
        />
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={reads}
            onChange={(e) => {
              setReads(e.target.checked);
              setReadsUploads(e.target.checked);
            }}
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <span>
            Read files with AI, here and in the other tabs. Needed for photos
            and scans. Records found are offered to you to check and save. Off:
            only printed words are looked at, on this device.
          </span>
        </label>
      </div>

      {items.length > 0 && (
        <div className="card !p-3" aria-live="polite">
          <div className="mb-1 flex items-center justify-between">
            <p className="text-sm font-semibold">
              {waiting ? `${waiting} to go` : "Done"}
            </p>
            {!waiting && (
              <button
                type="button"
                className="text-sm underline"
                onClick={() => setItems([])}
              >
                Close
              </button>
            )}
          </div>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
            {items.map((x) => (
              <li key={x.id} className="flex items-center gap-2">
                {(x.state === "storing" || x.state === "reading") && (
                  <Loader2 size={14} className="shrink-0 animate-spin" />
                )}
                <span className="min-w-0 flex-1 truncate">{x.name}</span>
                <span
                  className={
                    x.state === "error"
                      ? "text-red-700 dark:text-red-400"
                      : "text-gray-600 dark:text-gray-300"
                  }
                >
                  {x.state === "filed"
                    ? x.folder
                      ? `in ${x.folder.split("/").join(" / ")}`
                      : "kept, not sorted"
                    : x.state === "error"
                      ? x.error
                      : x.state}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Documents" value={docs.length} />
        <Stat label="Folders" value={folders.length} />
        <Stat
          label="Not sorted yet"
          value={loose.length}
          tone={loose.length ? "warn" : "plain"}
        />
        <Stat
          label="Space used"
          value={size(docs.reduce((s, d) => s + d.size, 0))}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <input
            aria-label="Search documents"
            placeholder="Name, company, or a word inside"
            className={`${inputClass} pl-9`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Kind of document"
          className={`${inputClass} !w-auto`}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c === "All"
                ? "All kinds"
                : `${c} (${docs.filter((d) => d.category === c).length})`}
            </option>
          ))}
        </select>
        <select
          aria-label="Order"
          className={`${inputClass} !w-auto`}
          value={order}
          onChange={(e) => setOrder(e.target.value as typeof order)}
        >
          <option value="date">Newest first</option>
          <option value="name">By name</option>
          <option value="size">Biggest first</option>
        </select>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => setNaming({ old: "", name: "" })}
        >
          <FolderPlus size={16} /> New Folder
        </button>
        {(loose.length > 0 || sorting) && (
          <button
            type="button"
            className="btn btn-outline"
            disabled={!!sorting || waiting > 0}
            onClick={() => void sortAll()}
          >
            {sorting ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <Sparkles size={16} />
            )}{" "}
            Sort {loose.length} by content
          </button>
        )}
      </div>
      {sorting && <p className="truncate text-sm">Reading {sorting}</p>}

      {naming && (
        <form
          className="card flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveName();
          }}
        >
          <Field
            label={naming.old ? "New name" : "Folder name"}
            hint="For a folder in a folder write Invoices/Rift Fuels"
            className="min-w-[14rem] flex-1"
          >
            <input
              autoFocus
              className={inputClass}
              value={naming.name}
              onChange={(e) => setNaming({ ...naming, name: e.target.value })}
            />
          </Field>
          <button type="submit" className="btn btn-primary">
            Save folder
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setNaming(null)}
          >
            Cancel
          </button>
        </form>
      )}

      {picked.size > 0 && (
        <div className="card flex flex-wrap items-center gap-2 !p-3">
          <span className="text-sm font-semibold">{picked.size} chosen</span>
          <div className="min-w-[12rem]">
            <select
              aria-label="Move chosen to"
              className={inputClass}
              value=""
              onChange={(e) => {
                const f = e.target.value === "-" ? "" : e.target.value;
                void attempt(async () => {
                  for (const id of picked) await updateDocumentFolder(id, f);
                }, `${picked.size} moved.`).then(() => setPicked(new Set()));
              }}
            >
              <option value="">Move to</option>
              <option value="-">Not in a folder</option>
              {folders.map((f) => (
                <option key={f} value={f}>
                  {f.split("/").join(" / ")}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="btn btn-outline text-red-700 dark:text-red-400"
            onClick={() => setDeleting(docs.filter((d) => picked.has(d.id)))}
          >
            <Trash2 size={16} /> Delete
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setPicked(new Set())}
          >
            Clear
          </button>
        </div>
      )}

      {!loaded ? (
        <p className="flex items-center gap-2 p-4 text-sm">
          <Loader2 size={16} className="animate-spin" /> Loading documents
        </p>
      ) : docs.length === 0 && folders.length === 0 ? (
        <Empty>
          No documents yet. Upload one and its folder is made for you.
        </Empty>
      ) : filtered && shown.length === 0 ? (
        <Empty>No document matches.</Empty>
      ) : (
        <div className="card !p-2">
          {folders.map((path) => {
            const parts = path.split("/");
            // Inside a closed folder nothing shows, unless it was searched for.
            if (
              !filtered &&
              parts.some(
                (_, i) => i > 0 && closed.has(parts.slice(0, i).join("/")),
              )
            )
              return null;
            const count = shown.filter((d) =>
              inFolder(d.folderPath || "", path),
            ).length;
            if (filtered && !count) return null;
            const isOpen = filtered || !closed.has(path);
            return (
              <div
                key={path}
                style={{ marginLeft: Math.min(parts.length - 1, 4) * 16 }}
              >
                <div className="flex items-center">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-700"
                    onClick={() =>
                      setClosed((s) => {
                        const n = new Set(s);
                        if (!n.delete(path)) n.add(path);
                        return n;
                      })
                    }
                  >
                    {isOpen ? (
                      <ChevronDown size={16} className="shrink-0" />
                    ) : (
                      <ChevronRight size={16} className="shrink-0" />
                    )}
                    {isOpen ? (
                      <FolderOpen
                        size={18}
                        className="shrink-0 text-amber-600"
                      />
                    ) : (
                      <Folder size={18} className="shrink-0 text-amber-600" />
                    )}
                    <span className="truncate font-semibold">
                      {label(path)}
                    </span>
                    <span className="shrink-0 text-sm text-gray-600 dark:text-gray-300">
                      {count} {count === 1 ? "file" : "files"}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="p-2"
                    aria-label={`Rename folder ${path}`}
                    onClick={() => setNaming({ old: path, name: path })}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="p-2 text-red-600"
                    aria-label={`Delete folder ${path}`}
                    onClick={() => setDeletingFolder(path)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {isOpen && <div className="ml-6">{files(path)}</div>}
              </div>
            );
          })}
          {shown.some((d) => !d.folderPath) && (
            <div>
              <p className="px-1 py-2 font-semibold">Not in a folder</p>
              <div className="ml-6">{files("")}</div>
            </div>
          )}
        </div>
      )}

      {view && (
        <Viewer
          key={view.id + view.name}
          doc={view}
          folders={folders}
          onClose={() => setViewing(null)}
          onChanged={load}
          onDelete={() => {
            setViewing(null);
            setDeleting([view]);
          }}
        />
      )}
      {deleting && (
        <Ask
          title={
            deleting.length === 1
              ? "Delete this document?"
              : `Delete ${deleting.length} documents?`
          }
          yes="Delete"
          onNo={() => setDeleting(null)}
          onYes={() => {
            const list = deleting;
            setDeleting(null);
            void attempt(
              async () => {
                for (const d of list) await deleteDocument(d.id);
              },
              list.length === 1 ? "Deleted." : `${list.length} deleted.`,
            ).then(() => setPicked(new Set()));
          }}
        >
          {deleting.length === 1 ? deleting[0].name : "They"} cannot be brought
          back.
        </Ask>
      )}
      {deletingFolder && (
        <Ask
          title={`Delete the folder ${label(deletingFolder)}?`}
          yes="Delete folder"
          onNo={() => setDeletingFolder(null)}
          onYes={() => {
            const f = deletingFolder;
            setDeletingFolder(null);
            void attempt(
              () => deleteFolder(f, { stationId }),
              "Folder deleted. Its files are kept.",
            );
          }}
        >
          Its files are kept and show under "Not in a folder".
        </Ask>
      )}
    </div>
  );
}

export default function DocumentCenter() {
  const [view, setView] = useState<"documents" | "converter">("documents");
  // Deep-link: search and the assistant can jump straight into a sub-tab.
  useSubTabDeepLink("documents", setView);
  return (
    <div className="space-y-5">
      <h2 className="flex items-center gap-3 text-2xl font-bold">
        <FolderOpen size={24} className="text-amber-600 dark:text-amber-400" />
        Document Center
      </h2>
      <SubTabBar
        tabs={[
          { id: "documents", label: "Documents", icon: FolderOpen },
          { id: "converter", label: "Document Converter", icon: FileText },
        ]}
        active={view}
        onChange={(id) => setView(id as typeof view)}
      />
      {view === "converter" ? <DocumentConverter /> : <Library />}
    </div>
  );
}
