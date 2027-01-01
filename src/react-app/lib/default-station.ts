/** The station that opens first on this device, chosen in Station Manager. */
export const DEFAULT_STATION_KEY = "fuelpro_default_station";
const STARTED = "fuelpro_station_started";

/**
 * The station to open now. The chosen one only when the app starts: after
 * that the station somebody switched to stays, also when the page loads again.
 * The choice was saved before, but nothing ever used it.
 */
export function stationToOpen(
  last: string | null,
  ids: string[],
): string | null {
  try {
    const started = sessionStorage.getItem(STARTED);
    sessionStorage.setItem(STARTED, "1");
    const chosen = localStorage.getItem(DEFAULT_STATION_KEY);
    if (!started && chosen && ids.includes(chosen)) return chosen;
  } catch {
    /* private window */
  }
  return last;
}
