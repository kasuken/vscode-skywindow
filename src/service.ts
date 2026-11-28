// Keeps the location and forecast fresh, with the badge's timings and back-off,
// and shares them between VS Code windows so each window doesn't ask again.
import * as vscode from "vscode";
import {
  describe, extract, GEOCODE, isImperial, LOCATORS, parseGeocode, parsePlace, Place, Weather, weatherUrl,
} from "./weather";

const WEATHER_EVERY_S = 15 * 60;     // Open-Meteo refreshes its current values every 15 minutes
const LOCATE_EVERY_S = 6 * 3600;
const RETRY_S = 60;
const NEXT_SERVICE_S = 2;            // a failed location lookup tries the next service this soon
const MAX_BACKOFF_S = 15 * 60;
const TICK_MS = 15 * 1000;
const CACHE_KEY = "skyWindow.cache.v1";
const USER_AGENT = "vscode-skywindow (+https://github.com/kasuken/vscode-skywindow)";

interface Cache {
  place?: Place;
  located?: number;
  locatedFor?: string;
  wx?: Weather;
}

export interface SkyState {
  place?: Place;
  wx?: Weather;
  fault?: string;
  pending: boolean;
  status: string;
}

const now = (): number => Date.now() / 1000;
const backoff = (failures: number): number => Math.min(MAX_BACKOFF_S, RETRY_S * 2 ** Math.min(Math.max(0, failures - 1), 10));

async function getJson(url: string): Promise<Record<string, any>> {
  const response = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as Record<string, any>;
}

export class SkyService implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<SkyState>();
  readonly onDidChange = this.changed.event;

  private place?: Place;
  private located?: number;
  private wx?: Weather;
  private fault?: string;
  private pending = false;
  private nextLocate = 0;
  private nextWeather = 0;
  private locateFailures = 0;
  private weatherFailures = 0;
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    const cache = context.globalState.get<Cache>(CACHE_KEY) ?? {};
    if (cache.place && cache.locatedFor === this.locationSetting()) {
      this.place = cache.place;
      this.located = cache.located;
      if (this.located && now() - this.located < LOCATE_EVERY_S) {
        this.nextLocate = this.located + LOCATE_EVERY_S;
      }
    }
    if (cache.wx && this.place && this.samePlace(cache.wx, this.place)) {
      this.wx = cache.wx;
      this.nextWeather = cache.wx.fetched + WEATHER_EVERY_S;
    }
  }

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  get state(): SkyState {
    return { place: this.place, wx: this.wx, fault: this.fault, pending: this.pending, status: this.status() };
  }

  /** Ask again now: used by the Refresh command and when the settings change. */
  refresh(relocate = false): void {
    this.locateFailures = 0;
    this.weatherFailures = 0;
    if (relocate) {
      this.place = undefined;
      this.located = undefined;
      this.wx = undefined;
      this.fault = undefined;
      this.nextLocate = 0;
    }
    this.nextWeather = 0;
    this.emit();
    void this.tick();
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.changed.dispose();
  }

  // ------------------------------------------------------------- settings

  private config() {
    return vscode.workspace.getConfiguration("skyWindow");
  }

  private fixedPlace(): Place | undefined {
    const c = this.config();
    const lat = c.get<number | null>("location.latitude", null);
    const lon = c.get<number | null>("location.longitude", null);
    if (typeof lat === "number" && typeof lon === "number" && isFinite(lat) && isFinite(lon)) {
      return { lat, lon, city: c.get<string>("location.city", "") || "", cc: "", offset: 0, src: "settings" };
    }
    return undefined;
  }

  private city(): string {
    return (this.config().get<string>("location.city", "") || "").trim();
  }

  /** What the cached place was found for, so a settings change invalidates it. */
  private locationSetting(): string {
    const fixed = this.fixedPlace();
    return fixed ? `fixed:${fixed.lat},${fixed.lon}` : this.city() ? `city:${this.city()}` : "ip";
  }

  private imperial(): boolean {
    return isImperial(this.config().get<string>("units", "auto"), this.place?.cc);
  }

  // ------------------------------------------------------------- the loop

  private async tick(): Promise<void> {
    if (this.busy) {
      return;
    }
    this.busy = true;
    try {
      const fixed = this.fixedPlace();
      if (fixed && (!this.place || !this.samePlace(this.place, fixed) || this.place.src !== "settings")) {
        this.place = fixed;
        this.located = now();
        this.nextWeather = 0;
      }
      if (!fixed && now() >= this.nextLocate) {
        await this.locate();
      }
      if (this.place && now() >= this.nextWeather) {
        // another window may have fetched it a moment ago
        const shared = this.context.globalState.get<Cache>(CACHE_KEY)?.wx;
        if (shared && this.samePlace(shared, this.place) && shared.imperial === this.imperial()
            && now() - shared.fetched < WEATHER_EVERY_S - 30 && shared.fetched !== this.wx?.fetched) {
          this.wx = shared;
          this.nextWeather = shared.fetched + WEATHER_EVERY_S;
          this.emit();
        } else {
          await this.fetchWeather();
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async locate(): Promise<void> {
    const city = this.city();
    const url = city ? GEOCODE + encodeURIComponent(city) : LOCATORS[this.locateFailures % LOCATORS.length];
    this.pending = true;
    this.emit();
    try {
      const data = await getJson(url);
      const found = city ? parseGeocode(city, data) : parsePlace(url, data);
      const moved = !this.place || !this.samePlace(found, this.place);
      this.place = found;
      this.located = now();
      this.locateFailures = 0;
      this.fault = undefined;
      this.nextLocate = city ? Number.POSITIVE_INFINITY : now() + LOCATE_EVERY_S;
      if (moved || !this.wx) {
        this.nextWeather = 0;
      }
      this.save();
    } catch (error) {
      this.locateFailures += 1;
      if (!this.place) {
        this.fault = `Can't find where you are: ${describe(error)}`;
      }
      const rounds = Math.floor(this.locateFailures / LOCATORS.length);
      this.nextLocate = now() + (city || this.locateFailures % LOCATORS.length === 0 ? backoff(Math.max(1, rounds)) : NEXT_SERVICE_S);
    } finally {
      this.pending = false;
      this.emit();
    }
  }

  private async fetchWeather(): Promise<void> {
    const place = this.place!;
    const imperial = this.imperial();
    this.pending = true;
    this.emit();
    try {
      const data = await getJson(weatherUrl(place, imperial));
      this.wx = extract(data, place, imperial, Math.floor(now()));
      this.fault = undefined;
      this.weatherFailures = 0;
      this.nextWeather = now() + WEATHER_EVERY_S;
      this.save();
    } catch (error) {
      this.weatherFailures += 1;
      this.fault = `Weather ${describe(error)}`;
      this.nextWeather = now() + backoff(this.weatherFailures);
    } finally {
      this.pending = false;
      this.emit();
    }
  }

  // ------------------------------------------------------------- helpers

  private samePlace(a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean {
    return Math.abs(a.lat - b.lat) < 0.1 && Math.abs(a.lon - b.lon) < 0.1;
  }

  private save(): void {
    const cache: Cache = { place: this.place, located: this.located, locatedFor: this.locationSetting(), wx: this.wx };
    void this.context.globalState.update(CACHE_KEY, cache);
  }

  private status(): string {
    if (this.fault && !this.wx) {
      return this.fault;
    }
    if (!this.place) {
      return "Finding where you are...";
    }
    return `Reading the sky over ${this.place.city || "you"}...`;
  }

  private emit(): void {
    this.changed.fire(this.state);
  }
}
