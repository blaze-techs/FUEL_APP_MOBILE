/* Backup, names, and what else belongs to a station as a whole. */
import { useState } from "react";
import type { StationBook } from "@/react-app/components/StationManager";
import { useStations } from "@/react-app/context/StationContext";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { saveFile } from "@/react-app/lib/file-save";
import { parseBackupKey } from "@/react-app/lib/stored-key";
import { toastError, toastSuccess } from "@/react-app/lib/toast";

const box =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";

/** Passwords and keys of services do not belong in a file that is sent on. */
const SECRET =
  /config$|apikey|api_key|webhook|credential|passw|access_codes|session|token|secret/i;
const FINE =
  /^((documents|fuel_types|mini_site|loyalty)_config|terminal_sessions)$/;

export default function StationSettings({ book }: { book: StationBook }) {
  const { lastBackendSync } = useStations();
  const { owned, openStation } = book;
  const [busy, setBusy] = useState("");
  const backup = async (id: string, name: string) => {
    setBusy(id);
    try {
      const all = await cloudStorageService.getAll("", {
        throwOnFailure: true,
      });
      const data = Object.fromEntries(
        Object.entries(all).filter(([k]) => {
          const { key, stationId } = parseBackupKey(k);
          return stationId === id && (!SECRET.test(key) || FINE.test(key));
        }),
      );
      const count = Object.keys(data).length;
      if (!count) throw new Error("This station has no records yet.");
      const r = await saveFile(
        new Blob(
          [
            JSON.stringify(
              {
                app: "FuelPro",
                station: owned.find((s) => s.id === id)?.name,
                stationId: id,
                exportedAt: new Date().toISOString(),
                data,
              },
              null,
              1,
            ),
          ],
          { type: "application/json" },
        ),
        `FuelPro_${name.replace(/[^\p{L}\p{N}]+/gu, "_")}_${new Date().toISOString().slice(0, 10)}.json`,
        "application/json",
      );
      if (!r.ok) throw new Error(r.error);
      toastSuccess(`${count} kinds of records saved in the file.`);
    } catch (e) {
      toastError((e as Error).message || "It did not work.");
    } finally {
      setBusy("");
    }
  };
  const here = owned[0]?.id;
  return (
    <div className="space-y-4 text-sm">
      <section className={`${box} space-y-3`}>
        <h2 className="text-base font-semibold">
          Everything of a station in a file
        </h2>
        <p>
          Sales, customers, staff, documents list and settings. Passwords and
          payment keys are left out.
        </p>
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {owned.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="min-w-0 break-words">{s.name}</span>
              <span className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={!!busy}
                  aria-label={`Download the records of ${s.name}`}
                  onClick={() => void backup(s.id, s.name)}
                >
                  {busy === s.id ? "Collecting…" : "Download"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  aria-label={`Backups of ${s.name}`}
                  onClick={() => openStation(s.id, "data")}
                >
                  Backups and restoring
                </button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className={`${box} space-y-3`}>
        <h2 className="text-base font-semibold">Names and spelling</h2>
        <p>
          One customer or supplier written in two ways is counted as two.
          Correct it for each station.
        </p>
        <div className="flex flex-wrap gap-2">
          {owned.map((s) => (
            <button
              key={s.id}
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => openStation(s.id, "settings", "names")}
            >
              Names of {s.name}
            </button>
          ))}
        </div>
      </section>
      <section className={`${box} space-y-2`}>
        <h2 className="text-base font-semibold">Other devices</h2>
        <p>
          {lastBackendSync
            ? `Last brought together on ${new Date(lastBackendSync).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`
            : "Not brought together yet."}{" "}
          It happens by itself while there is internet.
        </p>
        {here && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => openStation(here, "settings", "security")}
          >
            Password and signed-in devices
          </button>
        )}
      </section>
    </div>
  );
}
