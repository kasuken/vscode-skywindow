// Location and weather: the same services, parsing and rules as the badge app.

export interface Place {
  lat: number;
  lon: number;
  city: string;
  cc: string;
  offset: number;
  src: string;
}

/** [epoch, temperature, chance of rain %, WMO code] */
export type Hour = [number, number, number, number];
/** [WMO code, high, low, chance of rain %, sunrise epoch, sunset epoch] */
export type Day = [number, number, number, number, number, number];

export interface Weather {
  at: number;
  t: number;
  feels: number;
  rh: number;
  day: number;
  code: number;
  cloud: number;
  wind: number;
  dir: number;
  offset: number;
  imperial: boolean;
  lat: number;
  lon: number;
  hours: Hour[];
  days: Day[];
  fetched: number;
}

export const LOCATORS = [
  "https://ipapi.co/json/",
  "https://ipwho.is/",
  "http://ip-api.com/json/?fields=status,message,city,countryCode,lat,lon,offset",
];
export const GEOCODE = "https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&name=";

export function weatherUrl(place: Place, imperial: boolean): string {
  return (
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${place.lat.toFixed(3)}&longitude=${place.lon.toFixed(3)}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,cloud_cover," +
    "wind_speed_10m,wind_direction_10m" +
    "&hourly=temperature_2m,precipitation_probability,weather_code&forecast_hours=14" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
    "&forecast_days=2&timezone=auto&timeformat=unixtime" +
    `&temperature_unit=${imperial ? "fahrenheit" : "celsius"}&wind_speed_unit=${imperial ? "mph" : "kmh"}`
  );
}

type Json = Record<string, any>;

const num = (value: unknown, fallback = 0): number => (typeof value === "number" && isFinite(value) ? value : fallback);

function makePlace(lat: unknown, lon: unknown, city: unknown, cc: unknown, offset: unknown, src: string): Place {
  const la = Number(lat);
  const lo = Number(lon);
  if (!isFinite(la) || !isFinite(lo)) {
    throw new Error("no coordinates in the answer");
  }
  return {
    lat: la,
    lon: lo,
    city: String(city ?? "").slice(0, 40),
    cc: String(cc ?? "").toUpperCase().slice(0, 2),
    offset: Math.trunc(num(offset)),
    src,
  };
}

export function parsePlace(url: string, data: Json): Place {
  if (url.includes("ipapi.co")) {
    if (data.error) {
      throw new Error(String(data.reason || "lookup refused"));
    }
    const off = String(data.utc_offset || "+0000");
    const offset = (Number(off.slice(1, 3)) * 3600 + Number(off.slice(3, 5)) * 60) * (off[0] === "-" ? -1 : 1);
    return makePlace(data.latitude, data.longitude, data.city, data.country_code, offset, "ipapi.co");
  }
  if (url.includes("ipwho.is")) {
    if (data.success === false) {
      throw new Error(String(data.message || "lookup refused"));
    }
    return makePlace(data.latitude, data.longitude, data.city, data.country_code, data.timezone?.offset, "ipwho.is");
  }
  if (data.status !== "success") {
    throw new Error(String(data.message || "lookup refused"));
  }
  return makePlace(data.lat, data.lon, data.city, data.countryCode, data.offset, "ip-api.com");
}

export function parseGeocode(name: string, data: Json): Place {
  const hit = Array.isArray(data.results) ? data.results[0] : undefined;
  if (!hit) {
    throw new Error(`no place called ${name}`);
  }
  return makePlace(hit.latitude, hit.longitude, hit.name || name, hit.country_code, 0, "settings");
}

export function isImperial(units: string, cc: string | undefined): boolean {
  if (units === "imperial") {
    return true;
  }
  if (units === "metric") {
    return false;
  }
  return cc === "US" || cc === "LR" || cc === "MM";
}

export function extract(data: Json, place: Place, imperial: boolean, fetched: number): Weather {
  if (data.error) {
    throw new Error(String(data.reason || "weather refused"));
  }
  const cur = data.current;
  const hourly = data.hourly;
  const daily = data.daily;
  if (!cur || !hourly || !daily) {
    throw new Error("unexpected weather answer");
  }
  const hours: Hour[] = (hourly.time as number[]).map((t, i) => [
    t,
    num(hourly.temperature_2m[i]),
    num(hourly.precipitation_probability[i]),
    num(hourly.weather_code[i]),
  ]);
  const days: Day[] = (daily.time as number[]).map((_, i) => [
    num(daily.weather_code[i]),
    num(daily.temperature_2m_max[i]),
    num(daily.temperature_2m_min[i]),
    num(daily.precipitation_probability_max[i]),
    num(daily.sunrise[i]),
    num(daily.sunset[i]),
  ]);
  return {
    at: num(cur.time),
    t: num(cur.temperature_2m),
    feels: num(cur.apparent_temperature),
    rh: num(cur.relative_humidity_2m),
    day: num(cur.is_day, 1),
    code: num(cur.weather_code),
    cloud: num(cur.cloud_cover),
    wind: num(cur.wind_speed_10m),
    dir: num(cur.wind_direction_10m),
    offset: num(data.utc_offset_seconds),
    imperial,
    lat: place.lat,
    lon: place.lon,
    hours,
    days,
    fetched,
  };
}

export const CONDITIONS: Record<number, string> = {
  0: "Clear sky", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
  45: "Fog", 48: "Freezing fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Light showers", 81: "Showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
  95: "Thunderstorm", 96: "Storm with hail", 99: "Storm with hail",
};

export function kindOf(code: number): string {
  if (code <= 1) { return "clear"; }
  if (code === 2) { return "partly"; }
  if (code === 3) { return "cloudy"; }
  if (code === 45 || code === 48) { return "fog"; }
  if (code >= 51 && code <= 57) { return "drizzle"; }
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) { return "rain"; }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) { return "snow"; }
  if (code >= 95) { return "storm"; }
  return "cloudy";
}

export function condition(code: number, day: boolean): string {
  if (!day && code === 0) {
    return "Clear night";
  }
  return CONDITIONS[code] ?? `Weather code ${code}`;
}

export function emoji(code: number, day: boolean): string {
  switch (kindOf(code)) {
    case "clear": return day ? (code === 1 ? "🌤️" : "☀️") : "🌙";
    case "partly": return day ? "⛅" : "☁️";
    case "cloudy": return "☁️";
    case "fog": return "🌫️";
    case "drizzle": return day ? "🌦️" : "🌧️";
    case "rain": return "🌧️";
    case "snow": return "🌨️";
    case "storm": return "⛈️";
    default: return "☁️";
  }
}

/** Is it daytime at this moment, by the forecast's own sunrise and sunset? */
export function isDayAt(wx: Weather, t: number): boolean {
  if (!wx.days.length || !(wx.days[0][5] > wx.days[0][4])) {
    return wx.day === 1;
  }
  return wx.days.some((d) => d[4] <= t && t < d[5]);
}

export const degrees = (value: number): string => String(Math.floor(value + 0.5));

export function compass(deg: number): string {
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.floor((deg + 22.5) / 45) % 8];
}

/** Socket errors arrive as codes; say what they mean. */
export function describe(error: unknown): string {
  const e = error as { name?: string; message?: string; cause?: { code?: string } };
  const code = e?.cause?.code;
  if (e?.name === "TimeoutError" || e?.name === "AbortError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
    return "timed out";
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "no internet (DNS failed)";
  }
  if (code === "ECONNRESET" || code === "ECONNREFUSED" || code === "EPIPE") {
    return "connection dropped";
  }
  return e?.message || String(error);
}
