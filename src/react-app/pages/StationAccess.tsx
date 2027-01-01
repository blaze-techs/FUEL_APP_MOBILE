import { useState, useEffect, useCallback, useRef } from "react";
import {
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  Fuel,
  Loader2,
  LogIn,
} from "lucide-react";
import {
  loginWithAccessCode,
  getAccessSession,
  saveAccessSession,
  clearAccessSession,
  lookupStation,
  type StationAccessSession,
  type StationLookupResult,
} from "@/react-app/lib/station-access-code-service";
import {
  redeemCompanyGrant,
  fetchGrantStationDataOutcome,
  grantRedeemFailureMessage,
  GrantRedeemError,
} from "@/react-app/lib/company-grant-service";
import { Field, inputClass } from "@/react-app/components/ui/Bits";
import { isWindowVisible } from "@/react-app/lib/visibility";
import {
  fetchMemberData,
  type StationSnapshot,
} from "@/react-app/lib/station-snapshot-service";
import MemberPortal from "@/react-app/components/MemberPortal";

/**
 * Station Access page — lets a team member log in with a username + password
 * provided by the station owner (NO signup needed). The member enters the
 * credentials and gains restricted (read-only or tab-limited) access to the
 * station's shared data.
 *
 * URL: /#/station-access
 *
 * The owner creates access codes in the Team Manager tab.
 */
export default function StationAccess() {
  const [session, setSession] = useState<StationAccessSession | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [stationOwnerId, setStationOwnerId] = useState("");
  const [stationId, setStationId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [snapshot, setSnapshot] = useState<StationSnapshot | null>(null);
  const [snapshotLoading, setSnapshotLoading] = useState(false);

  // Station search (lookup by name/code instead of manual UUID entry).
  const [stationQuery, setStationQuery] = useState("");
  const [stationResults, setStationResults] = useState<StationLookupResult[]>(
    [],
  );
  const [stationSearching, setStationSearching] = useState(false);
  const [noStation, setNoStation] = useState(false);
  // The station name the member explicitly picked from the results. Used to
  // tell a real selection apart from a half-typed query, so the "selected"
  // confirmation never echoes arbitrary search text as a station name.
  const [selectedStationName, setSelectedStationName] = useState("");
  // QR-grant redemption state (a shared Company QR link carries ?grant=).
  const [grantCode, setGrantCode] = useState("");
  const [grantRedeeming, setGrantRedeeming] = useState(false);
  const grantedRef = useRef(false);
  const [tries, setTries] = useState(0);
  const [showPass, setShowPass] = useState(false);

  const applyHashParams = useCallback(() => {
    const params = new URLSearchParams(
      window.location.hash.split("?")[1] || "",
    );
    const owner = params.get("owner");
    const station = params.get("station");
    if (owner) setStationOwnerId(owner);
    if (station) setStationId(station);
    const grant = params.get("grant");
    // A visitor can open a SECOND grant link in the same tab (same document, new
    // hash). Trusting the once-on-mount read alone kept the FIRST member's
    // session, so the page rendered one member's identity and prices under the
    // other member's link. Re-read the hash whenever it changes.
    setGrantCode(grant || "");
  }, []);

  useEffect(() => {
    setSession(getAccessSession());
    // Pre-fill from URL query params if present (owner can share a
    // pre-filled link: /#/station-access?owner=<uid>&station=<sid>).
    applyHashParams();
    const onHashChange = () => applyHashParams();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [applyHashParams]);

  // Auto-redeem a Company QR grant passed via the URL (?grant=<code>). This
  // is the "scan the QR / tap the shared link" flow — no account, no
  // password. The unauthenticated member redeems via the SECURITY DEFINER
  // RPC; on success we switch straight to the read-only snapshot viewer.
  useEffect(() => {
    if (!grantCode) return;

    // Resume the SAME grant session on a page refresh instead of redeeming
    // again. Re-redeeming consumed a "use" every reload, which is what
    // silently exhausted usage-capped links and made an ACTIVE grant report
    // itself as revoked.
    const existing = getAccessSession();
    if (
      existing &&
      existing.method === "qr-grant" &&
      existing.grantCode === grantCode
    ) {
      grantedRef.current = true;
      setSession(existing);
      return;
    }

    // A DIFFERENT code means a different member in the same tab. The previous
    // redemption must not gate this one, or the old member's session (and its
    // prices) would keep rendering under the new member's link.
    if (grantedRef.current) {
      grantedRef.current = false;
      setSession(null);
      clearAccessSession();
    }

    setGrantRedeeming(true);
    setError("");
    redeemCompanyGrant(grantCode)
      .then((res) => {
        grantedRef.current = true;
        const session: StationAccessSession = {
          accessCodeId: `grant_${res.grantId}`,
          method: "qr-grant",
          memberName: res.memberName,
          memberRole: res.memberRole,
          allowedTabs: res.allowedTabs,
          readOnly: res.readOnly,
          accessMode: res.accessMode,
          scopeTabs: res.scopeTabs,
          scopeCapabilities: res.scopeCapabilities,
          stationId: res.stationId,
          stationOwnerId: res.stationOwnerId,
          loginTime: Date.now(),
          grantCode,
          grantId: String(res.grantId),
          grantExpiresAt: res.expiresAt
            ? new Date(res.expiresAt).getTime()
            : null,
        };
        localStorage.setItem(
          "fuelpro_station_access_session",
          JSON.stringify(session),
        );
        setSession(session);
      })
      .catch((e) => {
        // Report the ACTUAL reason (revoked / expired / used up / disabled /
        // locked / invalid) instead of a catch-all "or has been revoked".
        setError(
          e instanceof GrantRedeemError
            ? e.message
            : "This link could not be redeemed. Ask the station owner for a new one.",
        );
      })
      .finally(() => setGrantRedeeming(false));
  }, [grantCode, tries]);

  // Station search, a moment after the last key. An answer to an older search
  // must not replace a newer one.
  const searchTurn = useRef(0);
  const handleStationSearch = (value: string) => {
    setStationQuery(value);
    setSelectedStationName("");
    const turn = ++searchTurn.current;
    const q = value.trim();
    if (!q) {
      setStationOwnerId("");
      setStationId("");
    }
    if (q.length < 2) {
      setStationResults([]);
      setStationSearching(false);
      return;
    }
    setStationSearching(true);
    window.setTimeout(async () => {
      if (turn !== searchTurn.current) return;
      const results = await lookupStation(q).catch(() => []);
      if (turn !== searchTurn.current) return;
      setStationResults(results);
      setStationSearching(false);
      setNoStation(!results.length);
    }, 400);
  };

  const handleSelectStation = (s: StationLookupResult) => {
    setStationOwnerId(s.ownerId);
    setStationId(s.stationId);
    setStationQuery(s.stationName);
    setSelectedStationName(s.stationName);
    setStationResults([]);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!username.trim() || !password.trim()) {
      setError("Enter the name and the password the station gave you.");
      return;
    }
    if (!stationOwnerId.trim() || !stationId.trim()) {
      setError(
        "Choose your station first. Type its name or code and press it in the list.",
      );
      return;
    }
    setLoading(true);
    try {
      const s = await loginWithAccessCode(
        username,
        password,
        stationOwnerId,
        stationId,
      );
      const data = await fetchMemberData({
        stationId: s.stationId,
        username,
        password,
      });
      if (data.state !== "ok") {
        clearAccessSession();
        throw new Error(
          "The station's figures could not be loaded. Check your connection and try again.",
        );
      }
      s.pass = data.pass;
      saveAccessSession(s);
      setSnapshot(data.snapshot);
      setDataSource("live");
      setPassword("");
      setSession(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed.");
    } finally {
      setLoading(false);
    }
  };

  // Load the member's station data.
  //
  // PRIMARY: the AUTHORITATIVE station rows, read server-side and authorised by
  // the grant code. This is the same data the owner's app shows, so the member
  // view can never contradict the owner view (the old published snapshot was a
  // stale partial copy — prices lagged and sales/staff read as zero).
  //
  // Without a connection the figures already on the screen stay.
  const [dataSource, setDataSource] = useState<"live" | "snapshot" | "none">(
    "none",
  );
  const lastPass = useRef("");
  /** Set when the grant itself was refused (revoked/expired/used up). */
  const [deniedReason, setDeniedReason] = useState<string>("");

  const loadSnapshot = useCallback(
    async (sid: string) => {
      setSnapshotLoading(true);
      try {
        if (session?.grantCode) {
          const outcome = await fetchGrantStationDataOutcome(
            session.grantCode,
            session.grantId || session.accessCodeId.replace(/^grant_/, ""),
          );
          if (outcome.state === "ok") {
            setSnapshot({
              ...(outcome.snapshot as unknown as StationSnapshot),
              stationId: sid,
            });
            setDataSource("live");
            setDeniedReason("");
            return;
          }
          // A DEFINITIVE denial must NOT fall back to the published copy. The
          // owner revoked / expired / exhausted this link; rendering a stale
          // copy would keep showing data (and prices) the owner no longer
          // shares — the contradiction this fix removes.
          if (outcome.state === "denied") {
            setDeniedReason(grantRedeemFailureMessage(outcome.reason));
            setSnapshot(null);
            setDataSource("none");
            return;
          }
        }
        const data = session?.pass
          ? await fetchMemberData({ pass: lastPass.current || session.pass })
          : session?.grantCode
            ? ({ state: "unavailable" } as const)
            : ({ state: "signed-out" } as const);
        if (data.state === "ok") {
          // Each answer brings a new pass, so that nobody is signed out while
          // the page is open.
          const was = getAccessSession();
          if (was && data.pass && was.accessCodeId === session?.accessCodeId) {
            saveAccessSession({ ...was, pass: data.pass });
            lastPass.current = data.pass;
          }
          setSnapshot({ ...data.snapshot, stationId: sid });
          setDataSource("live");
          setDeniedReason("");
        } else if (data.state === "signed-out") {
          clearAccessSession();
          setSession(null);
          setSnapshot(null);
          setDataSource("none");
          setError("Please sign in again.");
        } else {
          // No connection: what is on the screen stays, marked as not live.
          setDataSource((d) => (d === "live" ? "snapshot" : d));
        }
      } finally {
        setSnapshotLoading(false);
      }
    },
    [
      session?.grantCode,
      session?.grantId,
      session?.accessCodeId,
      session?.pass,
    ],
  );

  useEffect(() => {
    if (!session?.stationId) return;
    loadSnapshot(session.stationId);
    const interval = setInterval(() => {
      // Skip the refresh (network read) while the member tab is hidden.
      if (isWindowVisible()) loadSnapshot(session.stationId);
    }, 30000);
    const back = () => {
      if (isWindowVisible()) loadSnapshot(session.stationId);
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [session?.stationId, loadSnapshot]);

  const handleLogout = () => {
    clearAccessSession();
    setSession(null);
    setSnapshot(null);
    setUsername("");
    setPassword("");
    lastPass.current = "";
    grantedRef.current = false;
    setDeniedReason("");
    setGrantCode("");
    // Or the link would sign in again at once.
    history.replaceState(null, "", "#/station-access");
  };

  if (session) {
    return (
      <MemberPortal
        session={session}
        snapshot={snapshot}
        snapshotLoading={snapshotLoading}
        dataSource={dataSource}
        deniedReason={deniedReason}
        onRefresh={() => loadSnapshot(session.stationId)}
        onLogout={handleLogout}
      />
    );
  }

  const fromLink = !!stationId && !selectedStationName;
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-100 p-4 text-gray-900 dark:bg-gray-950 dark:text-white">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-900">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
            <Fuel size={24} />
          </span>
          <div>
            <h1 className="text-xl font-bold">Station Access</h1>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Open your station with the name it gave you. No account needed.
            </p>
          </div>
        </div>

        {grantCode && (grantRedeeming || error) ? (
          <div className="space-y-3 text-sm">
            {grantRedeeming ? (
              <p role="status" className="flex items-center gap-2">
                <Loader2 size={18} className="animate-spin" /> Opening the
                station.
              </p>
            ) : (
              <>
                <p role="alert" className="text-red-700 dark:text-red-400">
                  {error}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setTries((n) => n + 1)}
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setError("");
                      setGrantCode("");
                      history.replaceState(null, "", "#/station-access");
                    }}
                  >
                    Sign in with a name instead
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            {fromLink ? (
              <p className="flex items-center justify-between gap-2 rounded-lg bg-gray-100 px-3 py-2 text-sm dark:bg-gray-800">
                <span className="flex items-center gap-2">
                  <Building2 size={16} /> Your link says which station.
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setStationOwnerId("");
                    setStationId("");
                  }}
                >
                  Another one
                </button>
              </p>
            ) : (
              <div>
                <Field label="Your station">
                  <input
                    className={inputClass}
                    value={stationQuery}
                    onChange={(e) => handleStationSearch(e.target.value)}
                    placeholder="Name or code"
                    autoComplete="off"
                  />
                </Field>
                {stationSearching && (
                  <p role="status" className="mt-1 text-sm">
                    Looking.
                  </p>
                )}
                {stationResults.length > 0 && (
                  <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                    {stationResults.map((s) => (
                      <li key={s.stationId}>
                        <button
                          type="button"
                          onClick={() => handleSelectStation(s)}
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg border border-gray-200 px-3 text-left text-sm hover:bg-gray-100 dark:border-gray-700 dark:hover:bg-gray-800"
                        >
                          <Building2 size={16} className="shrink-0" />
                          <span className="min-w-0 break-words">
                            {s.stationName}
                            {s.code && (
                              <span className="text-gray-600 dark:text-gray-300">
                                , {s.code}
                              </span>
                            )}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {selectedStationName && (
                  <p className="mt-1 flex items-center gap-1 text-sm text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 size={15} /> {selectedStationName}
                  </p>
                )}
                {noStation &&
                  !stationSearching &&
                  !stationResults.length &&
                  !selectedStationName &&
                  stationQuery.trim().length >= 2 && (
                    <p className="mt-1 text-sm">
                      No station has this name. Ask the station for its link or
                      code.
                    </p>
                  )}
              </div>
            )}
            <Field label="Your name for signing in">
              <input
                className={inputClass}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
              />
            </Field>
            <Field label="Password">
              <div className="flex gap-2">
                <input
                  type={showPass ? "text" : "password"}
                  className={`${inputClass} min-w-0 flex-1`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="btn btn-outline !w-auto"
                  aria-label={showPass ? "Hide password" : "Show password"}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </Field>
            {error && (
              <p
                role="alert"
                className="text-sm text-red-700 dark:text-red-400"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary w-full"
            >
              <LogIn size={18} /> {loading ? "Opening…" : "Open the station"}
            </button>
          </form>
        )}
        <p className="text-sm text-gray-700 dark:text-gray-300">
          You see the station&apos;s own records as they are now. What you want
          changed is asked for, and the station approves it first.
        </p>
      </div>
    </main>
  );
}
