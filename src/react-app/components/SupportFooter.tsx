import { useEffect, useState } from "react";
import { Mail, Phone } from "lucide-react";
import {
  FUELPRO_SUPPORT_EMAIL,
  FUELPRO_SUPPORT_PHONE,
  telHref,
} from "@/react-app/config/support-contact";

/** Pages of a station or a customer: their questions are for the station. */
const THEIRS = /^#?\/(site|account|portal|customer-site)\//;
const isTheirs = () =>
  THEIRS.test(window.location.hash) || THEIRS.test(window.location.pathname);

export default function SupportFooter() {
  const [hidden, setHidden] = useState(isTheirs);
  useEffect(() => {
    const look = () => setHidden(isTheirs());
    window.addEventListener("hashchange", look);
    window.addEventListener("popstate", look);
    return () => {
      window.removeEventListener("hashchange", look);
      window.removeEventListener("popstate", look);
    };
  }, []);
  if (hidden) return null;
  const SUPPORT_EMAIL = FUELPRO_SUPPORT_EMAIL;
  const supportPhone = FUELPRO_SUPPORT_PHONE;
  const supportPhoneHref = telHref(supportPhone);

  return (
    <footer
      aria-label="FuelPro support"
      className="border-t border-gray-200 dark:border-white/10 bg-white/70 dark:bg-slate-950/70 backdrop-blur px-4 py-3"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-300">
        <span>FuelPro Support</span>
        <div className="flex flex-wrap items-center gap-4">
          <a
            href={"mailto:" + SUPPORT_EMAIL}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 min-h-10 hover:text-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label={"Email FuelPro Support at " + SUPPORT_EMAIL}
          >
            <Mail size={13} aria-hidden="true" /> {SUPPORT_EMAIL}
          </a>
          {supportPhone && (
            <a
              href={supportPhoneHref}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 min-h-10 hover:text-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              aria-label={"Call FuelPro Support at " + supportPhone}
            >
              <Phone size={13} aria-hidden="true" /> {supportPhone}
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
