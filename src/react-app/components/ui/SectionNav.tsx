/* The parts of a manager screen: big buttons for the sections, and a quiet
 * line under them when a section has more than one page. */
import type { ElementType } from "react";

export function SectionNav<T extends string>({
  label,
  items,
  active,
  onChange,
}: {
  label: string;
  items: Array<{ id: T; label: string; icon: ElementType; badge?: number }>;
  active: T;
  onChange: (id: T) => void;
}) {
  return (
    <nav
      aria-label={label}
      className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1"
    >
      {items.map(({ id, label: text, icon: Icon, badge }) => {
        const on = id === active;
        return (
          <button
            key={id}
            type="button"
            aria-current={on ? "page" : undefined}
            onClick={() => onChange(id)}
            className={`flex min-h-12 shrink-0 items-center gap-2 rounded-xl px-4 text-sm ${
              on
                ? "bg-slate-800 font-semibold !text-white dark:bg-amber-400 dark:!text-slate-950"
                : "bg-white text-gray-800 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
            }`}
          >
            <Icon size={17} />
            {text}
            {!!badge && (
              <span className="rounded-full bg-red-600 px-1.5 text-xs font-bold !text-white">
                {badge}
                <span className="sr-only"> waiting</span>
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function PageLine<T extends string>({
  label,
  items,
  active,
  onChange,
}: {
  label: string;
  items: ReadonlyArray<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
}) {
  if (items.length < 2) return null;
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-wrap gap-x-5 gap-y-1 border-b border-gray-200 dark:border-gray-700"
    >
      {items.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-pressed={active === p.id}
          onClick={() => onChange(p.id)}
          className={`-mb-px min-h-11 border-b-2 text-sm ${
            active === p.id
              ? "border-amber-500 font-semibold text-gray-900 dark:text-white"
              : "border-transparent text-gray-700 dark:text-gray-300"
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
  );
}
