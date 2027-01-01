/** Shows what is inside only after the password. See `lib/data-lock`. */
import { useEffect, useState, type ReactNode } from "react";
import { Lock, LockOpen } from "lucide-react";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { useAuth } from "@/react-app/context/AuthContext";
import { usePermissions } from "@/react-app/context/PermissionContext";
import { useStations } from "@/react-app/context/StationContext";
import { useCloudKV } from "@/react-app/hooks/useCloudKV";
import {
  closeLock,
  isAccountPassword,
  isOpen,
  isRight,
  LOCK_KEY,
  onLock,
  OPEN_MINUTES,
  openLock,
  waitSeconds,
  weakPassword,
  withPassword,
  wrongTry,
  type DataLockBook,
} from "@/react-app/lib/data-lock";

export function useDataLock() {
  const { currentStation } = useStations();
  const { user } = useAuth();
  const { isOwner } = usePermissions();
  const who = `${user?.id || ""}/${currentStation?.id || ""}`;
  const { data, setData, loading } = useCloudKV<DataLockBook>(
    LOCK_KEY,
    currentStation?.id,
    {},
  );
  const [, redraw] = useState(0);
  useEffect(() => onLock(() => redraw((n) => n + 1)), []);
  return {
    book: data || {},
    setBook: setData,
    loading,
    isOwner,
    who,
    open: isOpen(who),
    email: user?.email || "",
    /** Signed in with Google, so there is no account password to ask for. */
    noAccountPassword: user?.authMethod === "google",
  };
}

export default function DataLock({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const lock = useDataLock();
  const [word, setWord] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState("");
  if (lock.open)
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-700 dark:text-gray-200">
          <span className="inline-flex items-center gap-2">
            <LockOpen size={16} /> Open for {OPEN_MINUTES} minutes.
          </span>
          <button type="button" className="btn btn-outline" onClick={closeLock}>
            <Lock size={16} /> Lock now
          </button>
        </div>
        {children}
      </div>
    );

  const own = !!lock.book.hash;
  const first = !own && lock.noAccountPassword;
  const stop = !own && !lock.isOwner;
  const go = async () => {
    const wait = waitSeconds();
    if (wait) return setWrong(`Too many wrong tries. Wait ${wait} seconds.`);
    setBusy(true);
    setWrong("");
    try {
      if (first) {
        const weak = weakPassword(word, again);
        if (weak) return setWrong(weak);
        lock.setBook(await withPassword(lock.book, word));
      } else if (
        !(await isRight(lock.book, word)) &&
        // Staff must not get in with the password of their own account.
        !(
          lock.isOwner &&
          !lock.noAccountPassword &&
          (await isAccountPassword(lock.email, word))
        )
      ) {
        wrongTry();
        return setWrong("That is not the right password.");
      }
      setWord("");
      setAgain("");
      openLock(lock.who);
    } catch (e) {
      setWrong(
        e instanceof TypeError
          ? "There is no connection, so the password could not be checked."
          : e instanceof Error
            ? e.message
            : "The password could not be checked.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="mx-auto max-w-md space-y-3 rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
        <Lock size={20} /> {title} is locked
      </h3>
      {lock.loading ? (
        <p className="text-sm text-gray-600 dark:text-gray-300">One moment…</p>
      ) : stop ? (
        <p className="text-sm text-gray-700 dark:text-gray-200">
          Only the owner can open this. The owner can choose a password for
          others in Data Management, under “Password”.
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-700 dark:text-gray-200">
            {first
              ? "You sign in with Google, so choose a password for these parts of the app."
              : own
                ? lock.isOwner && !lock.noAccountPassword
                  ? "Type the data password. The password of your account works too."
                  : "Type the data password."
                : "Type the password that you sign in with. You can choose another one under “Password”."}
          </p>
          <Field label={first ? "New password" : "Password"}>
            <input
              type="password"
              autoComplete={first ? "new-password" : "off"}
              className={inputClass}
              value={word}
              onChange={(e) => setWord(e.target.value)}
            />
          </Field>
          {first && (
            <Field label="The same again">
              <input
                type="password"
                autoComplete="new-password"
                className={inputClass}
                value={again}
                onChange={(e) => setAgain(e.target.value)}
              />
            </Field>
          )}
          {wrong && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {wrong}
            </p>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !word}
          >
            {busy ? "Checking…" : first ? "Save and open" : "Open"}
          </button>
        </>
      )}
    </form>
  );
}

/** Puts the password in front of a tab when the owner asked for that. */
export function LockedTab({
  tab,
  title,
  children,
}: {
  tab: string;
  title: string;
  children: ReactNode;
}) {
  const { book } = useDataLock();
  return book.tabs?.includes(tab) ? (
    <DataLock title={title}>{children}</DataLock>
  ) : (
    <>{children}</>
  );
}
