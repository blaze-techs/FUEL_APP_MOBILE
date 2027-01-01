/** Opening what was chosen or dropped: folders and ZIP files too. */
import { factsOf, placeFor, type Facts } from "@/react-app/lib/document-filing";
import {
  fileDocument,
  listDocuments,
  updateDocumentFolder,
  type DocMetadata,
} from "@/react-app/lib/documentStore";
import { isPicture, printedText } from "@/react-app/lib/file-text";
import { canRead, readDocument } from "@/react-app/lib/intake-read";

const MAX_FILES = 300;
const MAX_UNPACKED = 200_000_000;
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  csv: "text/csv",
  txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
/** Files that computers put into folders by themselves. */
const junk = (path: string) =>
  /(^|\/)(__MACOSX|\.[^/]*|Thumbs\.db|desktop\.ini)(\/|$)/i.test(path);

/** The files inside a ZIP. */
export async function unzip(file: File): Promise<File[]> {
  const { unzipSync } = await import("fflate");
  let size = 0;
  let count = 0;
  const found = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      if (f.name.endsWith("/") || junk(f.name) || !f.originalSize) return false;
      size += f.originalSize;
      count += 1;
      if (count > MAX_FILES || size > MAX_UNPACKED)
        throw new Error(
          `${file.name} is too big to open here. Unpack it and choose the files.`,
        );
      return true;
    },
  });
  return Object.entries(found).map(([path, data]) => {
    const name = path.split("/").pop()!;
    return new File([data as BlobPart], name, {
      type: TYPES[name.toLowerCase().split(".").pop() || ""] || "",
    });
  });
}

export const isZip = (f: File) =>
  /\.zip$/i.test(f.name) || f.type === "application/zip";

/** Everything dropped, with the folders opened. Call it during the event. */
export async function droppedFiles(data: DataTransfer): Promise<File[]> {
  const entries = [...data.items]
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e);
  const plain = [...data.files];
  if (!entries.some((e) => e.isDirectory)) return plain;
  const out: File[] = [];
  const open = async (e: FileSystemEntry): Promise<void> => {
    if (junk(e.name) || out.length >= MAX_FILES) return;
    if (e.isFile) {
      out.push(
        await new Promise<File>((ok, no) =>
          (e as FileSystemFileEntry).file(ok, no),
        ),
      );
      return;
    }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    // A folder is given in parts of 100 until there is nothing left.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((ok, no) =>
        reader.readEntries(ok, no),
      );
      if (!part.length) return;
      for (const x of part) await open(x);
    }
  };
  for (const e of entries) await open(e);
  return out;
}

/** What a document is. With `ai` off only its printed words are looked at. */
export async function examine(
  file: File,
  opts: { ai: boolean; today: string; own: string[] },
): Promise<Facts | null> {
  const base = { name: file.name, uploaded: opts.today, own: opts.own };
  if (canRead(file) && opts.ai) {
    const r = await readDocument(file, { today: opts.today });
    return factsOf({
      ...base,
      text: r.text,
      about: r.about,
      items: r.items,
      sales: r.notebook || !!r.shifts,
      statement: r.statement,
      certificate: r.certificate,
    });
  }
  const text = canRead(file) ? await printedText(file).catch(() => "") : "";
  const facts = factsOf({ ...base, text });
  // A photo nobody looked at: its name alone may say nothing.
  return !text && isPicture(file) && facts.category === "General"
    ? null
    : facts;
}

/** Put a document where it belongs, and say where that is. */
export async function fileAway(
  doc: DocMetadata,
  facts: Facts,
  opts: { stationId: string | null; folders: string[]; keepFolder?: boolean },
): Promise<string> {
  const filed = (await listDocuments({ stationId: opts.stationId })).filter(
    (d) => d.id !== doc.id,
  );
  const place = opts.keepFolder
    ? { folder: doc.folderPath || "", along: [] }
    : placeFor(facts, filed, opts.folders);
  await fileDocument(doc, facts, place.folder);
  for (const id of place.along) await updateDocumentFolder(id, place.folder);
  return place.folder;
}
