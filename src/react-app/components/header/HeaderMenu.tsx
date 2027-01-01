/** A menu of the top bar: closes on a click outside, on Escape and on a choice. */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export default function HeaderMenu({
  label,
  button,
  className = "",
  width = "w-64",
  side = "right",
  children,
}: {
  /** Read aloud, and shown on hover. */
  label: string;
  button: ReactNode;
  className?: string;
  width?: string;
  side?: "left" | "right";
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", click);
    return () => document.removeEventListener("mousedown", click);
  }, [open]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      close();
      trigger.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if ((e.target as HTMLElement).tagName === "INPUT" && e.key === "ArrowUp")
      return;
    e.preventDefault();
    if (!open) {
      setOpen(true);
      return;
    }
    const items = [
      ...(box.current?.querySelectorAll<HTMLElement>(
        "[data-menu] button:not([disabled]), [data-menu] a, [data-menu] label[tabindex]",
      ) || []),
    ];
    const now = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? now + 1 : now - 1;
    items[(next + items.length) % items.length]?.focus();
  };

  return (
    <div className="relative" ref={box} onKeyDown={onKey}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={label}
        title={label}
        className={`flex h-9 items-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${className}`}
      >
        {button}
        <ChevronDown
          size={12}
          className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          data-menu
          className={`absolute top-full z-50 mt-1 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-xl dark:border-white/10 dark:bg-gray-800 ${width} ${side === "right" ? "right-0" : "left-0"}`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export const menuRow =
  "flex min-h-10 w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm text-gray-800 transition-colors hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-white/10";

export function MenuItem({
  icon: Icon,
  label,
  note,
  onClick,
  href,
  danger,
}: {
  icon: LucideIcon;
  label: string;
  note?: string;
  onClick?: () => void;
  href?: string;
  danger?: boolean;
}) {
  const inside = (
    <>
      <Icon size={16} className={danger ? "" : "text-gray-500"} />
      <span className="min-w-0 flex-1">
        {label}
        {note && (
          <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
            {note}
          </span>
        )}
      </span>
    </>
  );
  const look = `${menuRow} ${danger ? "!text-red-600 dark:!text-red-400" : ""}`;
  return href ? (
    <a href={href} className={look} onClick={onClick}>
      {inside}
    </a>
  ) : (
    <button type="button" className={look} onClick={onClick}>
      {inside}
    </button>
  );
}

export const MenuHead = ({ children }: { children: ReactNode }) => (
  <p className="px-3 pb-1 pt-2 text-xs font-semibold text-gray-500 dark:text-gray-400">
    {children}
  </p>
);
export const MenuLine = () => (
  <div className="my-1 h-px bg-gray-200 dark:bg-white/10" />
);
