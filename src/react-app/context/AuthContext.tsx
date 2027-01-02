import {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
  useEffect,
  useRef,
} from "react";
import { supabase } from "@/supabase/client";
import { getSupabaseClient } from "@/supabase/client";
import { cloudStorageService } from "@/react-app/lib/cloud-storage-service";
import { decompressAny } from "@/react-app/lib/compression";
import {
  readScopedLocal,
  writeScopedLocal,
} from "@/react-app/lib/scoped-local-storage";
import type { User, Session } from "@supabase/supabase-js";

// ============================================================
// AUTH CONTEXT v10 - Supabase Production Mode
// ============================================================

export type AuthMethod = "google" | "email" | "username";

export interface AuthIdentity {
  id: string;
  authId: string;
  authMethod: AuthMethod;
  email: string;
  name: string;
  picture?: string;
  role?: string;
  permissions?: string[];
  phone?: string;
  username?: string;
  /** Whether the user's email address has been confirmed (Supabase email
   * confirmation link). Sourced from `user.email_confirmed_at`. */
  emailVerified?: boolean;
}

export type DirectAccessMode = "read" | "edit" | "full";

export interface StationRoleBinding {
  stationId: string;
  stationName: string;
  role: string; // base role (owner/manager/staff/auditor) or custom role slug
  /** Canonical station-membership access ceiling: read, edit, or full. */
  accessMode: DirectAccessMode;
  invitedBy: string;
  joinedAt: string;
  expiresAt?: string;
  active: boolean;
  authId?: string;
}

interface AuthContextType {
  user: AuthIdentity | null;
  bindings: StationRoleBinding[];
  isPending: boolean;
  isLoading: boolean;
  error: string | null;
  token: string | null;
  loginWithEmail: (
    email: string,
    password: string,
  ) => Promise<{ success: boolean; error?: string }>;
  registerWithEmail: (
    email: string,
    password: string,
    name: string,
  ) => Promise<boolean>;
  loginWithUsername: (username: string, password: string) => Promise<boolean>;
  registerWithUsername: (
    username: string,
    password: string,
    name: string,
    email: string,
  ) => Promise<boolean>;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  /**
   * Google Identity Services (GIS) client-side token flow. Renders Google's
   * own "Sign in with Google" flow, receives an ID token (JWT) in the browser,
   * and exchanges it with Supabase via signInWithIdToken. Uses "Authorized
   * JavaScript origins" (not redirect URIs), so it works without the OAuth
   * redirect-URI registration that the server-side flow requires.
   */
  loginWithGoogleToken: () => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  clearError: () => void;
  refreshAuth: () => Promise<boolean>;
  requestPasswordReset: (
    email: string,
  ) => Promise<{ success: boolean; code?: string; message: string }>;
  verifyResetCode: (email: string, code: string) => boolean;
  resetPassword: (email: string, newPassword: string) => Promise<boolean>;
  updateProfile: (updates: {
    name?: string;
    phone?: string;
    username?: string;
    avatarUrl?: string;
  }) => Promise<{ success: boolean; error?: string }>;
  updateEmail: (
    newEmail: string,
  ) => Promise<{ success: boolean; error?: string }>;
  updatePassword: (
    newPassword: string,
  ) => Promise<{ success: boolean; error?: string }>;
  /** Resend the Supabase email-confirmation link for the signed-in user.
   * Returns a friendly success/error so the profile UI can confirm. */
  resendEmailVerification: () => Promise<{
    success: boolean;
    error?: string;
  }>;
  bindRole: (
    stationId: string,
    stationName: string,
    role: StationRoleBinding["role"],
    invitedBy: string,
    expiresAt?: string,
    accessMode?: DirectAccessMode,
  ) => void;
  terminateRole: (stationId: string) => void;
  getActiveBinding: (stationId: string) => StationRoleBinding | null;
  hasAnyBinding: () => boolean;
  syncBindingsFromCloud: () => Promise<void>;
}

const AUTH_STORAGE_KEY = "fuelpro_auth_identity";
const BINDINGS_STORAGE_KEY = "fuelpro_role_bindings";
const TOKEN_STORAGE_KEY = "fuelpro_token";
const DEVICE_ID_KEY = "fuelpro_device_id";

function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

function loadUser(): AuthIdentity | null {
  try {
    const stored = localStorage.getItem(AUTH_STORAGE_KEY);
    if (stored) return JSON.parse(stored);
  } catch (err) {
    console.warn("[AuthContext] Failed to load user from storage:", err);
  }
  return null;
}

function loadToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function loadBindings(): StationRoleBinding[] {
  try {
    // Bindings map an account to the stations/roles it may use. A global key
    // let a second account on the same device inherit the first one's role
    // grants, so this is account-scoped like every other cached list.
    return readScopedLocal<StationRoleBinding[]>(BINDINGS_STORAGE_KEY, []);
  } catch {
    // ignore
  }
  return [];
}

// Convert Supabase user to AuthIdentity (enriched with profiles table data)
async function supabaseUserToIdentityEnriched(
  user: User,
  session: Session | null,
): Promise<AuthIdentity> {
  const base: AuthIdentity = {
    id: user.id,
    authId: `supabase_${user.id}`,
    authMethod: user.app_metadata?.provider === "google" ? "google" : "email",
    email: user.email || "",
    emailVerified: Boolean(user.email_confirmed_at),
    name: user.user_metadata?.full_name || user.email?.split("@")[0] || "User",
    picture: user.user_metadata?.avatar_url || undefined,
    // Never grant elevated privileges when profile lookup/metadata is missing.
    role: "user",
    permissions: ["read"],
    phone: user.user_metadata?.phone || undefined,
    username: user.user_metadata?.username || undefined,
  };
  // Enrich from profiles table if available
  try {
    const sc = getSupabaseClient();
    const { data: profile, error } = await sc
      .from("profiles")
      .select("name, phone, username, avatar_url, role")
      .eq("id", user.id)
      .maybeSingle();
    if (profile) {
      if (profile.name) base.name = profile.name;
      if (profile.phone) base.phone = profile.phone;
      if (profile.username) base.username = profile.username;
      if (profile.avatar_url) base.picture = profile.avatar_url;
      if (profile.role) base.role = profile.role;
    } else if (error) {
      // Not read this time: what was known before is better than nothing.
      const known = loadUser();
      if (known?.id === user.id) return { ...known, email: base.email };
    }
  } catch {
    // profiles table may not be accessible yet; fall back to base identity
  }
  return base;
}

// Convert Supabase user to AuthIdentity (synchronous, from metadata only)
function supabaseUserToIdentity(
  user: User,
  session: Session | null,
): AuthIdentity {
  return {
    id: user.id,
    authId: `supabase_${user.id}`,
    authMethod: user.app_metadata?.provider === "google" ? "google" : "email",
    email: user.email || "",
    emailVerified: Boolean(user.email_confirmed_at),
    name: user.user_metadata?.full_name || user.email?.split("@")[0] || "User",
    picture: user.user_metadata?.avatar_url || undefined,
    // Never grant elevated privileges when profile lookup/metadata is missing.
    role: "user",
    permissions: ["read"],
    phone: user.user_metadata?.phone || undefined,
    username: user.user_metadata?.username || undefined,
  };
}

let syncChannel: BroadcastChannel | null = null;
try {
  syncChannel = new BroadcastChannel("fuelpro_auth_sync");
} catch {
  // BroadcastChannel not supported
}

// Translate raw Supabase auth-email rate-limit / throttling errors into a
// clear, actionable user message. Supabase returns these when the caller
// exceeds the per-email send limit (~3-4/hour) or resends too quickly.
function friendlyAuthEmailError(message: string): string {
  const m = message.toLowerCase();
  if (
    m.includes("email rate limit") ||
    m.includes("rate limit exceeded") ||
    m.includes("for security purposes, you can only request") ||
    m.includes("you can only request this after") ||
    m.includes("429")
  ) {
    return "Too many emails sent. For security, Supabase limits reset emails to a few per hour. Please wait a few minutes before trying again.";
  }
  return message;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Google Identity Services + Supabase nonce pair.
//
// Supabase Auth requires the ID token's `nonce` claim and the `nonce`
// parameter passed to signInWithIdToken to either BOTH exist or BOTH be
// absent ("Passed nonce and nonce in id_token should either both exist or
// not."). Current GIS adds a `nonce` claim to the credential, so the app must
// pass one too.
//
// Convention (per Supabase docs): generate a random nonce, give Google the
// SHA-256 HEX of it, and give Supabase the RAW value — Supabase hashes the
// raw value and compares it to the claim. Decoding the token on the client to
// read its own nonce back would prove nothing, so we always supply our own.
async function generateGoogleNonce(): Promise<{
  nonce: string;
  hashedNonce: string;
} | null> {
  try {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const nonce = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(nonce),
    );
    const hashedNonce = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return { nonce, hashedNonce };
  } catch {
    // Web Crypto unavailable (non-secure context / very old WebView). Better
    // to send no nonce at all than to send a non-hashed one, which GIS would
    // embed verbatim and Supabase would then reject as a mismatch.
    return null;
  }
}

// Canonical production hosts. Deployment/preview aliases (for example
// fuel-app-mobile-leons-projects-78a92c96.vercel.app or
// <hash>.fuel-app-mobile.pages.dev) are NOT the app's public site: they are not
// registered as OAuth redirect URLs, and landing a signed-in user there strands
// them on a throwaway origin. Route auth returns to the canonical site while
// keeping local development on its own origin.
const CANONICAL_AUTH_ORIGINS = {
  pages: "https://fuel-app-mobile.pages.dev",
  vercel: "https://fuel-app-mobile.vercel.app",
};

function resolveAuthRedirectOrigin(): string {
  try {
    const { hostname, origin, protocol } = window.location;
    // Local dev / non-secure contexts keep their own origin.
    if (protocol !== "https:") return origin;
    if (hostname === "localhost" || hostname === "127.0.0.1") return origin;
    // Already on a canonical host.
    if (
      hostname === "fuel-app-mobile.pages.dev" ||
      hostname === "fuel-app-mobile.vercel.app"
    ) {
      return origin;
    }
    // A preview/deployment alias → return to the canonical host.
    if (hostname.endsWith(".vercel.app")) return CANONICAL_AUTH_ORIGINS.vercel;
    if (hostname.endsWith(".pages.dev")) return CANONICAL_AUTH_ORIGINS.pages;
    return origin;
  } catch {
    return "";
  }
}

// Lightweight password hashing for the offline username fallback. This is NOT
// a server-side secret — it's a local-only convenience account — but we still
// avoid storing passwords in cleartext in localStorage. Uses Web Crypto
// SHA-256 with a fixed salt prefix so values stay comparable across sessions.
const USERNAME_PW_SALT = "fuelpro_local_user_v1";
async function hashUsernamePassword(pw: string): Promise<string> {
  const enc = new TextEncoder().encode(USERNAME_PW_SALT + pw);
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthIdentity | null>(loadUser);
  const [bindings, setBindings] = useState<StationRoleBinding[]>(loadBindings);
  const [isPending, setIsPending] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(loadToken);
  const refreshIntervalRef = useRef<ReturnType<typeof setInterval> | null>(
    null,
  );
  const handleLogoutRef = useRef<(() => void) | null>(null);
  const refreshAuthRef = useRef<(() => Promise<boolean>) | null>(null);

  // Cooldown tracking for auth-email operations (password reset, signup) to
  // prevent hitting Supabase's "email rate limit exceeded" (429). Supabase
  // limits auth emails to ~3-4 per hour per address; rapid retries (double
  // clicks, page re-renders) exhaust this almost instantly. We enforce a
  // client-side cooldown so the user can't fire a second request until it
  // has elapsed, and translate the rate-limit error into a friendly message.
  const RESET_COOLDOWN_MS = 60_000; // 60 seconds between reset emails
  const lastResetRequestRef = useRef<Record<string, number>>({});

  // Initialize - listen to Supabase auth state
  useEffect(() => {
    let cancelled = false;

    // Whoever was signed in here can go on while the server is asked.
    const waited = setTimeout(() => !cancelled && setIsLoading(false), 8000);
    const initAuth = async () => {
      try {
        // Get current session
        const {
          data: { session },
          error: sessionError,
        } = await supabase.auth.getSession();

        if (cancelled) return;

        if (session?.user) {
          const identity = await supabaseUserToIdentityEnriched(
            session.user,
            session,
          );
          setUser(identity);
          setToken(session.access_token);
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(identity));
          localStorage.setItem(TOKEN_STORAGE_KEY, session.access_token);
        }
      } catch (err) {
        console.error("[AuthContext] Auth initialization error:", err);
        // Use cached data if available
        if (!cancelled) {
          const cachedUser = loadUser();
          if (cachedUser) setUser(cachedUser);
        }
      } finally {
        clearTimeout(waited);
        if (!cancelled) setIsLoading(false);
      }
    };

    // Initial session check
    initAuth();

    // Subscribe to auth state changes
    let signedIn: string | null = null;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      // Signing in waits for this function, so nothing is awaited in it. A
      // slow profile used to hold up the whole login.
      if (
        (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") &&
        session?.user
      ) {
        localStorage.setItem(TOKEN_STORAGE_KEY, session.access_token);
        setToken(session.access_token);
        const { user: who } = session;
        // Stations look here for who it is; never leave the one before.
        if (loadUser()?.id !== who.id)
          localStorage.setItem(
            AUTH_STORAGE_KEY,
            JSON.stringify(supabaseUserToIdentity(who, session)),
          );
        // Known at once; the name and role follow.
        setUser((u) =>
          u?.id === who.id ? u : supabaseUserToIdentity(who, session),
        );
        setTimeout(() => {
          void supabaseUserToIdentityEnriched(who, session).then((identity) => {
            if (cancelled || signedIn !== who.id) return;
            setUser(identity);
            localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(identity));
          });
        }, 0);
        signedIn = who.id;
      } else if (event === "SIGNED_OUT") {
        signedIn = null;
        setUser(null);
        setToken(null);
        localStorage.removeItem(AUTH_STORAGE_KEY);
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    });

    // ── Cross-tab auth sync (receiver side) ──
    // Other tabs post AUTH_UPDATE / LOGOUT on the BroadcastChannel. We also
    // listen to the `storage` event as a fallback (fires in other tabs when
    // localStorage is mutated). This keeps every open tab's auth state in sync:
    // sign-in / sign-out / token refresh in one tab reflects everywhere.
    const applyRemoteAuth = (
      newUser: AuthIdentity | null,
      newToken: string | null,
    ) => {
      setUser(newUser);
      setToken(newToken);
      if (newUser) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(newUser));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
      if (newToken) {
        localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    };

    if (syncChannel) {
      syncChannel.onmessage = (ev: MessageEvent) => {
        const data = ev.data;
        if (!data || typeof data !== "object") return;
        if (data.type === "AUTH_UPDATE" && data.user) {
          applyRemoteAuth(data.user as AuthIdentity, data.token as string);
        } else if (data.type === "LOGOUT") {
          applyRemoteAuth(null, null);
        }
      };
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_STORAGE_KEY) {
        if (e.newValue) {
          try {
            applyRemoteAuth(JSON.parse(e.newValue) as AuthIdentity, null);
          } catch {
            // ignore malformed
          }
        } else {
          applyRemoteAuth(null, null);
        }
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      cancelled = true;
      clearTimeout(waited);
      subscription.unsubscribe();
      if (syncChannel) syncChannel.onmessage = null;
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Broadcast auth update - stable callback
  const broadcastAuthUpdate = useCallback(
    (newUser: AuthIdentity | null, newToken: string | null) => {
      if (syncChannel) {
        try {
          syncChannel.postMessage({
            type: newUser ? "AUTH_UPDATE" : "LOGOUT",
            user: newUser,
            token: newToken,
          });
        } catch {
          // ignore
        }
      }
    },
    [],
  );

  // ---- EMAIL AUTH ----
  const loginWithEmail = useCallback(
    async (
      email: string,
      password: string,
    ): Promise<{ success: boolean; error?: string }> => {
      setIsPending(true);
      setError(null);

      console.info("[AuthContext] Starting Supabase login for:", email);

      try {
        const { data, error: supabaseError } =
          await supabase.auth.signInWithPassword({
            email,
            password,
          });

        if (supabaseError) {
          console.error(
            "[AuthContext] Supabase login error:",
            supabaseError.message,
          );
          setError(supabaseError.message);
          setIsPending(false);
          return { success: false, error: supabaseError.message };
        }

        if (data.user && data.session) {
          const newUser = await supabaseUserToIdentityEnriched(
            data.user,
            data.session,
          );

          setUser(newUser);
          setToken(data.session.access_token);
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(newUser));
          localStorage.setItem(TOKEN_STORAGE_KEY, data.session.access_token);
          broadcastAuthUpdate(newUser, data.session.access_token);
        }

        setIsPending(false);
        return { success: true };
      } catch (err: any) {
        console.error("[AuthContext] Supabase login error:", err.message);
        setError(err.message || "Login failed. Please try again.");
        setIsPending(false);
        return { success: false, error: err.message };
      }
    },
    [broadcastAuthUpdate],
  );

  // ---- EMAIL REGISTRATION ----
  const registerWithEmail = useCallback(
    async (email: string, password: string, name: string): Promise<boolean> => {
      setIsPending(true);
      setError(null);

      console.info("[AuthContext] Registering new user with Supabase:", email);

      try {
        const { data, error: supabaseError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: name,
            },
            emailRedirectTo: `${window.location.origin}/`,
          },
        });

        if (supabaseError) {
          console.error(
            "[AuthContext] Supabase registration error:",
            supabaseError.message,
          );
          const friendly = friendlyAuthEmailError(supabaseError.message);
          setError(friendly);
          setIsPending(false);
          return false;
        }

        if (data.user && data.session) {
          const newUser = supabaseUserToIdentity(data.user, data.session);

          setUser(newUser);
          setToken(data.session.access_token);
          localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(newUser));
          localStorage.setItem(TOKEN_STORAGE_KEY, data.session.access_token);
          broadcastAuthUpdate(newUser, data.session.access_token);

          // Explicitly upsert profiles row (the DB trigger should also do this, but
          // we add a belt-and-suspenders upsert in case trigger timing or RLS blocks it)
          try {
            await supabase.from("profiles").upsert(
              {
                id: data.user.id,
                email: email,
                name: name,
              },
              { onConflict: "id" },
            );
          } catch (profileErr) {
            console.warn(
              "[AuthContext] profiles upsert failed (trigger should handle it):",
              profileErr,
            );
          }
        } else if (data.user && !data.session) {
          // Supabase may return a user without a session even when
          // autoconfirm is enabled (it doesn't always embed the session in
          // the signup response). Since email confirmation is now automatic,
          // the credentials are valid immediately — sign in explicitly so the
          // user is logged in right away instead of being stranded on the
          // register screen with a "Logging you in..." message that never
          // completes.
          console.info(
            "[AuthContext] Registration succeeded without session; signing in automatically",
          );
          const { data: signInData, error: signInError } =
            await supabase.auth.signInWithPassword({ email, password });

          if (signInError) {
            console.error(
              "[AuthContext] Auto sign-in after registration failed:",
              signInError.message,
            );
            setError(
              "Account created, but automatic sign-in failed. Please sign in with your credentials.",
            );
            setIsPending(false);
            return true;
          }

          if (signInData.user && signInData.session) {
            const newUser = await supabaseUserToIdentityEnriched(
              signInData.user,
              signInData.session,
            );
            setUser(newUser);
            setToken(signInData.session.access_token);
            localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(newUser));
            localStorage.setItem(
              TOKEN_STORAGE_KEY,
              signInData.session.access_token,
            );
            broadcastAuthUpdate(newUser, signInData.session.access_token);

            try {
              await supabase.from("profiles").upsert(
                {
                  id: signInData.user.id,
                  email: email,
                  name: name,
                },
                { onConflict: "id" },
              );
            } catch (profileErr) {
              console.warn(
                "[AuthContext] profiles upsert failed (post auto-signin):",
                profileErr,
              );
            }
          }
        }

        setIsPending(false);
        return true;
      } catch (err: any) {
        console.error(
          "[AuthContext] Supabase registration error:",
          err.message,
        );
        setError(err.message || "Registration failed. Please try again.");
        setIsPending(false);
        return false;
      }
    },
    [broadcastAuthUpdate],
  );

  // ---- GOOGLE AUTH (Supabase OAuth / Google Identity Services) ----
  // Fully free: uses Supabase's hosted Google OAuth provider (Google Identity
  // Services / OAuth 2.0). No billing required on Google or Supabase. The
  // redirect callback is handled automatically by the Supabase client
  // (detectSessionInUrl: true) and the onAuthStateChange listener above, so we
  // do not set the user here — the SIGNED_IN event enriches and persists it.
  const loginWithGoogle = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
  }> => {
    setIsPending(true);
    setError(null);

    console.info("[AuthContext] Starting Google login (Supabase OAuth)");

    try {
      const { error: supabaseError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          // Redirect back to the app root on the CANONICAL site; Supabase will
          // append the auth tokens as a URL hash which the client auto-detects
          // on load. Signing in from a preview/deployment alias must not strand
          // the user on that throwaway origin.
          redirectTo: `${resolveAuthRedirectOrigin() || window.location.origin}/`,
          scopes: "openid email profile",
        },
      });

      if (supabaseError) {
        console.error(
          "[AuthContext] Google login error:",
          supabaseError.message,
        );
        const msg =
          supabaseError.message?.includes("provider") ||
          supabaseError.message?.includes("not enabled")
            ? "Google sign-in is not enabled yet. Please ask an admin to enable the Google provider in Supabase (it's free)."
            : supabaseError.message;
        setError(msg);
        setIsPending(false);
        return { success: false, error: msg };
      }

      // Browser is navigating away to Google's consent screen; the
      // onAuthStateChange listener will resume the session on return.
      return { success: true };
    } catch (err: any) {
      console.error("[AuthContext] Google login error:", err.message);
      setError(err.message || "Google login failed. Please try again.");
      setIsPending(false);
      return { success: false, error: err.message };
    }
  }, []);

  // ---- GOOGLE AUTH (GIS client-side token flow) ----
  // Uses Google Identity Services to obtain an ID token in-browser, then
  // exchanges it with Supabase via signInWithIdToken. This flow relies on
  // "Authorized JavaScript origins" (not redirect URIs), so it works even
  // when the OAuth client's redirect-URI list is not yet configured.
  // Client ID is configurable via VITE_GOOGLE_CLIENT_ID; falls back to the
  // project's Google OAuth client for zero-config deploys.
  //
  // This ID must match the OAuth 2.0 Client in Google Cloud Console AND the
  // client configured on the Supabase Google provider. When you rotate the
  // client, update this fallback, the Supabase provider client ID + secret,
  // and the env var VITE_GOOGLE_CLIENT_ID (Vercel/Cloudflare) together, or
  // signInWithIdToken will reject the token as issued for a different client.
  const GOOGLE_CLIENT_ID =
    import.meta.env.VITE_GOOGLE_CLIENT_ID ||
    "268877991626-v1554d678ah18c1lmcsi5qfs3e2vvsoe.apps.googleusercontent.com";

  const loginWithGoogleToken = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
  }> => {
    setIsPending(true);
    setError(null);

    const finishWithError = (msg: string) => {
      setError(msg);
      setIsPending(false);
      return { success: false, error: msg };
    };

    try {
      const google = (window as any).google;
      if (!google?.accounts?.id) {
        return finishWithError(
          "Google Identity Services failed to load. Check your connection and try again.",
        );
      }

      // Request an ID token (JWT credential) from Google.
      // Strategy: try One Tap prompt first (instant for users with an active
      // Google session). When One Tap cannot display (no session, blocked by
      // browser, or headless), render a hidden GIS button and click it to open
      // the account-chooser popup — this works WITHOUT a pre-existing Google
      // session and only requires "Authorized JavaScript origins" (not redirect
      // URIs), making it the most zero-config-friendly path. Only if the popup
      // also fails do we fall back to the server-side OAuth redirect flow.
      //
      // A nonce pair is generated per attempt: Google receives the SHA-256
      // hash (embedded as the token's `nonce` claim), Supabase receives the
      // raw value. Without this, GIS's `nonce` claim has no counterpart in the
      // signInWithIdToken call and Supabase rejects it.
      const noncePair = await generateGoogleNonce();
      let credentialResolve: ((v: string | null) => void) | null = null;
      const credential: string | null = await new Promise((resolve) => {
        credentialResolve = resolve;
        try {
          google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            ...(noncePair ? { nonce: noncePair.hashedNonce } : {}),
            callback: (response: any) => {
              resolve(response?.credential || null);
            },
          });
          // One Tap prompt; if it cannot show, render a popup button.
          google.accounts.id.prompt((notification: any) => {
            if (
              notification?.isNotDisplayed() ||
              notification?.isSkippedMoment()
            ) {
              // One Tap unavailable — trigger the popup account chooser via a
              // hidden, programmatically-clicked GIS button. renderButton opens
              // the standard Google account picker even without a session.
              try {
                const holder = document.createElement("div");
                holder.style.position = "fixed";
                holder.style.left = "-9999px";
                holder.style.top = "0";
                document.body.appendChild(holder);
                google.accounts.id.renderButton(holder, {
                  type: "standard",
                  size: "large",
                });
                const btn = holder.querySelector(
                  "a, button, div[role=button]",
                ) as HTMLElement | null;
                if (btn) btn.click();
                // Clean up the holder shortly after; the popup is independent.
                setTimeout(() => holder.remove(), 4000);
                // If no credential arrives within 60s (user closed popup /
                // origin not authorized), fall back to the redirect flow.
                setTimeout(() => resolve(null), 60_000);
              } catch {
                resolve(null);
              }
            }
          });
        } catch {
          resolve(null);
        }
      });
      credentialResolve = null;

      if (!credential) {
        // Final fallback: server-side OAuth redirect flow (requires the
        // Supabase callback URL to be registered as an Authorized redirect URI
        // in the Google Cloud Console OAuth client).
        console.info(
          "[AuthContext] GIS popup unavailable; falling back to OAuth redirect",
        );
        return loginWithGoogle();
      }

      const { data, error: supabaseError } =
        await supabase.auth.signInWithIdToken({
          provider: "google",
          token: credential,
          ...(noncePair ? { nonce: noncePair.nonce } : {}),
        });

      if (supabaseError || !data?.user) {
        const raw = supabaseError?.message || "";
        // An audience mismatch means the ID token was issued for a different
        // Google OAuth client than the one the Supabase Google provider is
        // configured with. The two must be the SAME client (ID and secret).
        // Surface that as an owner-actionable message instead of the raw
        // provider string, which reads as an end-user failure.
        const audienceMismatch = /audience|aud\b/i.test(raw);
        // A nonce mismatch means the token's `nonce` claim and the value we
        // passed did not line up. Usually a stale GIS initialization (the
        // hash was generated for an earlier attempt) or the provider's
        // "Skip nonce checks" setting is off on a client that does not embed
        // one. Retrying regenerates a fresh pair.
        const nonceMismatch = /nonce/i.test(raw);
        const msg = audienceMismatch
          ? "Google sign-in is misconfigured: the site's Google client ID and the Supabase Google provider's client ID must be the same OAuth client. Update the Supabase provider (Authentication → Providers → Google) to match, then try again. Email and Username sign-in still work."
          : nonceMismatch
            ? "Google sign-in could not verify the request (nonce mismatch). Please try again — if it persists, enable 'Skip nonce checks' on the Supabase Google provider. Email and Username sign-in still work."
            : raw
              ? `Google sign-in failed: ${raw}`
              : "Google sign-in failed. Please try again.";
        return finishWithError(msg);
      }

      // onAuthStateChange (SIGNED_IN) will enrich + persist the user.
      return { success: true };
    } catch (err: any) {
      console.error("[AuthContext] GIS Google login error:", err.message);
      return finishWithError(err.message || "Google login failed.");
    }
  }, [loginWithGoogle]);

  // ---- USERNAME AUTH (Local Fallback) ----
  const loginWithUsername = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setIsPending(true);
      setError(null);

      const users: Record<string, any> = JSON.parse(
        localStorage.getItem("fuelpro_username_users") || "{}",
      );
      const entry = users[username];
      if (entry) {
        // Compare against the stored hash; tolerate legacy cleartext entries
        // by hashing the candidate the same way. Migrate cleartext on the fly.
        const candidate = await hashUsernamePassword(password);
        const storedHash = entry.passwordHash;
        const isCleartextMatch = !storedHash && entry.password === password;
        const match = storedHash === candidate || isCleartextMatch;
        if (match) {
          // Migrate legacy cleartext to a hash.
          if (isCleartextMatch) {
            entry.passwordHash = candidate;
            delete entry.password;
            localStorage.setItem(
              "fuelpro_username_users",
              JSON.stringify(users),
            );
          }
          const u = entry;
          console.info("[AuthContext] Username login successful for:", u.name);
          const newUser: AuthIdentity = {
            id: `username_${username}`,
            authId: `username_${username}`,
            authMethod: "username",
            email: u.email || "",
            name: u.name || username,
            role: u.role || "user",
          };
          setUser(newUser);
          setIsPending(false);
          return true;
        }
      }

      // A founder's sign-in name. Only the server knows which email it is.
      try {
        const { signInFounder } = await import("@/react-app/lib/founder-auth");
        if ((await signInFounder(username.trim(), password)).success) {
          setIsPending(false);
          return true;
        }
      } catch (err) {
        console.info("[AuthContext] sign-in name not checked:", err);
      }

      setError("Invalid username or password");
      setIsPending(false);
      return false;
    },
    [],
  );

  const registerWithUsername = useCallback(
    async (
      username: string,
      password: string,
      name: string,
      email: string,
    ): Promise<boolean> => {
      setIsPending(true);
      setError(null);

      const users: Record<string, any> = JSON.parse(
        localStorage.getItem("fuelpro_username_users") || "{}",
      );
      if (users[username]) {
        setError("Username already exists");
        setIsPending(false);
        return false;
      }

      const passwordHash = await hashUsernamePassword(password);
      users[username] = {
        username,
        passwordHash,
        name,
        email,
        role: "user",
        createdAt: new Date().toISOString(),
      };
      localStorage.setItem("fuelpro_username_users", JSON.stringify(users));
      setUser({
        id: `username_${username}`,
        authId: `username_${username}`,
        authMethod: "username",
        email: email || "",
        name: name || username,
      });
      setIsPending(false);
      return true;
    },
    [],
  );

  // ---- LOGOUT ----
  const handleLogout = useCallback(async () => {
    // Capture the departing identity BEFORE clearing it so its offline cache
    // namespace and queued writes can be purged. Otherwise the next account
    // signing in on this browser could read the previous user's cached values
    // while offline — the "offline shows another user's data" bug.
    const departingUserId =
      cloudStorageService.currentUserIdSync() || user?.id || null;

    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error("[AuthContext] Supabase sign out error:", err);
    }

    setUser(null);
    setToken(null);
    setBindings([]);
    setError(null);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(BINDINGS_STORAGE_KEY);
    if (departingUserId) cloudStorageService.purgeUserCaches(departingUserId);
    broadcastAuthUpdate(null, null);
  }, [broadcastAuthUpdate, user?.id]);

  const logout = handleLogout;

  // Purge the previous account's offline cache whenever the signed-in identity
  // changes (logout → login, or an auth event replacing the session without an
  // explicit sign-out). Keeps each account's offline data isolated.
  const prevUserIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = user?.id ?? null;
    const prevId = prevUserIdRef.current;
    if (prevId && prevId !== nextId) {
      cloudStorageService.purgeUserCaches(prevId);
    }
    prevUserIdRef.current = nextId;
    // Same-tab notification so account-scoped stores re-hydrate from the NEW
    // account's own keys instead of keeping the previous account's values.
    try {
      window.dispatchEvent(
        new CustomEvent("fuelpro:auth-changed", { detail: { userId: nextId } }),
      );
    } catch {
      /* ignore */
    }
  }, [user?.id]);

  // ---- REFRESH AUTH ----
  const refreshAuth = useCallback(async (): Promise<boolean> => {
    try {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();
      if (error) throw error;
      if (session) {
        setToken(session.access_token);
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }, []);

  // Keep refs in sync
  useEffect(() => {
    handleLogoutRef.current = handleLogout;
  }, [handleLogout]);
  useEffect(() => {
    refreshAuthRef.current = refreshAuth;
  }, [refreshAuth]);

  // Token refresh interval
  useEffect(() => {
    if (refreshIntervalRef.current) {
      clearInterval(refreshIntervalRef.current);
      refreshIntervalRef.current = null;
    }
    if (token) {
      refreshIntervalRef.current = setInterval(
        () => {
          refreshAuthRef.current?.();
        },
        14 * 60 * 1000,
      );
    }
    return () => {
      if (refreshIntervalRef.current) {
        clearInterval(refreshIntervalRef.current);
        refreshIntervalRef.current = null;
      }
    };
  }, [token]);

  // Cross-tab sync
  useEffect(() => {
    if (!syncChannel) return;
    const handleMessage = (e: MessageEvent) => {
      if (e.data?.type === "AUTH_UPDATE") {
        setUser(e.data.user);
        setToken(e.data.token);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(e.data.user));
        localStorage.setItem(TOKEN_STORAGE_KEY, e.data.token);
      } else if (e.data?.type === "LOGOUT") {
        handleLogoutRef.current?.();
      }
    };
    syncChannel.addEventListener("message", handleMessage);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === AUTH_STORAGE_KEY) {
        if (e.newValue) setUser(JSON.parse(e.newValue));
        else setUser(null);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      syncChannel?.removeEventListener("message", handleMessage);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  // Persist to localStorage
  useEffect(() => {
    if (user) localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(user));
    else localStorage.removeItem(AUTH_STORAGE_KEY);
  }, [user]);

  useEffect(() => {
    writeScopedLocal(BINDINGS_STORAGE_KEY, bindings);
  }, [bindings]);

  useEffect(() => {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  }, [token]);

  const clearError = useCallback(() => setError(null), []);

  // ---- ROLE BINDING ----
  const bindRole = useCallback(
    (
      stationId: string,
      stationName: string,
      role: StationRoleBinding["role"],
      invitedBy: string,
      expiresAt?: string,
      accessMode?: DirectAccessMode,
    ) => {
      if (!user) return;
      setBindings((prev) => {
        const filtered = prev.filter((b) => b.stationId !== stationId);
        return [
          ...filtered,
          {
            stationId,
            stationName,
            role,
            accessMode:
              accessMode === "read" || accessMode === "edit"
                ? accessMode
                : "full",
            invitedBy,
            joinedAt: new Date().toISOString(),
            expiresAt,
            active: true,
            authId: user.authId,
          },
        ];
      });
    },
    [user],
  );

  const terminateRole = useCallback((stationId: string) => {
    setBindings((prev) =>
      prev.map((b) =>
        b.stationId === stationId ? { ...b, active: false } : b,
      ),
    );
  }, []);

  const getActiveBinding = useCallback(
    (stationId: string): StationRoleBinding | null =>
      bindings.find(
        (b) =>
          b.stationId === stationId &&
          b.active &&
          (!b.authId || b.authId === user?.authId),
      ) || null,
    [bindings, user],
  );

  const hasAnyBinding = useCallback(() => {
    if (!user) return false;
    return bindings.some((b) => b.active && b.authId === user.authId);
  }, [bindings, user]);

  // Sync role bindings from cloud (station_members table + cloud KV) —
  // ensures cross-device station access. Reads from BOTH the DB table (for
  // UUID station ids) AND the cloud-KV `station_memberships` store (for any
  // station id, including non-UUID legacy ids). This dual-source approach
  // guarantees the invitee's binding persists regardless of the station id
  // format.
  const syncBindingsFromCloud = useCallback(async () => {
    if (!user) return;
    const cloudBindings: StationRoleBinding[] = [];
    const sc = getSupabaseClient();
    // Source 1: DB station_members table (UUID station ids only).
    try {
      const { data: members, error } = await sc
        .from("station_members")
        .select(
          "station_id, role, access_mode, status, name, stations:station_id(name)",
        )
        .or(`user_id.eq.${user.id},invited_email.eq.${user.email}`)
        .in("status", ["accepted", "active"]);
      if (error) {
        console.warn(
          "[AuthContext] syncBindingsFromCloud DB error:",
          error.message,
        );
      } else if (members && members.length > 0) {
        for (const m of members as any[]) {
          cloudBindings.push({
            stationId: m.station_id,
            stationName: m.stations?.name || m.name || "Shared Station",
            role: (m.role as StationRoleBinding["role"]) || "staff",
            accessMode:
              m.access_mode === "read" || m.access_mode === "edit"
                ? m.access_mode
                : "full",
            invitedBy: "cloud",
            joinedAt: new Date().toISOString(),
            active: true,
            authId: user.authId,
          });
        }
      }
    } catch (err) {
      console.warn("[AuthContext] syncBindingsFromCloud DB failed:", err);
    }
    // Source 2: cloud-KV station_memberships store (any station id format).
    try {
      const { data: allRows, error: kvErr } = await sc
        .from("app_kv")
        .select("id, data")
        .eq("collection", "fuel_data")
        .ilike("id", "station_memberships__%");
      if (!kvErr && allRows) {
        for (const row of allRows as any[]) {
          // app_kv rows may be gzip-compressed envelopes — decode first.
          let memberships: any[] = (decompressAny(row.data) ??
            row.data) as any[];
          if (typeof memberships === "string") {
            try {
              memberships = JSON.parse(memberships);
            } catch {
              continue;
            }
          }
          if (!Array.isArray(memberships)) continue;
          const mine = memberships.filter(
            (m: any) =>
              m?.userId === user.id ||
              (m?.email && user.email && m.email === user.email),
          );
          for (const m of mine) {
            // Don't duplicate if already found via the DB table.
            if (cloudBindings.some((b) => b.stationId === m.stationId))
              continue;
            cloudBindings.push({
              stationId: m.stationId,
              stationName: m.stationName || "Shared Station",
              role: (m.role as StationRoleBinding["role"]) || "staff",
              accessMode:
                m.accessMode === "read" || m.accessMode === "edit"
                  ? m.accessMode
                  : "full",
              invitedBy: m.invitedBy || "cloud",
              joinedAt: m.acceptedAt || new Date().toISOString(),
              active: true,
              authId: user.authId,
            });
          }
        }
      }
    } catch (err) {
      console.warn("[AuthContext] syncBindingsFromCloud KV failed:", err);
    }
    if (cloudBindings.length > 0) {
      setBindings((prev) => {
        const existingIds = new Set(cloudBindings.map((b) => b.stationId));
        const merged = [
          ...prev.filter((b) => !existingIds.has(b.stationId)),
          ...cloudBindings,
        ];
        return merged;
      });
    }
  }, [user]);

  // Sync cloud station_members → local bindings whenever user changes (login, device switch)
  useEffect(() => {
    if (user) {
      syncBindingsFromCloud().catch(() => {});
    }
  }, [user, syncBindingsFromCloud]);

  // One-shot at-rest compression backfill: gzip-compress all of the user's
  // existing app_kv rows (storage + egress savings). v2 also heals legacy
  // `{__c:1,...}` envelopes (and nested double-wrapped rows) into the
  // canonical single-layer envelope. Runs once per user per device, deferred
  // so it never competes with initial hydration; failures leave the flag
  // unset so it retries next session.
  useEffect(() => {
    if (!user?.id) return;
    const flagKey = `fuelpro_data_compressed_v2_${user.id}`;
    if (localStorage.getItem(flagKey)) return;
    const t = setTimeout(() => {
      cloudStorageService
        .compressAllExistingData()
        .then((r) => {
          localStorage.setItem(flagKey, "1");
          console.log(
            `[CloudStorage] at-rest compression backfill: scanned=${r.scanned} compressed=${r.compressed} skipped=${r.skipped}`,
          );
        })
        .catch(() => {
          /* leave flag unset → retry next session */
        });
    }, 8000);
    return () => clearTimeout(t);
  }, [user?.id]);

  // ---- PASSWORD RESET ----
  const requestPasswordReset = useCallback(
    async (
      email: string,
    ): Promise<{ success: boolean; code?: string; message: string }> => {
      // Client-side cooldown: prevent rapid retries that exhaust Supabase's
      // email rate limit. If a request was made for this email within the
      // cooldown window, return a friendly message instead of hitting the API.
      const key = email.trim().toLowerCase();
      const now = Date.now();
      const lastReq = lastResetRequestRef.current[key] || 0;
      const elapsed = now - lastReq;
      if (elapsed < RESET_COOLDOWN_MS) {
        const waitSec = Math.ceil((RESET_COOLDOWN_MS - elapsed) / 1000);
        const msg = `Please wait ${waitSec}s before requesting another reset email.`;
        return { success: false, message: msg };
      }

      setIsPending(true);
      setError(null);

      try {
        const { error: supabaseError } =
          await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: `${resolveAuthRedirectOrigin() || window.location.origin}/reset-password`,
          });

        // Record the attempt time regardless of outcome so a failed request
        // also counts toward the cooldown (prevents immediate retry storms).
        lastResetRequestRef.current[key] = Date.now();

        if (supabaseError) {
          console.error(
            "[AuthContext] Password reset error:",
            supabaseError.message,
          );
          const friendly = friendlyAuthEmailError(supabaseError.message);
          setError(friendly);
          setIsPending(false);
          return { success: false, message: friendly };
        }

        console.log("[Password Reset] Reset email sent to:", email);
        setIsPending(false);
        return {
          success: true,
          message: "Password reset email sent. Check your inbox.",
        };
      } catch (err: any) {
        lastResetRequestRef.current[key] = Date.now();
        console.error("[AuthContext] Password reset error:", err.message);
        const friendly = friendlyAuthEmailError(
          err.message || "Failed to send reset email.",
        );
        setError(friendly);
        setIsPending(false);
        return {
          success: false,
          message: friendly,
        };
      }
    },
    [],
  );

  const verifyResetCode = useCallback(
    (email: string, code: string): boolean => {
      // Supabase password reset is link-based (no OTP code). Kept for API
      // compatibility with the context type; the real reset is done via the
      // email recovery link -> updateUser({password}) on the reset page.
      void email;
      void code;
      setError(
        "Supabase handles password reset via email link. Code verification not needed.",
      );
      return false;
    },
    [],
  );

  const resetPassword = useCallback(
    async (email: string, newPassword: string): Promise<boolean> => {
      void email; // recovery flow identifies the user via the active session
      setIsPending(true);
      setError(null);

      if (!newPassword || newPassword.length < 8) {
        setError("Password must be at least 8 characters");
        setIsPending(false);
        return false;
      }

      try {
        // After the user clicks the recovery link, Supabase establishes a
        // session; updateUser({password}) completes the reset.
        const { error: supabaseError } = await supabase.auth.updateUser({
          password: newPassword,
        });
        if (supabaseError) {
          console.error(
            "[AuthContext] Password reset error:",
            supabaseError.message,
          );
          setError(supabaseError.message);
          setIsPending(false);
          return false;
        }
        setIsPending(false);
        return true;
      } catch (err: any) {
        console.error("[AuthContext] Password reset error:", err.message);
        setError(err.message || "Failed to reset password");
        setIsPending(false);
        return false;
      }
    },
    [],
  );

  const updateProfile = useCallback(
    async (updates: {
      name?: string;
      phone?: string;
      username?: string;
      avatarUrl?: string;
    }): Promise<{ success: boolean; error?: string }> => {
      if (!user) return { success: false, error: "Not logged in" };
      setIsPending(true);
      setError(null);
      try {
        const supabase = getSupabaseClient();

        // 1. Update auth.user metadata (for name, avatar)
        const authUpdates: { data?: Record<string, string> } = {};
        if (updates.name)
          authUpdates.data = { ...authUpdates.data, full_name: updates.name };
        if (updates.avatarUrl)
          authUpdates.data = {
            ...authUpdates.data,
            avatar_url: updates.avatarUrl,
          };
        if (updates.phone)
          authUpdates.data = { ...authUpdates.data, phone: updates.phone };
        if (updates.username)
          authUpdates.data = {
            ...authUpdates.data,
            username: updates.username,
          };

        if (Object.keys(authUpdates).length > 0) {
          const { error: authErr } =
            await supabase.auth.updateUser(authUpdates);
          if (authErr) {
            setError(authErr.message);
            setIsPending(false);
            return { success: false, error: authErr.message };
          }
        }

        // 2. Update profiles table (phone, username, avatar_url, name)
        const profileUpdates: Record<string, string> = {};
        if (updates.name !== undefined) profileUpdates.name = updates.name;
        if (updates.phone !== undefined) profileUpdates.phone = updates.phone;
        if (updates.username !== undefined)
          profileUpdates.username = updates.username;
        if (updates.avatarUrl !== undefined)
          profileUpdates.avatar_url = updates.avatarUrl;

        if (Object.keys(profileUpdates).length > 0) {
          const { error: profileErr } = await supabase
            .from("profiles")
            .update(profileUpdates)
            .eq("id", user.id);
          if (profileErr) {
            // Unique username constraint violation
            if (profileErr.code === "23505") {
              const msg =
                "That username is already taken. Please choose another.";
              setError(msg);
              setIsPending(false);
              return { success: false, error: msg };
            }
            setError(profileErr.message);
            setIsPending(false);
            return { success: false, error: profileErr.message };
          }
        }

        // 3. Update local state
        const updatedUser: AuthIdentity = {
          ...user,
          name: updates.name ?? user.name,
          phone: updates.phone ?? user.phone,
          username: updates.username ?? user.username,
          picture: updates.avatarUrl ?? user.picture,
        };
        setUser(updatedUser);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedUser));
        broadcastAuthUpdate(updatedUser, token);

        setIsPending(false);
        return { success: true };
      } catch (err: any) {
        setError(err.message || "Failed to update profile");
        setIsPending(false);
        return { success: false, error: err.message };
      }
    },
    [user, token, broadcastAuthUpdate],
  );

  const updateEmail = useCallback(
    async (newEmail: string): Promise<{ success: boolean; error?: string }> => {
      if (!user) return { success: false, error: "Not logged in" };
      if (!newEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
        return { success: false, error: "Please enter a valid email address" };
      }
      setIsPending(true);
      setError(null);
      try {
        const supabase = getSupabaseClient();
        const { error: authErr } = await supabase.auth.updateUser({
          email: newEmail,
        });
        if (authErr) {
          setError(authErr.message);
          setIsPending(false);
          return { success: false, error: authErr.message };
        }

        // Update profiles table email
        const { error: profileErr } = await supabase
          .from("profiles")
          .update({ email: newEmail })
          .eq("id", user.id);
        if (profileErr) {
          console.warn(
            "[AuthContext] profiles email update failed:",
            profileErr.message,
          );
        }

        // Update local state (email change may require confirmation)
        const updatedUser = { ...user, email: newEmail };
        setUser(updatedUser);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedUser));
        broadcastAuthUpdate(updatedUser, token);

        setIsPending(false);
        return { success: true };
      } catch (err: any) {
        setError(err.message || "Failed to update email");
        setIsPending(false);
        return { success: false, error: err.message };
      }
    },
    [user, token, broadcastAuthUpdate],
  );

  const resendEmailVerification = useCallback(async (): Promise<{
    success: boolean;
    error?: string;
  }> => {
    if (!user?.email) {
      return {
        success: false,
        error: "You must be signed in to resend the verification email.",
      };
    }
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: user.email,
      });
      if (error) {
        const friendly = /rate limit|too many/i.test(error.message)
          ? "Too many verification emails sent. Please wait a few minutes before trying again."
          : error.message;
        return { success: false, error: friendly };
      }
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to resend verification email",
      };
    }
  }, [user?.email]);

  const updatePassword = useCallback(
    async (
      newPassword: string,
    ): Promise<{ success: boolean; error?: string }> => {
      if (!newPassword || newPassword.length < 8) {
        return {
          success: false,
          error: "Password must be at least 8 characters",
        };
      }
      setIsPending(true);
      setError(null);
      try {
        const supabase = getSupabaseClient();
        const { error: authErr } = await supabase.auth.updateUser({
          password: newPassword,
        });
        if (authErr) {
          setError(authErr.message);
          setIsPending(false);
          return { success: false, error: authErr.message };
        }
        setIsPending(false);
        return { success: true };
      } catch (err: any) {
        setError(err.message || "Failed to update password");
        setIsPending(false);
        return { success: false, error: err.message };
      }
    },
    [],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        bindings,
        isPending,
        isLoading,
        error,
        token,
        loginWithEmail,
        registerWithEmail,
        loginWithUsername,
        registerWithUsername,
        loginWithGoogle,
        loginWithGoogleToken,
        logout,
        clearError,
        refreshAuth,
        requestPasswordReset,
        verifyResetCode,
        resetPassword,
        updateProfile,
        updateEmail,
        updatePassword,
        resendEmailVerification,
        bindRole,
        terminateRole,
        getActiveBinding,
        hasAnyBinding,
        syncBindingsFromCloud,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
