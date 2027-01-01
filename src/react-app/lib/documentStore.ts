// Supabase Storage + user_documents-backed document storage for FuelPro
// Document Center. Files are stored as binary objects in the fuelpro-files
// Storage bucket and metadata in the user_documents table — both sync
// cross-device (RLS by owner_id = auth.uid()). This replaces the previous
// IndexedDB implementation which was browser-local and did NOT sync.
import { getSupabaseClient } from "@/supabase/client";
import {
  compressBlob,
  compressedFilePath,
  isCompressibleMimeType,
  isCompressedPath,
  decompressBlob,
} from "@/react-app/lib/compression";
import cloudStorageService from "./cloud-storage-service";
import { shownTags, tagsOf, type Facts } from "./document-filing";

const BUCKET = "fuelpro-files";

interface DocMetadata {
  id: string;
  name: string;
  size: number;
  type: string;
  category: string;
  tags: string[];
  uploadedAt: string;
  updatedAt: string;
  folderPath?: string;
  /** What it is, in a few words. */
  summary?: string;
  thumbnail?: string;
  stationId?: string | null;
}

/** Row shape in the user_documents table. */
interface DocRow {
  id: string;
  owner_id: string;
  station_id: string | null;
  file_name: string;
  file_path: string;
  file_type: string;
  file_size: number;
  mime_type: string | null;
  category: string | null;
  description: string | null;
  storage_bucket: string | null;
  created_at: string;
  updated_at: string;
  tags: string[] | null;
  folder_path: string | null;
  thumbnail: string | null;
}

function rowToMeta(r: DocRow): DocMetadata {
  return {
    id: r.id,
    name: r.file_name,
    size: r.file_size || 0,
    type: r.mime_type || r.file_type || "application/octet-stream",
    category: r.category || "General",
    tags: Array.isArray(r.tags) ? r.tags : [],
    uploadedAt: r.created_at,
    updatedAt: r.updated_at || r.created_at,
    folderPath: r.folder_path || "",
    summary: r.description || "",
    thumbnail: r.thumbnail || undefined,
    stationId: r.station_id,
  };
}

export async function saveDocument(
  file: File,
  opts?: {
    folderPath?: string;
    thumbnail?: string;
    stationId?: string | null;
  },
): Promise<DocMetadata> {
  const supabase = getSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated — cannot upload document.");

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const baseFilePath = `documents/${user.id}/${Date.now()}-${safeName}`;

  // Gzip text-based files to save Storage space (see compression.ts). Binary
  // formats (images/PDF/video) are stored as-is. The .gz suffix lets the
  // download path transparently decompress.
  const shouldCompress = isCompressibleMimeType(file.type || "", file.name);
  let uploadBlob: Blob = file;
  let filePath = baseFilePath;
  let storedSize = file.size;
  let storedContentType = file.type || undefined;
  if (shouldCompress) {
    try {
      uploadBlob = await compressBlob(file);
      filePath = compressedFilePath(baseFilePath);
      storedSize = uploadBlob.size;
      storedContentType = "application/gzip";
    } catch {
      uploadBlob = file;
    }
  }

  // 1. Upload the file binary to Storage.
  const { error: upErr } = await supabase.storage
    .from(BUCKET)
    .upload(filePath, uploadBlob, {
      cacheControl: "3600",
      upsert: false,
      contentType: storedContentType,
    });
  if (upErr) throw new Error(`Storage upload failed: ${upErr.message}`);

  // 2. Insert metadata into user_documents.
  const { data, error: dbErr } = await supabase
    .from("user_documents")
    .insert({
      owner_id: user.id,
      station_id: opts?.stationId || null,
      file_name: file.name,
      file_path: filePath,
      file_type: file.type || "application/octet-stream",
      file_size: storedSize,
      mime_type: file.type || null,
      category: "General",
      storage_bucket: BUCKET,
      tags: fileTags(file.name),
      folder_path: opts?.folderPath || "",
      thumbnail: opts?.thumbnail || null,
    })
    .select()
    .single();

  if (dbErr) {
    // Rollback the Storage upload so we don't leave orphaned files.
    await supabase.storage
      .from(BUCKET)
      .remove([filePath])
      .catch(() => {});
    throw new Error(`Metadata insert failed: ${dbErr.message}`);
  }

  return rowToMeta(data as DocRow);
}

export async function getDocument(
  id: string,
): Promise<{ meta: DocMetadata; data: ArrayBuffer } | null> {
  const supabase = getSupabaseClient();
  const { data: row, error } = await supabase
    .from("user_documents")
    .select("*")
    .eq("id", id)
    .single();
  if (error || !row) return null;

  const r = row as DocRow;
  const meta = rowToMeta(r);
  const { data: stored, error: readError } = await supabase.storage
    .from(BUCKET)
    .download(r.file_path);
  // An empty file here would open as a blank document and hide the failure.
  if (readError || !stored)
    throw new Error(readError?.message || "The file could not be opened");
  // Transparently decompress gzip-compressed uploads (.gz path suffix).
  if (isCompressedPath(r.file_path)) {
    try {
      const decompressed = await decompressBlob(stored);
      const buf = await decompressed.arrayBuffer();
      return { meta, data: buf };
    } catch {
      // decompression failed — return raw bytes as a last resort
    }
  }
  const data = await stored.arrayBuffer();
  return { meta, data };
}

export async function listDocuments(opts?: {
  stationId?: string | null;
  throwOnFailure?: boolean;
}): Promise<DocMetadata[]> {
  const supabase = getSupabaseClient();
  const out: DocMetadata[] = [];
  // The server gives at most 1000 at a time.
  for (let from = 0; ; from += 1000) {
    let query = supabase
      .from("user_documents")
      .select("*")
      .order("created_at", { ascending: false })
      .range(from, from + 999);
    // Station scoping (sub-user isolation). No station: user-level docs only.
    query = opts?.stationId
      ? query.eq("station_id", opts.stationId)
      : query.is("station_id", null);
    const { data, error } = await query;
    if (error || !data) {
      if (opts?.throwOnFailure)
        throw new Error(error?.message || "The documents could not be read");
      return out;
    }
    out.push(...(data as DocRow[]).map(rowToMeta));
    if (data.length < 1000) return out;
  }
}

const FOLDERS_KEY = "document_folders";

/**
 * Folders the user made. Files carry their own folder name, so without this
 * list a folder with no files yet disappeared on the next load.
 */
export async function getSavedFolders(
  stationId?: string | null,
): Promise<string[]> {
  const saved = await cloudStorageService.get<unknown>(
    FOLDERS_KEY,
    stationId || undefined,
  );
  return Array.isArray(saved)
    ? saved.filter((f): f is string => typeof f === "string" && f !== "")
    : [];
}

/** Add, rename or remove saved folder names. */
export async function updateSavedFolders(
  change: (folders: string[]) => string[],
  stationId?: string | null,
): Promise<void> {
  const next = [...new Set(change(await getSavedFolders(stationId)))].sort(
    (a, b) => a.localeCompare(b),
  );
  await cloudStorageService.set(FOLDERS_KEY, next, stationId || undefined, {
    throwOnFailure: true,
  });
}

/** Move a single document to a different folder. */
export async function updateDocumentFolder(
  id: string,
  folderPath: string,
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("user_documents")
    .update({
      folder_path: folderPath || "",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw new Error(`Move failed: ${error.message}`);
}

/** Rename a document (file_name only; the stored object keeps its path). */
export async function renameDocument(
  id: string,
  newName: string,
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("user_documents")
    .update({ file_name: newName, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(`Rename failed: ${error.message}`);
}

/** The folder itself, or one inside it. */
export const inFolder = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);

/** Give every document in a folder, and in the ones inside it, a new path. */
async function movePaths(
  folder: string,
  to: (path: string) => string,
  stationId?: string | null,
): Promise<number> {
  const docs = (
    await listDocuments({ stationId, throwOnFailure: true })
  ).filter((d) => inFolder(d.folderPath || "", folder));
  for (const path of new Set(docs.map((d) => d.folderPath!))) {
    const { error } = await getSupabaseClient()
      .from("user_documents")
      .update({ folder_path: to(path), updated_at: new Date().toISOString() })
      .in(
        "id",
        docs.filter((d) => d.folderPath === path).map((d) => d.id),
      );
    if (error) throw new Error(`The files were not moved: ${error.message}`);
  }
  return docs.length;
}

/** Rename a folder. The folders inside it come along. */
export async function renameFolder(
  oldName: string,
  newName: string,
  opts?: { stationId?: string | null },
): Promise<number> {
  if (!oldName || oldName === newName) return 0;
  const to = (path: string) => newName + path.slice(oldName.length);
  const moved = await movePaths(oldName, to, opts?.stationId);
  await updateSavedFolders(
    (list) => [...list.map((f) => (inFolder(f, oldName) ? to(f) : f)), newName],
    opts?.stationId,
  );
  return moved;
}

/** Delete a folder and the ones inside it. Their documents become unfiled. */
export async function deleteFolder(
  folderName: string,
  opts?: { stationId?: string | null },
): Promise<number> {
  const moved = await movePaths(folderName, () => "", opts?.stationId);
  await updateSavedFolders(
    (list) => list.filter((f) => !inFolder(f, folderName)),
    opts?.stationId,
  );
  return moved;
}

/** Keep what was found in a document, and put it in its folder. */
export async function fileDocument(
  doc: DocMetadata,
  found: Facts,
  folderPath: string,
): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("user_documents")
    .update({
      category: found.category,
      description: found.summary || null,
      tags: [
        ...doc.tags.filter((t) => shownTags([t]).length),
        ...tagsOf(found),
      ],
      folder_path: folderPath,
      updated_at: new Date().toISOString(),
    })
    .eq("id", doc.id);
  if (error) throw new Error(`The document was not filed: ${error.message}`);
}

export async function deleteDocument(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  // 1. Fetch the row to get the file_path (for Storage cleanup).
  const { data: row } = await supabase
    .from("user_documents")
    .select("file_path")
    .eq("id", id)
    .single();
  // 2. Delete the metadata row.
  const { error } = await supabase.from("user_documents").delete().eq("id", id);
  if (error) throw new Error(`Delete failed: ${error.message}`);
  // 3. Delete the file from Storage (best-effort).
  if (row?.file_path) {
    await supabase.storage
      .from(BUCKET)
      .remove([row.file_path])
      .catch(() => {});
  }
}

/** What kind of file it is. What it says is added once it is read. */
function fileTags(filename: string): string[] {
  const ext = filename.toLowerCase().split(".").pop() || "";
  const kinds: Record<string, string> = {
    pdf: "pdf",
    doc: "word",
    docx: "word",
    xls: "excel",
    xlsx: "excel",
    csv: "csv",
    jpg: "image",
    jpeg: "image",
    png: "image",
    gif: "image",
    webp: "image",
    heic: "image",
    txt: "text",
    md: "text",
    zip: "archive",
  };
  return kinds[ext] ? [kinds[ext]] : [];
}

// Ordered so related types sit together: payments/sales paperwork, then
// reports & people costs, then compliance/legal, then everything else.
export const CATEGORIES = [
  "All",
  "M-PESA Receipt",
  "Invoice",
  "Delivery Note",
  "Sales Report",
  "Report",
  "Expense Claim",
  "Payroll",
  "Inventory",
  "Compliance",
  "Legal",
  "Fuel Document",
  "Customer Fuel",
  "Bank Statement",
  "Letter",
  "General",
] as const;

export type { DocMetadata };
