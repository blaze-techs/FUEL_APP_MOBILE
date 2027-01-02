/**
 * /api/fuel-prices
 *
 * Serverless endpoint with THREE modes:
 *
 * 1. **Kenya** (no lat/lng): EPRA's own price for the asked town, or nothing.
 *
 * 2. **Smart-Cache geolocation mode** (lat/lng/name/country provided): uses
 *    the hybrid fetcher — exact cache → PostGIS nearest-town (50km) → live
 *    SerpApi+AI search. This is the "Smart-Cache" architecture that minimises
 *    SerpApi quota usage by serving cached prices from nearby towns.
 *    Requires: SUPABASE_SERVICE_ROLE_KEY + (SERPAPI_KEY + GROQ/DEEPSEEK key
 *    for live searches only; cached lookups need none).
 *
 * 3. **Legacy geolocation mode** (lat/lng only, no name/country): queries
 *    CollectAPI Gas Prices for station-level prices, outside Kenya.
 *    Requires: GLOBAL_FUEL_API_KEY env var (optional; gracefully degrades).
 *
 * All API keys stay server-side (process.env, never VITE_-prefixed) so they
 * are never exposed in the client bundle.
 */
import { getHyperLocalPrices } from "./_lib/hybrid-fetcher.js";
import { getExactLocation } from "./_lib/geocoding.js";
import { epraPriceAt, getLocalFuelPrices } from "./_lib/fuel-engine.js";
import { epraTownFromText } from "../../react-app/config/epra-prices.js";

interface CollectApiResponse {
  success?: boolean;
  result?: {
    currency?: string;
    unit?: string;
    station?: string;
    gasoline?: string | number;
    diesel?: string | number;
    premium?: string | number;
  };
}

/**
 * Query CollectAPI for station-level fuel prices near the given coordinates.
 * Returns normalized data or null on failure. The API key is injected
 * server-side so it's never exposed to the client.
 */
async function fetchNearbyPrices(
  lat: string,
  lng: string,
  apiKey: string,
): Promise<{
  stationName: string;
  gasoline: string;
  diesel: string;
  premium: string;
  currency: string;
  unit: string;
} | null> {
  try {
    const targetApiUrl = `https://api.collectapi.com/gasPrice/fromCoordinates?lat=${lat}&lng=${lng}`;
    const apiResponse = await fetch(targetApiUrl, {
      method: "GET",
      headers: {
        "content-type": "application/json",
        authorization: `apikey ${apiKey}`,
      },
    });
    if (!apiResponse.ok) return null;
    const rawData = (await apiResponse.json()) as CollectApiResponse;
    if (!rawData?.result) return null;

    return {
      stationName: rawData.result.station || "Nearest Gas Station",
      gasoline: String(rawData.result.gasoline ?? "N/A"),
      diesel: String(rawData.result.diesel ?? "N/A"),
      premium: String(rawData.result.premium ?? "N/A"),
      currency: rawData.result.currency || "USD",
      unit: rawData.result.unit || "gallon",
    };
  } catch {
    return null;
  }
}

/**
 * Kenya's price is EPRA's or it is not known. Averages of other sites were
 * shown here as EPRA's, and then became the price of a station.
 */
const notKnown = (headers: Record<string, string>) =>
  new Response(
    JSON.stringify({
      success: false,
      mode: "kenya-epra",
      error: "EPRA's prices for today could not be read. Try again later.",
    }),
    { status: 200, headers: { ...headers, "Cache-Control": "no-store" } },
  );

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const lat = url.searchParams.get("lat");
  const lng = url.searchParams.get("lng");
  const name = url.searchParams.get("name");
  const country = url.searchParams.get("country");

  const corsHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
  };

  // ── Mode 2: Smart-Cache geolocation (lat + lng + name + country) ──
  // Uses the hybrid fetcher: exact cache → PostGIS nearest 50km → live AI.
  // If name/country aren't provided but lat/lng are, reverse-geocode first.
  if (lat && lng) {
    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);

    if (!isNaN(latNum) && !isNaN(lngNum)) {
      let locName = name;
      let locCountry = country;

      // Reverse-geocode if the client didn't provide name/country.
      if (!locName || !locCountry) {
        try {
          const geo = await getExactLocation(latNum, lngNum);
          locName = locName || geo.displayName;
          locCountry = locCountry || geo.country;
        } catch (err) {
          console.error("[fuel-prices] geocoding failed:", err);
        }
      }

      // Try the smart-cache hybrid fetcher (needs the service-role key).
      if (locName && locCountry) {
        try {
          const kenya = /^(kenya|ke)$/i.test(locCountry.trim())
            ? await getLocalFuelPrices(latNum, lngNum)
            : null;
          const result = kenya
            ? {
                location_name: kenya.location,
                country: kenya.country,
                currency: kenya.currency,
                prices: {
                  petrol: kenya.prices.super_petrol ?? null,
                  diesel: kenya.prices.diesel ?? null,
                  kerosene: kenya.prices.kerosene ?? null,
                },
                source: kenya.source,
                distance_km: kenya.distance_km,
                last_updated: kenya.last_updated,
              }
            : await getHyperLocalPrices(latNum, lngNum, locName, locCountry);
          return new Response(
            JSON.stringify({
              success: true,
              mode: "smart-cache",
              timestamp: new Date().toISOString(),
              coordinates: { latitude: lat, longitude: lng },
              locationName: result.location_name,
              country: result.country,
              stationName: result.location_name,
              currency: result.currency,
              unit: "litre",
              prices: {
                petrol:
                  result.prices.petrol !== null
                    ? String(result.prices.petrol)
                    : "N/A",
                diesel:
                  result.prices.diesel !== null
                    ? String(result.prices.diesel)
                    : "N/A",
                kerosene:
                  result.prices.kerosene !== null
                    ? String(result.prices.kerosene)
                    : "N/A",
              },
              kerosenePrice: result.prices.kerosene,
              source: result.source,
              distance_km: result.distance_km,
              last_updated: result.last_updated,
            }),
            {
              status: 200,
              headers: {
                ...corsHeaders,
                "Cache-Control": "s-maxage=3600, stale-while-revalidate=600",
              },
            },
          );
        } catch (err) {
          console.error("[fuel-prices] smart-cache failed:", err);
          // Fall through to legacy geolocation / EPRA fallback below.
        }
      }
    }

    // The box around Kenya also holds Kampala and Mbale; those have an answer
    // above, and a wrong country must not get another country's price.
    if (
      /^(kenya|ke)$/i.test((country || "").trim()) ||
      (!country &&
        latNum >= -5 &&
        latNum <= 6 &&
        lngNum >= 33.5 &&
        lngNum <= 42.5)
    )
      return notKnown(corsHeaders);

    // ── Mode 3: Legacy geolocation (CollectAPI) ──
    const collectApiKey = process.env.GLOBAL_FUEL_API_KEY;

    // Try CollectAPI for station-level nearby prices
    if (collectApiKey) {
      const nearby = await fetchNearbyPrices(lat, lng, collectApiKey);
      if (nearby) {
        return new Response(
          JSON.stringify({
            success: true,
            mode: "geolocation",
            timestamp: new Date().toISOString(),
            coordinates: { latitude: lat, longitude: lng },
            stationName: nearby.stationName,
            currency: nearby.currency,
            unit: nearby.unit,
            prices: {
              gasoline: nearby.gasoline,
              diesel: nearby.diesel,
              premium: nearby.premium,
            },
            source: "CollectAPI Gas Prices",
          }),
          {
            status: 200,
            headers: {
              ...corsHeaders,
              "Cache-Control": "s-maxage=3600, stale-while-revalidate=600",
            },
          },
        );
      }
    }

    return new Response(
      JSON.stringify({
        success: false,
        mode: "geolocation",
        error: "No fuel price API keys configured on the server",
        coordinates: { latitude: lat, longitude: lng },
      }),
      { status: 200, headers: corsHeaders },
    );
  }

  // ── Mode 1: Kenya. EPRA's own table for the asked town, else Nairobi ──
  const epraRow = await epraPriceAt(
    epraTownFromText(url.searchParams.get("town") || "") || {
      town: "Nairobi",
      via: "town",
    },
  );
  if (epraRow)
    return new Response(
      JSON.stringify({
        success: true,
        mode: "kenya-epra",
        petrolPrice: epraRow.prices.super_petrol,
        dieselPrice: epraRow.prices.diesel,
        kerosenePrice: epraRow.prices.kerosene,
        keroseneprice: epraRow.prices.kerosene,
        currency: "KES",
        currencySymbol: "KSh",
        town: epraRow.pricing_town,
        validFrom: epraRow.valid_from,
        validTo: epraRow.valid_to,
        source: epraRow.source,
        fetchedAt: new Date().toISOString(),
      }),
      {
        status: 200,
        headers: {
          ...corsHeaders,
          "Cache-Control": "public, max-age=3600, s-maxage=3600",
        },
      },
    );
  return notKnown(corsHeaders);
}
