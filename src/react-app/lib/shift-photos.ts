/**
 * Photos of the shift notebook.
 *
 * The full photo stays on this device (IndexedDB) and a readable copy goes to
 * the station's private storage, so it can be opened again from the saved
 * shift on another device.
 */
import { getSupabaseClient } from "@/supabase/client";

export interface SavedShiftPhotoThumbnail {
  name: string;
  dataUrl: string;
  rotation: number;
  savedAt: string;
}

export async function rotatePhotoFile(
  file: File,
  degrees: number,
): Promise<File> {
  const angle = ((degrees % 360) + 360) % 360;
  if (angle === 0) return file;
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  const swap = angle === 90 || angle === 270;
  const canvas = document.createElement("canvas");
  canvas.width = swap ? bitmap.height : bitmap.width;
  canvas.height = swap ? bitmap.width : bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Unable to prepare rotated photo for extraction.");
  }
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((angle * Math.PI) / 180);
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  // Rotation changes orientation only. Encode losslessly at the original
  // pixel dimensions so handwriting detail is not softened before OCR.
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("Unable to encode rotated photo.");
  return new File([blob], file.name, {
    type: blob.type,
    lastModified: file.lastModified,
  });
}

export async function createShiftPhotoThumbnail(
  file: File,
  rotation: number,
): Promise<SavedShiftPhotoThumbnail> {
  const oriented = await rotatePhotoFile(file, rotation);
  const bitmap = await createImageBitmap(oriented, {
    imageOrientation: "from-image",
  });
  const maxSide = 480;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Unable to create a saved photo thumbnail.");
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return {
    name: file.name,
    dataUrl: canvas.toDataURL("image/jpeg", 0.62),
    rotation,
    savedAt: new Date().toISOString(),
  };
}

interface StoredOriginalShiftPhoto {
  id: string;
  shiftKey: string;
  index: number;
  name: string;
  type: string;
  lastModified: number;
  rotation: number;
  blob: Blob;
}

const SALES_PHOTO_DB = "fuelpro-sales-original-photos";
const SALES_PHOTO_STORE = "shift-photos";

function openSalesPhotoDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(
        new Error(
          "This browser does not support local original-photo storage.",
        ),
      );
      return;
    }
    const request = indexedDB.open(SALES_PHOTO_DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SALES_PHOTO_STORE)) {
        database.createObjectStore(SALES_PHOTO_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(
        request.error || new Error("Could not open original-photo storage."),
      );
    request.onblocked = () =>
      reject(new Error("Original-photo storage is blocked by another tab."));
  });
}

export async function saveOriginalShiftPhotos(
  shiftKey: string,
  files: File[],
  rotations: number[],
): Promise<void> {
  const database = await openSalesPhotoDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(SALES_PHOTO_STORE, "readwrite");
    const store = transaction.objectStore(SALES_PHOTO_STORE);
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) {
        if (String(key).startsWith(`${shiftKey}:`)) store.delete(key);
      }
      files.forEach((file, index) => {
        const record: StoredOriginalShiftPhoto = {
          id: `${shiftKey}:${index}`,
          shiftKey,
          index,
          name: file.name,
          type: file.type,
          lastModified: file.lastModified,
          rotation: rotations[index] || 0,
          blob: file,
        };
        store.put(record);
      });
    };
    keys.onerror = () => transaction.abort();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(
        transaction.error || new Error("Could not save original shift photos."),
      );
    transaction.onabort = () =>
      reject(
        transaction.error ||
          new Error("Original shift-photo save was aborted."),
      );
  }).finally(() => database.close());
}

export async function loadOriginalShiftPhotos(
  shiftKey: string,
): Promise<Array<{ file: File; rotation: number }>> {
  const database = await openSalesPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(SALES_PHOTO_STORE, "readonly");
    const request = transaction.objectStore(SALES_PHOTO_STORE).getAll();
    request.onsuccess = () => {
      const records = (request.result as StoredOriginalShiftPhoto[])
        .filter((record) => record.shiftKey === shiftKey)
        .sort((a, b) => a.index - b.index);
      resolve(
        records.map((record) => ({
          file: new File([record.blob], record.name, {
            type: record.type,
            lastModified: record.lastModified,
          }),
          rotation: record.rotation,
        })),
      );
    };
    request.onerror = () =>
      reject(
        request.error || new Error("Could not load original shift photos."),
      );
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
  });
}

/** A copy that is still easy to read, about a tenth of the original's size. */
async function readableCopy(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.8),
  );
  if (!blob) throw new Error("Unable to prepare the photo.");
  return blob;
}

/** Store the photos privately. Returns their paths, for `readPrivateFile`. */
export async function uploadShiftPhotos(
  shiftKey: string,
  files: File[],
): Promise<string[]> {
  const supabase = getSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Sign in to store the photos.");
  return Promise.all(
    files.map(async (file, i) => {
      const path = `documents/${user.id}/shift-${shiftKey}-${Date.now()}-${i + 1}.jpg`;
      const { error } = await supabase.storage
        .from("fuelpro-files")
        .upload(path, await readableCopy(file), {
          contentType: "image/jpeg",
          upsert: false,
        });
      if (error) throw new Error(error.message);
      return path;
    }),
  );
}
