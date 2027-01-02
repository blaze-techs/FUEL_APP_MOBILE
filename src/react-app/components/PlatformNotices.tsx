import { useState } from "react";
import { AlertTriangle, Info, Megaphone, X } from "lucide-react";
import type { Notice } from "@/react-app/lib/plans";
import { usePlatform } from "@/react-app/lib/platform";
import {
  readScopedLocal,
  writeScopedLocal,
} from "@/react-app/lib/scoped-local-storage";

const LOOK = {
  info: "border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-50",
  warn: "border-amber-400 bg-amber-50 text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-50",
  urgent:
    "border-red-500 bg-red-50 text-red-950 dark:border-red-600 dark:bg-red-950 dark:text-red-50",
};
const ICON = { info: Info, warn: Megaphone, urgent: AlertTriangle };

export function NoticeCard({
  notice: n,
  onClose,
}: {
  notice: Notice;
  onClose?: () => void;
}) {
  const Icon = ICON[n.tone];
  return (
    <div
      role={n.tone === "urgent" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-sm ${LOOK[n.tone]}`}
    >
      <Icon size={18} className="mt-0.5 shrink-0" />
      <p className="min-w-0 flex-1 break-words">
        {n.title && <b className="block">{n.title}</b>}
        {n.text}
      </p>
      {onClose && (
        <button
          type="button"
          aria-label="Close this message"
          onClick={onClose}
          className="-m-1 p-2"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

const KEY = "fuelpro_notices_seen";

/** Messages of the founder, at the top of the app. */
export default function PlatformNotices() {
  const { notices, maintenance } = usePlatform();
  const [seen, setSeen] = useState<string[]>(() =>
    readScopedLocal<string[]>(KEY, []),
  );
  const open = notices.filter((n) => !seen.includes(n.id));
  if (!maintenance && !open.length) return null;
  return (
    <div className="space-y-2 px-3 pt-2" data-print-hidden>
      {maintenance && (
        <NoticeCard
          notice={{
            id: "maintenance",
            title: "We are working on FuelPro",
            text: [
              maintenance.text,
              maintenance.until && `Until about ${maintenance.until}.`,
            ]
              .filter(Boolean)
              .join(" "),
            tone: "urgent",
            from: "",
            until: "",
            on: true,
          }}
        />
      )}
      {open.map((n) => (
        <NoticeCard
          key={n.id}
          notice={n}
          onClose={() => {
            const next = [...seen, n.id].slice(-200);
            setSeen(next);
            writeScopedLocal(KEY, next);
          }}
        />
      ))}
    </div>
  );
}
