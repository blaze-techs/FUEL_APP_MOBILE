/**
 * Supabase Client Configuration
 *
 * This file configures Supabase for the FuelPro application.
 * Used for:
 * - User authentication (sign-in/sign-up)
 * - Database access (PostgreSQL)
 * - Real-time subscriptions
 * - File storage
 */

import { createClient, SupabaseClient } from "@supabase/supabase-js";

// Supabase configuration from environment variables
const supabaseUrl =
  import.meta.env.VITE_SUPABASE_URL ||
  "https://ojjscjwatikixlpshmub.supabase.co";
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_-uUkeBG1KzESv3O4v90rcw_jY9NxTc4";

/** No answer in this time is a failure, so that the app can say so and retry. */
const LONGEST_MS = 25_000;
/** `fetch` with an end. Files may take as long as they need. */
const fetchWithEnd: typeof fetch = async (input, init) => {
  const url =
    typeof input === "string" ? input : String((input as Request).url ?? input);
  if (url.includes("/storage/v1/") || url.includes("/functions/v1/"))
    return fetch(input, init);
  const stop = new AbortController();
  const given = init?.signal;
  const pass = () => stop.abort(given?.reason);
  if (given?.aborted) pass();
  given?.addEventListener("abort", pass, { once: true });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    stop.abort();
  }, LONGEST_MS);
  try {
    return await fetch(input, { ...init, signal: stop.signal });
  } catch (e) {
    if (late) throw new TypeError("The server did not answer in time.");
    throw e;
  } finally {
    clearTimeout(timer);
    given?.removeEventListener("abort", pass);
  }
};

// Singleton Supabase client instance
let supabaseClient: SupabaseClient | null = null;

/**
 * Initialize Supabase client (singleton pattern)
 */
export function getSupabaseClient(): SupabaseClient {
  if (supabaseClient) {
    return supabaseClient;
  }

  supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { fetch: fetchWithEnd },
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      storage: {
        getItem: (key) => {
          try {
            return localStorage.getItem(key);
          } catch {
            return null;
          }
        },
        setItem: (key, value) => {
          try {
            localStorage.setItem(key, value);
          } catch {
            // Ignore storage errors
          }
        },
        removeItem: (key) => {
          try {
            localStorage.removeItem(key);
          } catch {
            // Ignore storage errors
          }
        },
      },
    },
  });

  return supabaseClient;
}

// Export singleton instance
export const supabase = getSupabaseClient();

// Export config for debugging
export { supabaseUrl, supabaseAnonKey };

// Default export
export default supabase;
