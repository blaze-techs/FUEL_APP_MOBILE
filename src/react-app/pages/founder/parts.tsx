import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Empty } from "@/react-app/components/ui/Bits";

export const BOX =
  "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800";
export const TEXT = "text-sm text-gray-700 dark:text-gray-200";
export const HEAD = "font-semibold text-gray-900 dark:text-white";

export function Page({
  title,
  about,
  tools,
  children,
}: {
  title: string;
  about?: string;
  tools?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            {title}
          </h2>
          {about && <p className={TEXT}>{about}</p>}
        </div>
        {tools && (
          <div className="flex flex-wrap gap-2 [&_.btn]:!w-auto">{tools}</div>
        )}
      </div>
      {children}
    </div>
  );
}

/** Waiting, a fault with a way on, or the page. */
export function Loaded<T>({
  from,
  children,
}: {
  from: { data: T | null; failed: string; busy: boolean; load: () => unknown };
  children: (d: T) => ReactNode;
}) {
  if (from.failed)
    return (
      <div className={`${BOX} flex flex-wrap items-center gap-3`} role="alert">
        <p className={`${TEXT} flex-1`}>
          This could not be read. {from.failed}
        </p>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => void from.load()}
        >
          <RefreshCw size={16} /> Try again
        </button>
      </div>
    );
  if (!from.data) return <Empty>One moment…</Empty>;
  return <>{children(from.data)}</>;
}

export function Again({
  from,
}: {
  from: { busy: boolean; load: () => unknown };
}) {
  return (
    <button
      type="button"
      className="btn btn-outline"
      disabled={from.busy}
      onClick={() => void from.load()}
    >
      <RefreshCw size={16} className={from.busy ? "animate-spin" : ""} />{" "}
      Refresh
    </button>
  );
}

const TONE = {
  good: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  bad: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200",
  plain: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
};
export type Tone = keyof typeof TONE;
export const Tag = ({
  tone = "plain",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) => (
  <span
    className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}
  >
    {children}
  </span>
);

export const PAY_TONE: Record<string, [string, Tone]> = {
  success: ["Paid", "good"],
  confirmed: ["Paid", "good"],
  waiting: ["Waiting for you", "warn"],
  pending: ["Not finished", "plain"],
  failed: ["Not paid", "bad"],
  refused: ["Refused", "bad"],
  reversed: ["Given back", "warn"],
  refunded: ["Given back", "warn"],
};
export const PayTag = ({ status }: { status: string | null }) => {
  const [text, tone] = PAY_TONE[status || ""] || [status || "?", "plain"];
  return <Tag tone={tone}>{text}</Tag>;
};

export function Switch({
  on,
  onChange,
  label,
  note,
  disabled,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
  note?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-start gap-3 ${disabled ? "opacity-60" : ""}`}>
      <input
        type="checkbox"
        role="switch"
        checked={on}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0"
      />
      <span className="min-w-0 text-sm">
        <span className="font-medium text-gray-900 dark:text-white">
          {label}
        </span>
        {note && <span className={`block ${TEXT}`}>{note}</span>}
      </span>
    </label>
  );
}
