import type { WeatherContext, WeatherTag } from "../types/wardrobe.js";

export interface ExtractedOccasionAndCity {
  occasion: string;
  city: string | null;
  dateOffsetDays: number;
}

export interface LiveWeatherContext extends WeatherContext {
  city: string;
  tempC: number;
  feelsLikeC: number;
  precipProb: number;
  conditionLabel: string;
  weatherTag: WeatherTag;
  fallback?: boolean;
}

export interface WeatherProvider {
  getWeatherContext(city: string, dateOffsetDays?: number): Promise<LiveWeatherContext>;
}

const WEEKDAY_INDEX: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

function computeDateOffsetDays(lower: string, now = new Date()): number {
  if (/\btomorrow\b/.test(lower)) return 1;
  if (/\b(today|tonight|this evening|this afternoon|right now)\b/.test(lower)) return 0;

  const dayMatch = lower.match(
    /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/,
  );
  if (dayMatch?.[1]) {
    const target = WEEKDAY_INDEX[dayMatch[1]] ?? now.getDay();
    const diff = (target - now.getDay() + 7) % 7;
    return diff === 0 ? 0 : Math.min(diff, 6);
  }

  if (/\bthis weekend\b/.test(lower)) {
    const day = now.getDay();
    if (day === 0 || day === 6) return 0;
    return Math.min(6 - day, 6);
  }

  return 0;
}

const NON_CITY_WORDS = new Set([
  "the",
  "a",
  "an",
  "my",
  "our",
  "your",
  "dinner",
  "lunch",
  "brunch",
  "breakfast",
  "drinks",
  "rooftop",
  "office",
  "work",
  "meeting",
  "wedding",
  "party",
  "birthday",
  "date",
  "church",
  "gym",
  "workout",
  "town",
  "person",
  "style",
  "summer",
  "winter",
  "spring",
  "fall",
  "autumn",
  "rain",
  "cold",
  "hot",
  "warm",
  "tonight",
  "today",
  "tomorrow",
  "weekend",
  "friday",
  "saturday",
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "casual",
  "formal",
]);

function cleanCandidateCity(raw: string): string | null {
  const cleaned = raw
    .replace(/\b(today|tonight|tomorrow|this weekend|for|with|on|at)\b.*$/i, "")
    .replace(/[?!.,]+$/g, "")
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) return null;
  const words = cleaned.split(/\s+/);
  if (words.length > 3) return null;
  if (words.every((w) => NON_CITY_WORDS.has(w.toLowerCase()))) return null;
  return cleaned;
}

/**
 * Lightweight parser that extracts occasion, optional city, and forecast day offset (0-6).
 */
export function extractOccasionAndCity(
  text: string,
  defaultCity?: string,
  now = new Date(),
): ExtractedOccasionAndCity {
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();
  const dateOffsetDays = computeDateOffsetDays(lower, now);

  let detectedCity: string | null = null;
  let occasion = raw;

  // Match patterns like "in San Francisco", "in NYC", "at Austin"
  const prepMatch = raw.match(/\b(?:in|around|visiting)\s+([A-Za-z][A-Za-z .'-]{1,35})/i);
  if (prepMatch?.[1]) {
    const candidate = cleanCandidateCity(prepMatch[1]);
    if (candidate) {
      detectedCity = candidate;
      occasion = raw.replace(prepMatch[0], " ").replace(/\s+/g, " ").trim();
    }
  }

  // Fallback: check leading known abbreviation or capitalized city before occasion if none found
  if (!detectedCity) {
    const abbrMatch = raw.match(/\b(NYC|SF|LA|DC|UK)\b/);
    if (abbrMatch?.[1]) {
      const map: Record<string, string> = {
        NYC: "New York",
        SF: "San Francisco",
        LA: "Los Angeles",
        DC: "Washington",
        UK: "London",
      };
      detectedCity = map[abbrMatch[1]] ?? abbrMatch[1];
    }
  }

  occasion = occasion
    .replace(/\b(today|tonight|tomorrow|this weekend)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[,\s-]+|[,\s-]+$/g, "")
    .trim();

  return {
    occasion: occasion || raw || "everyday casual",
    city: detectedCity ?? (defaultCity?.trim() || null),
    dateOffsetDays,
  };
}

export function mapWmoWeatherCode(code: number): string {
  if (code === 0) return "Clear sky";
  if (code === 1 || code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code === 45 || code === 48) return "Foggy";
  if (code >= 51 && code <= 57) return "Light drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code >= 85 && code <= 86) return "Snow showers";
  if (code >= 95) return "Thunderstorm";
  return "Clear";
}

export function deriveWeatherTag(params: {
  tempC: number;
  precipProb: number;
  weatherCode: number;
}): WeatherTag {
  const isRainCode =
    (params.weatherCode >= 51 && params.weatherCode <= 67) ||
    (params.weatherCode >= 80 && params.weatherCode <= 82) ||
    params.weatherCode >= 95;

  if (isRainCode || params.precipProb >= 45) return "rain";
  if (params.tempC >= 27) return "hot";
  if (params.tempC >= 20) return "warm";
  if (params.tempC >= 12) return "mild";
  return "cold";
}

interface CacheEntry {
  expiresAt: number;
  value: LiveWeatherContext;
}

function buildFallbackWeather(city: string): LiveWeatherContext {
  const labelCity = city.trim() || "Local";
  return {
    city: labelCity,
    tempC: 20,
    feelsLikeC: 20,
    precipProb: 10,
    conditionLabel: "Mild & clear",
    condition: "Mild & clear",
    weatherTag: "mild",
    summary: `${labelCity} 20C Mild & clear`,
    fallback: true,
  };
}

export class OpenMeteoWeatherProvider implements WeatherProvider {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;

  constructor(options?: {
    cacheTtlMs?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    nowMs?: () => number;
  }) {
    this.cacheTtlMs = options?.cacheTtlMs ?? 30 * 60 * 1000;
    this.timeoutMs = options?.timeoutMs ?? 2500;
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  private async fetchJsonWithTimeout<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Open-Meteo HTTP ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async getWeatherContext(
    city: string,
    dateOffsetDays = 0,
  ): Promise<LiveWeatherContext> {
    const trimmedCity = String(city || "").trim();
    if (!trimmedCity) {
      return buildFallbackWeather("Local");
    }

    const clampedOffset = Math.max(0, Math.min(6, Math.floor(dateOffsetDays)));
    const cacheKey = `${trimmedCity.toLowerCase()}:${clampedOffset}`;
    const now = this.nowMs();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.value;
    }

    try {
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        trimmedCity,
      )}&count=1&language=en&format=json`;

      const geoData = await this.fetchJsonWithTimeout<{
        results?: Array<{
          name?: string;
          latitude?: number;
          longitude?: number;
        }>;
      }>(geoUrl);

      const place = geoData.results?.[0];
      if (
        !place ||
        typeof place.latitude !== "number" ||
        typeof place.longitude !== "number"
      ) {
        return buildFallbackWeather(trimmedCity);
      }

      const resolvedCity = place.name || trimmedCity;
      const forecastUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        `&current=temperature_2m,apparent_temperature,precipitation_probability,weather_code` +
        `&daily=temperature_2m_max,apparent_temperature_max,precipitation_probability_max,weather_code` +
        `&forecast_days=7&timezone=auto`;

      const forecast = await this.fetchJsonWithTimeout<{
        current?: {
          temperature_2m?: number;
          apparent_temperature?: number;
          precipitation_probability?: number;
          weather_code?: number;
        };
        daily?: {
          temperature_2m_max?: number[];
          apparent_temperature_max?: number[];
          precipitation_probability_max?: number[];
          weather_code?: number[];
        };
      }>(forecastUrl);

      const useDaily = clampedOffset > 0;
      const tempC = Math.round(
        (useDaily
          ? forecast.daily?.temperature_2m_max?.[clampedOffset]
          : forecast.current?.temperature_2m) ??
          forecast.current?.temperature_2m ??
          20,
      );
      const feelsLikeC = Math.round(
        (useDaily
          ? forecast.daily?.apparent_temperature_max?.[clampedOffset]
          : forecast.current?.apparent_temperature) ??
          forecast.current?.apparent_temperature ??
          tempC,
      );
      const precipProb = Math.round(
        (useDaily
          ? forecast.daily?.precipitation_probability_max?.[clampedOffset]
          : forecast.current?.precipitation_probability) ??
          forecast.daily?.precipitation_probability_max?.[0] ??
          0,
      );
      const weatherCode =
        (useDaily
          ? forecast.daily?.weather_code?.[clampedOffset]
          : forecast.current?.weather_code) ?? 0;

      const conditionLabel = mapWmoWeatherCode(weatherCode);
      const weatherTag = deriveWeatherTag({ tempC, precipProb, weatherCode });

      const context: LiveWeatherContext = {
        city: resolvedCity,
        tempC,
        feelsLikeC,
        precipProb,
        conditionLabel,
        condition: conditionLabel,
        weatherTag,
        summary: `${resolvedCity} ${tempC}C ${conditionLabel}`,
      };

      this.cache.set(cacheKey, {
        value: context,
        expiresAt: now + this.cacheTtlMs,
      });

      return context;
    } catch {
      return buildFallbackWeather(trimmedCity);
    }
  }
}
