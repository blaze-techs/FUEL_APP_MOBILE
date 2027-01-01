/* Small parts that the sales, credit and loyalty screens share. */
import type { ReactNode } from "react";

export const inputClass =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white";

export function Field({
  label,
  hint,
  className = "",
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  // The hint can hold buttons, so it stands outside the label.
  return (
    <div className={`text-sm ${className}`}>
      <label className="block">
        <span className="mb-1 block font-medium text-gray-700 dark:text-gray-200">
          {label}
        </span>
        {children}
      </label>
      {hint && (
        <div className="mt-1 text-xs text-gray-600 dark:text-gray-300">
          {hint}
        </div>
      )}
    </div>
  );
}

const TONES = {
  plain: "text-gray-900 dark:text-white",
  good: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "text-red-700 dark:text-red-400",
};

export function Stat({
  label,
  value,
  note,
  tone = "plain",
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: keyof typeof TONES;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800">
      <p className="text-xs text-gray-600 dark:text-gray-300">{label}</p>
      <p
        className={`break-words text-lg font-bold tabular-nums ${TONES[tone]}`}
      >
        {value}
      </p>
      {note && (
        <p className="text-xs text-gray-600 dark:text-gray-300">{note}</p>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-200">
      {children}
    </p>
  );
}

/** A question before something that cannot be undone. */
export function Ask({
  title,
  children,
  yes,
  onYes,
  onNo,
}: {
  title: string;
  children: ReactNode;
  yes: string;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-2xl dark:bg-gray-800">
        <h3 className="mb-2 text-lg font-semibold text-gray-900 dark:text-white">
          {title}
        </h3>
        <div className="mb-4 text-sm text-gray-700 dark:text-gray-200">
          {children}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-outline" onClick={onNo}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onYes}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
          >
            {yes}
          </button>
        </div>
      </div>
    </div>
  );
}
