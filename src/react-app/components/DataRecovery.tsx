import { useState } from "react";
import {
  Download,
  Upload,
  AlertCircle,
  CheckCircle,
  Cloud,
  Loader2,
} from "lucide-react";
import EnhancedCard from "./EnhancedCard";
import EnhancedButton from "./EnhancedButton";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { todayLocalISO } from "@/react-app/lib/dates";
import {
  createCloudBackup,
  readCloudBackup,
  restoreCloudBackup,
} from "@/react-app/lib/cloud-backup";

interface DataRecoveryProps {
  onRestore?: (data: any) => void;
}

export default function DataRecovery({ onRestore }: DataRecoveryProps) {
  const [status, setStatus] = useState<"idle" | "success" | "error">("idle");
  const [message, setMessage] = useState("");
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);

  const exportAll = async (filename: string, label: string) => {
    setExporting(true);
    try {
      // The source of truth is the cloud app_kv store (all per-component keys
      // + the FuelContext compact blob). Exporting it makes the local backup
      // identical to the cloud one — no dead legacy localStorage keys.
      const data = await createCloudBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);

      setStatus("success");
      setMessage(`${label} (${data.keyCount} records)`);
      setTimeout(() => setStatus("idle"), 3000);
    } catch {
      setStatus("error");
      setMessage("Failed to export backup");
      setTimeout(() => setStatus("idle"), 3000);
    } finally {
      setExporting(false);
    }
  };

  const handleExport = () =>
    exportAll(`fuelpro-backup-${todayLocalISO()}.json`, "Backup exported");

  const handleCloudExport = () =>
    exportAll(
      `fuelpro-cloud-backup-${todayLocalISO()}.json`,
      "Cloud backup exported",
    );

  const handleImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
      setImporting(true);
      try {
        const data = JSON.parse(e.target?.result as string);

        const records = readCloudBackup(data);
        if (!records) throw new Error("Not a FuelPro cloud backup");
        const { restored, failed } = await restoreCloudBackup(records);
        if (failed.length > 0) {
          setStatus("error");
          setMessage(
            `${restored} records restored, ${failed.length} failed: ${failed.slice(0, 5).join(", ")}. Check your connection and restore again.`,
          );
          return;
        }

        if (onRestore) onRestore(data);

        setStatus("success");
        setMessage(`Backup restored (${restored} records). Reloading...`);
        import("@/react-app/lib/app-reloader").then(({ triggerSoftReload }) =>
          triggerSoftReload(1500),
        );
      } catch {
        setStatus("error");
        setMessage("Invalid backup file format");
        setTimeout(() => setStatus("idle"), 3000);
      } finally {
        setImporting(false);
      }
    };
    reader.readAsText(file);
  };

  return (
    <EnhancedCard title="Data Backup & Recovery" icon={<Download size={20} />}>
      <div className="space-y-4">
        <p className="text-gray-600 dark:text-gray-400">
          Export your data for backup or import a previous backup to restore
          your data.
        </p>

        {status !== "idle" && (
          <div
            className={`flex items-center gap-2 p-3 rounded-lg ${
              status === "success"
                ? "bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400"
                : "bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400"
            }`}
          >
            {status === "success" ? (
              <CheckCircle size={20} />
            ) : (
              <AlertCircle size={20} />
            )}
            <span>{message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <EnhancedButton
            onClick={handleExport}
            icon={
              exporting ? (
                <Loader2 size={20} className="animate-spin" />
              ) : (
                <Download size={20} />
              )
            }
            variant="primary"
            fullWidth
            disabled={exporting}
          >
            {exporting ? "Exporting..." : "Export Backup"}
          </EnhancedButton>

          <label className="w-full">
            <input
              type="file"
              accept=".json"
              onChange={handleImport}
              className="hidden"
            />
            <EnhancedButton
              icon={
                importing ? (
                  <Loader2 size={20} className="animate-spin" />
                ) : (
                  <Upload size={20} />
                )
              }
              variant="secondary"
              fullWidth
              disabled={importing}
            >
              {importing ? "Importing..." : "Import Backup"}
            </EnhancedButton>
          </label>
        </div>

        <div className="border-t border-gray-200 dark:border-gray-700 pt-4">
          <div className="flex items-center gap-2 mb-3">
            <Cloud size={20} className="text-indigo-500" />
            <h4 className="font-semibold text-gray-900 dark:text-white">
              Cloud Backup (Cross-Device)
            </h4>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
            Export ALL your cloud-synced data (POS transactions, credit
            accounts, expenses, suppliers, payroll, inventory, loyalty
            customers, etc.) into a single portable JSON file.
          </p>
          <EnhancedButton
            onClick={handleCloudExport}
            icon={
              exporting ? (
                <Loader2 size={20} className="animate-spin" />
              ) : (
                <Cloud size={20} />
              )
            }
            variant="primary"
            fullWidth
            disabled={exporting}
          >
            {exporting ? "Exporting..." : "Export All Cloud Data"}
          </EnhancedButton>
        </div>
      </div>
    </EnhancedCard>
  );
}
