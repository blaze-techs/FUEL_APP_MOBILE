import { useState } from "react";
import { Download, ShieldAlert, ShieldCheck } from "lucide-react";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { usePermissions } from "@/react-app/context/PermissionContext";
import {
  BACKUP_DUE_DAYS,
  daysSinceBackup,
  downloadCloudBackup,
  LAST_BACKUP_KEY,
  type LastBackup,
} from "@/react-app/lib/cloud-backup";
import { todayLocalISO } from "@/react-app/lib/dates";
import { toastError, toastInfo, toastSuccess } from "@/react-app/lib/toast";

/** When the last backup was made, with a button to make one now. */
export default function BackupStatus({
  onlyWhenDue = false,
}: {
  onlyWhenDue?: boolean;
}) {
  const { hasPermission } = usePermissions();
  const {
    data: last,
    setData,
    loading,
  } = useCloudKV<Partial<LastBackup>>(LAST_BACKUP_KEY, undefined, {});
  const [busy, setBusy] = useState(false);

  const days = daysSinceBackup(last);
  const due = days === null || days >= BACKUP_DUE_DAYS;
  if (loading || !hasPermission("canManageCloud") || (onlyWhenDue && !due))
    return null;

  const backUp = async () => {
    setBusy(true);
    try {
      const records = await downloadCloudBackup(
        `fuelpro-cloud-backup-${todayLocalISO()}.json`,
      );
      if (records === 0) toastInfo("There is no data to back up yet.");
      else {
        setData({ at: new Date().toISOString(), records });
        toastSuccess(`Backup downloaded (${records} records). Keep it safe.`);
      }
    } catch {
      toastError("Backup failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const Icon = due ? ShieldAlert : ShieldCheck;
  return (
    <div
      className={`flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm ${
        due
          ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
          : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200"
      }`}
    >
      <Icon size={18} className="shrink-0" />
      <span className="min-w-0 flex-1 basis-48">
        {days === null
          ? "No complete backup yet. Backups made before 31 December 2026 may be missing records."
          : `Last backup: ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`} (${last?.records ?? 0} records).${due ? " Time for a new one." : ""}`}
      </span>
      <button
        type="button"
        onClick={backUp}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg border border-current px-3 py-2 font-medium disabled:opacity-50"
      >
        <Download size={14} />
        {busy ? "Preparing..." : "Back up now"}
      </button>
    </div>
  );
}
