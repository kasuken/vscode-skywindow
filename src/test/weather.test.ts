import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  compass, condition, degrees, describe, emoji, extract, isDayAt, isImperial, LOCATORS, parseGeocode, parsePlace,
  Place, weatherUrl,
} from "../weather";

const AMSTERDAM: Place = { lat: 52.37, lon: 4.9, city: "Amsterdam", cc: "NL", offset: 3600, src: "test" };
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "..", "..", "test-fixtures", name), "utf8"));

test("ipapi.co answers become a place, with the UTC offset parsed", () => {
  const place = parsePlace(LOCATORS[0], {
    city: "Amsterdam", country_code: "NL", latitude: 52.37, longitude: 4.89, utc_offset: "+0100",
  });
  assert.deepEqual(place, { lat: 52.37, lon: 4.89, city: "Amsterdam", cc: "NL", offset: 3600, src: "ipapi.co" });
  assert.equal(parsePlace(LOCATORS[0], { latitude: 1, longitude: 2, utc_offset: "-0530" }).offset, -19800);
});

test("ipapi.co rate limits are errors, not a place at 0,0", () => {
  assert.throws(() => parsePlace(LOCATORS[0], { error: true, reason: "RateLimited" }), /RateLimited/);
});

test("ipwho.is and ip-api.com answers are understood", () => {
  const who = parsePlace(LOCATORS[1], {
    success: true, city: "Amsterdam", country_code: "NL", latitude: 52.37, longitude: 4.89, timezone: { offset: 3600 },
  });
  assert.equal(who.src, "ipwho.is");
  assert.equal(who.offset, 3600);
  assert.throws(() => parsePlace(LOCATORS[1], { success: false, message: "Reserved range" }), /Reserved range/);

  const api = parsePlace(LOCATORS[2], { status: "success", city: "Amsterdam", countryCode: "NL", lat: 52.37, lon: 4.89, offset: 3600 });
  assert.equal(api.src, "ip-api.com");
  assert.equal(api.cc, "NL");
  assert.throws(() => parsePlace(LOCATORS[2], { status: "fail", message: "private range" }), /private range/);
});

test("an answer without coordinates is refused", () => {
  assert.throws(() => parsePlace(LOCATORS[0], { city: "Nowhere" }), /no coordinates/);
});

test("the geocoder's first hit is used, and no hit is an error", () => {
  const place = parseGeocode("Amsterdam", { results: [{ name: "Amsterdam", latitude: 52.37403, longitude: 4.88969, country_code: "NL" }] });
  assert.equal(place.city, "Amsterdam");
  assert.equal(place.src, "settings");
  assert.throws(() => parseGeocode("Atlantis", {}), /no place called Atlantis/);
});

test("a real Open-Meteo answer is extracted like the badge does", () => {
  const wx = extract(fixture("forecast-amsterdam.json"), AMSTERDAM, false, 1000);
  assert.equal(wx.offset, 3600);
  assert.equal(wx.hours.length, 14);
  assert.equal(wx.days.length, 2);
  assert.equal(wx.fetched, 1000);
  assert.ok(wx.days[0][5] > wx.days[0][4], "sunset comes after sunrise");
  for (const hour of wx.hours) {
    assert.equal(hour.length, 4);
    assert.ok(hour.every((v) => typeof v === "number"));
  }
});

test("missing values become zero instead of breaking the scene", () => {
  const data = fixture("forecast-amsterdam.json");
  data.hourly.precipitation_probability[0] = null;
  data.current.wind_speed_10m = null;
  const wx = extract(data, AMSTERDAM, false, 0);
  assert.equal(wx.hours[0][2], 0);
  assert.equal(wx.wind, 0);
});

test("Open-Meteo errors are raised", () => {
  assert.throws(() => extract({ error: true, reason: "Latitude must be in range" }, AMSTERDAM, false, 0), /Latitude/);
});

test("the forecast URL rounds coordinates and picks units", () => {
  const url = weatherUrl({ ...AMSTERDAM, lat: 52.123456, lon: -4.98765 }, true);
  assert.match(url, /latitude=52\.123&longitude=-4\.988/);
  assert.match(url, /temperature_unit=fahrenheit&wind_speed_unit=mph/);
});

test("units follow the country unless set", () => {
  assert.equal(isImperial("auto", "US"), true);
  assert.equal(isImperial("auto", "NL"), false);
  assert.equal(isImperial("metric", "US"), false);
  assert.equal(isImperial("imperial", "NL"), true);
});

test("words, emoji and numbers read like the badge", () => {
  assert.equal(condition(0, false), "Clear night");
  assert.equal(condition(63, true), "Rain");
  assert.equal(emoji(0, true), "☀️");
  assert.equal(emoji(0, false), "🌙");
  assert.equal(emoji(95, true), "⛈️");
  assert.equal(degrees(-0.4), "0");
  assert.equal(degrees(2.5), "3");
  assert.equal(compass(270), "W");
  assert.equal(compass(350), "N");
});

test("day and night follow the forecast's sunrise and sunset", () => {
  const wx = extract(fixture("forecast-amsterdam.json"), AMSTERDAM, false, 0);
  const [, , , , rise, set] = wx.days[0];
  assert.equal(isDayAt(wx, rise + 60), true);
  assert.equal(isDayAt(wx, set + 60), false);
});

test("network errors are described in plain words", () => {
  assert.equal(describe(Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } })), "no internet (DNS failed)");
  assert.equal(describe(Object.assign(new Error("x"), { name: "TimeoutError" })), "timed out");
  assert.equal(describe(new Error("HTTP 429")), "HTTP 429");
});
