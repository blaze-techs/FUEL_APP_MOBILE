import { Download, ShieldAlert, ShieldCheck } from "lucide-react";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import { usePermissions } from "@/react-app/context/PermissionContext";
import {
  BACKUP_DUE_DAYS,
  daysSinceBackup,
  LAST_BACKUP_KEY,
  type LastBackup,
} from "@/react-app/lib/cloud-backup";
import { navigateToTab } from "@/react-app/lib/mpesa-integration-service";

/** When the last backup was made, with a way to make one. */
export default function BackupStatus({
  onlyWhenDue = false,
}: {
  onlyWhenDue?: boolean;
}) {
  const { hasPermission } = usePermissions();
  const { data: last, loading } = useCloudKV<Partial<LastBackup>>(
    LAST_BACKUP_KEY,
    undefined,
    {},
  );
  const days = daysSinceBackup(last);
  const due = days === null || days >= BACKUP_DUE_DAYS;
  if (loading || !hasPermission("canManageCloud") || (onlyWhenDue && !due))
    return null;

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
      {/* The password is asked there. */}
      <button
        type="button"
        onClick={() => navigateToTab("data", { subTab: "backup" })}
        className="inline-flex items-center gap-2 rounded-lg border border-current px-3 py-2 font-medium"
      >
        <Download size={14} /> Make a backup
      </button>
    </div>
  );
}
