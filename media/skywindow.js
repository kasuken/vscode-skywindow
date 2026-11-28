// Sky Window renderer: the badge app's scene, drawn on a canvas.
//
// The scene is laid out on the badge's 320x240 screen and scaled to fit, so it
// looks the same in a narrow sidebar and on a 4K panel. The extension host
// fetches the location and weather and posts them here; everything else (the
// sun, moon, colours, animation) is worked out in this file, as on the badge.
(function () {
  "use strict";

  // The badge's screen is 320x240. In a wide Explorer section the scene grows
  // sideways instead (more sky and hills either side), so W can be larger.
  let W = 320;
  const H = 240;
  const FRAME_MS = 33;
  const SLOW_FRAME_MS = 1000;
  const PANEL_MS = 9000;
  const SLIDE_MS = 450;
  const BODY = "'Mona Sans', 'Segoe UI', system-ui, sans-serif";
  const DISPLAY = "'DynaPuff', 'Mona Sans', 'Segoe UI', system-ui, sans-serif";

  const WHITE = [241, 245, 255];
  const MUTED = [168, 186, 212];
  const SKY_BLUE = [121, 200, 255];
  const GOOD = [95, 237, 171];
  const WARN = [255, 202, 114];
  const ERROR = [255, 121, 126];
  const VIOLET = [171, 140, 255];
  const AMBER = [255, 196, 92];
  const HALO = "rgba(2, 6, 18, 1)";
  const HALO_SPREAD = [[-1, 0], [2, 0], [0.5, -1], [0.5, 2.5]];

  // ------------------------------------------------------------- small helpers

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp8 = (v) => Math.round(clamp(v, 0, 255));
  const mix = (a, b, t) => {
    t = clamp(t, 0, 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  };
  const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const grey = (c) => {
    const lum = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    return [lum * 0.97, lum, lum * 1.06];
  };
  const css = (c, alpha = 1) => `rgba(${clamp8(c[0])}, ${clamp8(c[1])}, ${clamp8(c[2])}, ${clamp(alpha, 0, 1)})`;
  const smooth = (lo, hi, v) => {
    const t = clamp((v - lo) / (hi - lo), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);
  const rad = (d) => (d * Math.PI) / 180;

  // the badge's xorshift, so the stars and clouds sit exactly where they do there
  let seed = 0x2f6b1d3;
  function rnd() {
    let x = seed;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    seed = x;
    return x / 4294967296;
  }

  // ------------------------------------------------------------- weather words

  const CONDITIONS = {
    0: "Clear sky", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Light showers", 81: "Showers", 82: "Heavy showers", 85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Storm with hail", 99: "Storm with hail",
  };
  const STRENGTH = {
    1: 0.3, 2: 0.5, 51: 0.3, 53: 0.5, 55: 0.75, 56: 0.4, 57: 0.7, 61: 0.45, 63: 0.7, 65: 1.0, 66: 0.5, 67: 0.9,
    71: 0.4, 73: 0.65, 75: 1.0, 77: 0.45, 80: 0.45, 81: 0.7, 82: 1.0, 85: 0.5, 86: 1.0, 95: 0.8, 96: 1.0, 99: 1.0,
  };

  function kindOf(code) {
    if (code <= 1) return "clear";
    if (code === 2) return "partly";
    if (code === 3) return "cloudy";
    if (code === 45 || code === 48) return "fog";
    if (code >= 51 && code <= 57) return "drizzle";
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
    if (code >= 95) return "storm";
    return "cloudy";
  }
  const condition = (code, day) => (!day && code === 0 ? "Clear night" : CONDITIONS[code] || "Weather code " + code);
  const degrees = (v) => String(Math.floor(v + 0.5));
  const compass = (deg) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.floor((deg + 22.5) / 45) % 8];
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const LONG_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  // ------------------------------------------------------------- state from the host

  let wx = null;          // the forecast, as the badge extracts it
  let place = null;       // { city, cc, src }
  let fault = null;
  let pending = false;
  let status = "Finding where you are...";
  let lightsOn = true;
  let animate = true;
  let fakeNow = null;     // [epoch, performance.now()] for the preview page

  function nowUtc() {
    if (fakeNow) return fakeNow[0] + (performance.now() - fakeNow[1]) / 1000;
    return Date.now() / 1000;
  }
  const offset = () => (wx ? wx.offset || 0 : 0);
  function local(t) {
    const d = new Date((t + offset()) * 1000);
    return {
      h: d.getUTCHours(), m: d.getUTCMinutes(), day: d.getUTCDate(), month: d.getUTCMonth(),
      weekday: (d.getUTCDay() + 6) % 7,
    };
  }
  const hhmm = (t) => {
    const l = local(t);
    return String(l.h).padStart(2, "0") + ":" + String(l.m).padStart(2, "0");
  };

  // ------------------------------------------------------------- scenery

  const HORIZON = 150;
  const backHillY = (x) => 146 + Math.sin(x * 0.017 + 1.2) * 8 + Math.sin(x * 0.051) * 3;
  const frontHillY = (x) => 166 + Math.sin(x * 0.011 + 2.6) * 10 + Math.sin(x * 0.043 + 0.4) * 3;

  function hill(fn) {
    const pts = [];
    for (let x = -4; x < W + 12; x += 8) pts.push([x, fn(x)]);
    pts.push([W + 4, H], [-4, H]);
    return pts;
  }
  let BACK_HILL, FRONT_HILL, DECK, MISTS, PINES, CABIN_X, CABIN_Y;

  function deck(base, amp, phase) {
    const pts = [[-80, -2]];
    for (let x = -80; x < W + 90; x += 10) {
      pts.push([x, base + Math.sin(x * 0.031 + phase) * amp + Math.sin(x * 0.083 + phase * 2) * amp * 0.45]);
    }
    pts.push([W + 80, -2]);
    return pts;
  }

  function mist(base, phase) {
    const pts = [];
    for (let x = -60; x < W + 70; x += 12) pts.push([x, base + Math.sin(x * 0.025 + phase) * 5]);
    for (let x = W + 60; x > -61; x -= 12) pts.push([x, base + 16 + Math.sin(x * 0.02 + phase + 1) * 4]);
    return pts;
  }

  const STARS = [];
  for (let i = 0; i < 48; i++) STARS.push([rnd() * W, 3 + rnd() * 140, 0.35 + rnd() * 0.65, rnd() * 6.3, 0.6 + rnd() * 1.6]);

  // cumulus outline: [dx, radius] with every puff resting on one flat base
  const PUFFS = [[-20, 9], [-6, 14], [10, 12], [23, 8]];
  const CLOUDS = [];
  for (let i = 0; i < 9; i++) CLOUDS.push([rnd() * (W + 120) - 60, 22 + ((i * 37) % 86), 0.7 + rnd() * 0.6, i % 2]);



  const MAX_DROPS = 140;
  const drops = [];
  for (let i = 0; i < MAX_DROPS; i++) drops.push([rnd() * (W + 60) - 30, rnd() * H, 0.6 + rnd() * 0.8, rnd() * 6.3]);

  // everything that depends on the scene's width; the cabin and its trees stay
  // at the right-hand end, as on the badge
  let laidOutFor = 0;
  function layout() {
    if (laidOutFor === W) return;
    const grew = laidOutFor !== 0;
    laidOutFor = W;
    BACK_HILL = hill(backHillY);
    FRONT_HILL = hill(frontHillY);
    DECK = deck(40, 7, 0.0);
    MISTS = [0, 1, 2].map((i) => mist(108 + i * 22, i * 1.9));
    const right = W - 320;
    PINES = [
      [30, backHillY(30), 0.8], [44, backHillY(44), 1.0], [56, backHillY(56), 0.75], [124, backHillY(124), 0.85],
      [226 + right, frontHillY(226 + right), 1.2], [292 + right, frontHillY(292 + right), 1.05], [306 + right, frontHillY(306 + right), 0.8],
    ];
    CABIN_X = 262 + right;
    CABIN_Y = frontHillY(CABIN_X) + 3;
    PANEL_W = Math.min(W - 24, 420);
    PANEL_X = (W - PANEL_W) / 2;
    // spread the rain and snow over the new width
    if (grew) for (const d of drops) d[0] = rnd() * (W + 60) - 30;
  }

  // ------------------------------------------------------------- sky colours

  // [elevation, top of the sky, bottom of the sky]; elevation runs -1 at the
  // middle of the night to 0 at sunrise or sunset to 1 at the middle of the day
  const SKY_KEYS = [
    [-1.0, [5, 8, 24], [14, 20, 46]],
    [-0.22, [7, 11, 32], [22, 28, 62]],
    [-0.08, [24, 26, 72], [88, 62, 118]],
    [0.0, [58, 66, 134], [248, 148, 104]],
    [0.08, [70, 112, 196], [252, 194, 144]],
    [0.25, [58, 132, 222], [156, 204, 246]],
    [1.0, [38, 116, 222], [128, 192, 248]],
  ];
  const SKY_BOTTOM = 186;

  function skyPair(e) {
    for (let i = 0; i < SKY_KEYS.length - 1; i++) {
      const [e0, top0, bottom0] = SKY_KEYS[i];
      const [e1, top1, bottom1] = SKY_KEYS[i + 1];
      if (e <= e1) {
        const t = (e - e0) / (e1 - e0);
        return [mix(top0, top1, t), mix(bottom0, bottom1, t)];
      }
    }
    const last = SKY_KEYS[SKY_KEYS.length - 1];
    return [last[1], last[2]];
  }

  const sky = {};

  function solar(t) {
    const dayNow = wx ? wx.day : 1;
    const days = wx ? wx.days : [];
    if (t == null || !days.length) return dayNow ? [0.55, 0.42] : [-0.7, null];
    const r0 = days[0][4], s0 = days[0][5];
    let r1, s1;
    if (days.length > 1 && days[1][5] > days[1][4]) {
      r1 = days[1][4];
      s1 = days[1][5];
    } else {
      r1 = r0 + 86400;
      s1 = s0 + 86400;
    }
    if (!(r0 && s0 && s0 > r0)) return dayNow ? [0.6, 0.5] : [-0.8, null];  // polar day or night
    let a, b, up;
    if (t < r0) [a, b, up] = [s0 - 86400, r0, false];
    else if (t < s0) [a, b, up] = [r0, s0, true];
    else if (t < r1) [a, b, up] = [s0, r1, false];
    else if (t < s1) [a, b, up] = [r1, s1, true];
    else [a, b, up] = [s1, r1 + 86400, false];
    const p = (t - a) / Math.max(1, b - a);
    return up ? [Math.sin(Math.PI * p), p] : [-Math.sin(Math.PI * p), null];
  }

  const SYNODIC = 29.530588853;
  const NEW_MOON = 947182440; // 2000-01-06 18:14 UTC

  function moon(t) {
    const age = ((((t - NEW_MOON) / 86400 / SYNODIC) % 1) + 1) % 1;
    const days = wx ? wx.days : [];
    let noon;
    if (days.length && days[0][5] > days[0][4]) noon = (days[0][4] + days[0][5]) / 2;
    else noon = Math.floor(t / 86400) * 86400 + 43200 - (wx ? wx.lon : 0) * 240;
    const transit = noon + age * 86400;
    let best = transit;
    for (const c of [transit - 86400, transit + 86400]) if (Math.abs(t - c) < Math.abs(t - best)) best = c;
    const p = (t - (best - 6.2 * 3600)) / (12.4 * 3600);
    return [p > 0 && p < 1 ? p : null, age];
  }

  function noonHeight(t) {
    const lat = wx ? wx.lat : 45.0;
    const d = t != null ? new Date(t * 1000) : null;
    const doy = d ? Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1 : 172;
    const declination = -23.44 * Math.cos(((2 * Math.PI) / 365) * (doy + 10));
    const elevation = 90 - Math.abs(lat - declination);
    return clamp(elevation / 65, 0.35, 1.0);
  }

  let skyKey = null;

  function updateSky() {
    const t = nowUtc();
    sky.t = t;
    [sky.e, sky.sunP] = solar(t);
    [sky.moonP, sky.moonAge] = moon(t);
    sky.arcH = (HORIZON - 34) * noonHeight(t);
    const key = [Math.trunc(sky.e * 160), wx ? wx.at : 0, wx ? wx.code : -1, Math.trunc(sky.moonAge * 60)].join();
    if (key !== skyKey) {
      skyKey = key;
      skyColours(sky.e, t);
    }
  }

  function skyColours(e, t) {
    const s = sky;
    const code = wx ? wx.code : 2;
    const kind = kindOf(code);
    const strength = STRENGTH[code] != null ? STRENGTH[code] : kind === "cloudy" || kind === "fog" ? 1.0 : 0.0;
    let cloud = (wx ? wx.cloud : 40) / 100;
    const wet = kind === "drizzle" || kind === "rain" || kind === "snow" || kind === "storm";
    if (wet) cloud = Math.max(cloud, 0.8);
    Object.assign(s, { kind, strength, cloud, wet });

    const daylight = smooth(-0.16, 0.22, e);
    const warm = Math.max(0, 1 - Math.abs(e) / 0.2) * (1 - cloud * 0.8);
    s.daylight = daylight;
    s.warm = warm;
    s.starlight = smooth(0.05, 0.22, -e) * (1 - cloud * 0.92) * (kind === "fog" ? 0 : 1);

    let [top, bottom] = skyPair(e);
    const overcast = cloud * 0.72 + (wet ? 0.18 : 0);
    top = mix(top, grey(top), overcast);
    bottom = mix(bottom, grey(bottom), overcast);
    const dim = 1 - (kind === "storm" ? 0.38 : wet ? 0.2 : 0) * daylight;
    top = scale(top, dim);
    bottom = scale(bottom, dim);
    const haze = mix([30, 34, 46], [196, 202, 212], daylight);
    if (kind === "fog") {
      top = mix(top, haze, 0.55);
      bottom = mix(bottom, haze, 0.75);
    }
    s.top = top;
    s.bottom = bottom;

    let cloudDay = mix([246, 248, 252], [150, 158, 176], (wet ? strength : 0) + (kind === "cloudy" ? 0.25 : 0));
    if (kind === "storm") cloudDay = [112, 118, 136];
    s.cloudRgb = mix(mix([40, 46, 72], cloudDay, daylight), [255, 170, 150], warm * 0.45);
    s.cloudCount = cloud < 0.06 ? 0 : Math.min(CLOUDS.length, 1 + Math.trunc(cloud * (CLOUDS.length - 1) + 0.5));
    s.deck = cloud >= 0.72;
    s.deckRgb = mix(skyAt(18), s.cloudRgb, 0.78);
    s.cloudKey = [s.cloudCount, ...s.cloudRgb.map((v) => clamp8(v) >> 3)].join();

    const snowy = kind === "snow";
    let back = mix([22, 30, 52], [70, 108, 122], daylight);
    let front = mix([13, 20, 34], [50, 92, 78], daylight);
    if (snowy) {
      back = mix([64, 72, 100], [198, 208, 226], daylight);
      front = mix([84, 94, 124], [232, 238, 246], daylight);
    }
    back = mix(back, [250, 160, 120], warm * 0.18);
    if (kind === "fog") {
      back = mix(back, haze, 0.6);
      front = mix(front, haze, 0.3);
    }
    s.back = back;
    s.front = front;
    const pine = snowy ? mix(front, [40, 70, 60], 0.5) : scale(front, 0.72);
    s.pine = pine;
    s.pineBack = mix(back, pine, 0.4);
    s.snowCap = snowy;
    s.cabinWall = mix([40, 30, 34], [150, 96, 70], daylight);
    s.cabinRoof = snowy ? [236, 240, 248] : mix([26, 20, 26], [110, 56, 52], daylight);
    s.lamp = daylight < 0.6;
    s.landKey = [...back, ...front].map(clamp8).concat([snowy, s.lamp, Math.trunc(daylight * 24)]).join();

    let tempC = wx ? wx.t : 10;
    if (wx && wx.imperial) tempC = ((tempC - 32) * 5) / 9;
    s.smoke = tempC < 16;
    s.smokeRgb = mix([84, 90, 112], [214, 218, 228], daylight);

    let wind = wx ? wx.wind : 8;
    if (wx && wx.imperial) wind *= 1.609;
    const direction = wx ? wx.dir : 270;
    // the wind blows from wx.dir; seen facing north, wind from the east drifts left
    const drift = -Math.sin(rad(direction));
    // straight north or south winds would park the clouds; keep them moving a little
    s.drift = Math.abs(drift) >= 0.3 ? drift : drift >= 0 ? 0.3 : -0.3;
    s.wind = wind;
    s.cloudSpeed = 1.5 + wind * 0.25;

    if (kind === "snow") s.dropCount = Math.trunc(MAX_DROPS * (0.25 + 0.55 * strength));
    else if (kind === "drizzle") s.dropCount = Math.trunc(MAX_DROPS * (0.2 + 0.25 * strength));
    else if (kind === "rain" || kind === "storm") s.dropCount = Math.trunc(MAX_DROPS * (0.3 + 0.7 * strength));
    else s.dropCount = 0;
    s.rain = css(mix([120, 140, 190], [196, 214, 240], daylight), kind !== "drizzle" ? 150 / 255 : 110 / 255);
    s.mist = css(mix([70, 76, 92], [214, 218, 226], daylight), 70 / 255);
    s.veil = kind === "fog" ? css(haze, 60 / 255) : null;

    const sun = mix([255, 132, 72], [255, 242, 200], smooth(0.0, 0.35, e));
    s.sunCore = css(sun);
    s.sunHalo = [css(sun, (26 / 255) * (1 - cloud * 0.7)), css(sun, (52 / 255) * (1 - cloud * 0.7))];
    s.sunHidden = cloud >= 0.9;

    // the lit part of the moon: the bright limb, then back along the terminator,
    // an ellipse whose width follows the phase
    const age = s.moonAge;
    const k = Math.cos(2 * Math.PI * age);
    s.moonLit = (1 - k) / 2;
    s.moonAlpha = (0.25 + 0.75 * (1 - daylight)) * (1 - cloud * 0.75);
    let side = age < 0.5 ? 1 : -1;
    if (wx && wx.lat < 0) side = -side;
    const pts = [];
    for (let a = -90; a <= 90; a += 15) pts.push([side * Math.cos(rad(a)), Math.sin(rad(a))]);
    for (let a = 90; a >= -90; a -= 15) pts.push([side * k * Math.cos(rad(a)), Math.sin(rad(a))]);
    s.moonShape = pts;

    s.storm = kind === "storm";
    s.rainSoon = false;
    if (wx && !wet && t != null) {
      for (const hour of wx.hours) if (hour[0] - t >= 0 && hour[0] - t < 2 * 3600 && hour[2] >= 60) s.rainSoon = true;
    }
  }

  // the sky colour at a height, following the badge's banded gradient
  function skyAt(y) {
    const i = clamp(y / 6, 0, 30);
    return mix(sky.top, sky.bottom, Math.pow(i / 30, 1.4));
  }

  // ------------------------------------------------------------- canvas plumbing

  const wrap = document.getElementById("window");
  const canvas = document.getElementById("sky");
  const ctx = canvas.getContext("2d");
  const footer = document.getElementById("footer");
  let S = 1; // device pixels per scene pixel

  function layer(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w * S));
    c.height = Math.max(1, Math.ceil(h * S));
    const g = c.getContext("2d");
    g.scale(S, S);
    return [c, g];
  }

  function path(g, pts) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
  }
  function circle(g, x, y, r) {
    g.beginPath();
    g.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
    g.fill();
  }
  function tri(g, x1, y1, x2, y2, x3, y3) {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.lineTo(x3, y3);
    g.closePath();
    g.fill();
  }
  function line(g, x1, y1, x2, y2, width) {
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }

  // ------------------------------------------------------------- live painting

  function drawSky() {
    const grad = ctx.createLinearGradient(0, 0, 0, SKY_BOTTOM);
    for (let i = 0; i <= 8; i++) grad.addColorStop(i / 8, css(skyAt((SKY_BOTTOM * i) / 8)));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, SKY_BOTTOM);
  }

  function drawStars(t) {
    if (sky.starlight <= 0.02) return;
    const spread = W / 320;
    for (const [x0, y, bright, phase, speed] of STARS) {
      const x = x0 * spread;
      const level = Math.trunc(15 * bright * (0.6 + 0.4 * Math.sin(t * speed + phase))) / 15;
      ctx.fillStyle = `rgba(255, 250, 235, ${sky.starlight * level})`;
      circle(ctx, x + 0.5, y + 0.5, bright > 0.85 ? 1.0 : 0.6);
    }
  }

  const shooting = [null, 20.0];
  function drawShootingStar(t, dt) {
    if (sky.starlight < 0.5) return;
    if (shooting[0] === null) {
      shooting[1] -= dt;
      if (shooting[1] <= 0) {
        shooting[0] = [t, 90 + rnd() * 200, 8 + rnd() * 50];
        shooting[1] = 25 + rnd() * 50;
      }
      return;
    }
    const [start, x0, y0] = shooting[0];
    const k = (t - start) / 0.8;
    if (k >= 1) {
      shooting[0] = null;
      return;
    }
    const x = x0 - k * 150, y = y0 + k * 60;
    ctx.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const f = i / 6;
      ctx.strokeStyle = `rgba(255, 255, 240, ${(220 / 255) * (1 - f) * (1 - k * 0.6)})`;
      line(ctx, x + f * 30, y - f * 12, x + (f + 0.17) * 30, y - (f + 0.17) * 12, 1.5);
    }
  }

  const arcPoint = (p) => [22 + p * (W - 44), HORIZON - 4 - Math.sin(Math.PI * p) * sky.arcH];

  function drawSun() {
    if (sky.sunP === null || sky.sunHidden) return;
    const [x, y] = arcPoint(sky.sunP);
    ctx.fillStyle = sky.sunHalo[0];
    circle(ctx, x, y, 26);
    ctx.fillStyle = sky.sunHalo[1];
    circle(ctx, x, y, 17);
    ctx.fillStyle = sky.sunCore;
    circle(ctx, x, y, 10);
  }

  function drawMoon() {
    const p = sky.moonP;
    if (p === null || sky.moonAlpha < 0.08 || sky.moonLit < 0.04) return;
    const [x, y] = arcPoint(p);
    const r = 8, alpha = sky.moonAlpha;
    ctx.fillStyle = `rgba(236, 236, 214, ${alpha * 0.12})`;
    circle(ctx, x, y, 19);
    ctx.fillStyle = css(mix(skyAt(y), [80, 84, 108], 0.45), alpha * 0.9); // the dark side, in earthshine
    circle(ctx, x, y, r);
    ctx.fillStyle = `rgba(240, 238, 218, ${alpha})`;
    path(ctx, sky.moonShape.map(([px, py]) => [x + px * r, y + py * r]));
    ctx.fill();
  }

  let cloudSprites = [];
  let cloudsDrawn = null;

  function renderClouds() {
    cloudSprites = [];
    for (let i = 0; i < sky.cloudCount; i++) {
      const [, , size] = CLOUDS[i];
      const ox = 29 * size + 3;
      const h = 30 * size + 8;
      const [c, g] = layer(60 * size + 8, h);
      const base = h - 5;
      for (const [colour, dy] of [[scale(sky.cloudRgb, 0.86), 3], [sky.cloudRgb, 0]]) {
        g.fillStyle = css(colour);
        for (const [dx, r] of PUFFS) circle(g, ox + dx * size, base + dy - r * size, r * size);
        g.fillRect(ox + PUFFS[0][0] * size, base + dy - PUFFS[3][1] * size, (PUFFS[3][0] - PUFFS[0][0]) * size, PUFFS[3][1] * size + 0.5);
      }
      cloudSprites.push([c, ox, base, 60 * size + 8, h]);
    }
    cloudsDrawn = sky.cloudKey;
  }

  function drawClouds(t) {
    if (sky.deck) {
      ctx.save();
      ctx.translate(Math.sin(t * 0.04) * 50, 0);
      ctx.fillStyle = css(sky.deckRgb);
      path(ctx, DECK);
      ctx.fill();
      ctx.restore();
    }
    const span = W + 140;
    cloudSprites.forEach(([img, ox, base, w, h], i) => {
      const [x0, y, , depth] = CLOUDS[i];
      const speed = sky.cloudSpeed * (depth === 0 ? 0.6 : 1.0);
      const start = ((x0 + 60) * (W + 120)) / 440 - 60;
      const x = ((((start + 70 + sky.drift * t * speed) % span) + span) % span) - 70;
      ctx.globalAlpha = depth === 0 ? 0.55 : 0.92;
      ctx.drawImage(img, x - ox, y - base, w, h);
    });
    ctx.globalAlpha = 1;
  }

  let landImg = null;
  let landDrawn = null;
  const LAND_Y = 118;
  const LAND_H = 68;

  function drawPine(g, x, y, size, body) {
    g.fillStyle = css(body);
    const w = 7 * size, h = 16 * size;
    tri(g, x - w, y - h * 0.35, x + w, y - h * 0.35, x, y - h);
    tri(g, x - w * 1.25, y + 1, x + w * 1.25, y + 1, x, y - h * 0.62);
    if (sky.snowCap) {
      g.fillStyle = css([240, 244, 250]);
      tri(g, x - w * 0.45, y - h * 0.8, x + w * 0.45, y - h * 0.8, x, y - h);
    }
  }

  function renderLand() {
    const [c, g] = layer(W, LAND_H);
    g.translate(0, -LAND_Y);
    g.fillStyle = css(sky.back);
    path(g, BACK_HILL);
    g.fill();
    for (const [x, y, size] of PINES.slice(0, 4)) drawPine(g, x, y + 2, size, sky.pineBack);
    g.fillStyle = css(sky.front);
    path(g, FRONT_HILL);
    g.fill();
    for (const [x, y, size] of PINES.slice(4)) drawPine(g, x, y + 3, size, sky.pine);
    const x = CABIN_X, y = CABIN_Y;
    g.fillStyle = css(sky.cabinWall);
    g.fillRect(x - 12, y - 13, 24, 13);
    g.fillRect(x + 6, y - 25, 4, 9); // chimney
    g.fillStyle = css(sky.cabinRoof);
    tri(g, x - 16, y - 12, x + 16, y - 12, x, y - 24);
    if (sky.lamp) {
      g.fillStyle = `rgba(255, 190, 100, ${(70 / 255) * (1 - sky.daylight)})`;
      circle(g, x - 5, y - 6, 7);
    }
    g.fillStyle = sky.lamp ? css([255, 200, 110]) : css([70, 84, 110]);
    g.fillRect(x - 8, y - 9, 6, 5);
    g.fillStyle = css([20, 14, 16]);
    g.fillRect(x + 2, y - 9, 5, 9);
    landImg = c;
    landDrawn = sky.landKey;
  }

  function drawLand() {
    ctx.drawImage(landImg, 0, LAND_Y, W, LAND_H);
    ctx.fillStyle = css(sky.front);
    ctx.fillRect(0, LAND_Y + LAND_H - 1, W, H - LAND_Y - LAND_H + 1);
  }

  function drawSmoke(t) {
    if (!sky.smoke) return;
    const lean = sky.drift * Math.min(1, 0.2 + sky.wind / 25);
    const cx = CABIN_X + 8, cy = CABIN_Y - 26;
    const rise = 40 - Math.abs(lean) * 16;
    for (let i = 0; i < 7; i++) {
      const a = (t * 0.22 + i / 7) % 1;
      ctx.fillStyle = css(sky.smokeRgb, (110 / 255) * (1 - Math.trunc(a * 7) / 7));
      circle(ctx, cx + lean * a * 46 + Math.sin(a * 7 + i) * 2.5, cy - a * rise, 1.6 + a * 6);
    }
  }

  function drawMist(t) {
    if (sky.kind !== "fog") return;
    ctx.fillStyle = sky.mist;
    MISTS.forEach((pts, i) => {
      ctx.save();
      ctx.translate(Math.sin(t * 0.12 + i * 1.4) * 40, 0);
      path(ctx, pts);
      ctx.fill();
      ctx.restore();
    });
  }

  function drawPrecipitation(dt, t) {
    const count = sky.dropCount;
    if (count <= 0) return;
    const snow = sky.kind === "snow";
    const drift = sky.drift * Math.min(1, sky.wind / 30);
    const span = W + 60, bottom = H + 4;
    if (snow) {
      ctx.fillStyle = "rgba(248, 250, 255, 0.9)";
      const fall = 26 * dt, sway = 9 * dt, slide = drift * 22 * dt;
      for (let i = 0; i < count; i++) {
        const d = drops[i];
        let y = d[1] + fall * d[2];
        const x = ((((d[0] + slide + Math.sin(t * 1.3 + d[3]) * sway + 30) % span) + span) % span) - 30;
        if (y > bottom) y = -10 - rnd() * 30;
        d[0] = x;
        d[1] = y;
        circle(ctx, x, y, 1.1 + d[2] * 0.8);
      }
      return;
    }
    const drizzle = sky.kind === "drizzle";
    ctx.strokeStyle = sky.rain;
    ctx.lineCap = "butt";
    ctx.lineWidth = 1.2;
    const speed = drizzle ? 150 : 260;
    const slant = drift * 70;
    const fall = speed * dt, slide = slant * dt, lean = slant / speed;
    const length = drizzle ? 6 : 13;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const d = drops[i];
      let y = d[1] + fall * d[2];
      const x = ((((d[0] + slide + 30) % span) + span) % span) - 30;
      if (y > bottom) y = -10 - rnd() * 30;
      d[0] = x;
      d[1] = y;
      const k = length * d[2];
      ctx.moveTo(x, y);
      ctx.lineTo(x + lean * k, y + k);
    }
    ctx.stroke();
  }

  const lightning = [null, 4.0, []];
  function drawLightning(t, dt) {
    if (!sky.storm) {
      lightning[0] = null;
      return;
    }
    if (lightning[0] === null || t - lightning[0] > 1.2) {
      lightning[1] -= dt;
      if (lightning[1] <= 0) {
        lightning[0] = t;
        lightning[1] = 3 + rnd() * 7;
        let x = 40 + rnd() * (W - 80), y = 26;
        const pts = [[x, y]];
        while (y < backHillY(x)) {
          y += 12 + rnd() * 10;
          x += (rnd() - 0.5) * 28;
          pts.push([x, Math.min(y, backHillY(x) + 2)]);
        }
        lightning[2] = pts;
      }
    }
    if (lightning[0] === null) return;
    const age = t - lightning[0];
    if (age < 0.16) {
      ctx.lineJoin = "round";
      for (const [width, alpha] of [[5, 70 / 255], [1.6, 1]]) {
        ctx.strokeStyle = `rgba(236, 230, 255, ${alpha})`;
        ctx.lineWidth = width;
        ctx.beginPath();
        lightning[2].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    }
    if (age < 0.45) {
      // a second, weaker flicker after the first flash, as real strikes do
      const k = age / 0.45;
      const flash = (1 - k) * (0.7 + 0.3 * Math.sin(age * 60));
      ctx.fillStyle = `rgba(230, 228, 255, ${(150 / 255) * Math.max(0, flash)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  const flashing = (t) => sky.storm && lightning[0] !== null && t - lightning[0] < 0.3;

  // ------------------------------------------------------------- text and panels

  let g = ctx;       // where the text helpers draw: a layer being built
  let ink = null;    // set while drawing the shadow pass of the header

  function fit(text, size, face, maxWidth) {
    g.font = `500 ${size}px ${face}`;
    let width = g.measureText(text).width;
    if (width > maxWidth) {
      size *= maxWidth / width;
      g.font = `500 ${size}px ${face}`;
      width = g.measureText(text).width;
    }
    return [size, width];
  }

  // align: 0 left, 1 centre, 2 right. shadow: part of the soft halo behind header text.
  function textAt(text, x, y, size, face, colour, maxWidth = 296, align = 0, shadow = true) {
    const [fsize, width] = fit(text, size, face, maxWidth);
    if (align === 1) x -= width / 2;
    else if (align === 2) x -= width;
    g.textBaseline = "top";
    if (ink) {
      if (shadow) {
        g.fillStyle = ink;
        for (const [dx, dy] of HALO_SPREAD) g.fillText(text, x + dx, y + dy);
      }
      return width;
    }
    g.fillStyle = typeof colour === "string" ? colour : css(colour);
    g.fillText(text, x, y);
    void fsize;
    return width;
  }

  // a number with a degree sign; DynaPuff's is drawn from Mona Sans, as on the badge
  function temperature(value, x, y, size, colour, align = 0, shadow = true, face = DISPLAY) {
    const digits = typeof value === "string" ? value : degrees(value);
    const [sizeDigits, w] = fit(digits, size, face, 200);
    const width = face === DISPLAY ? w - size * 0.1 : w;
    g.font = `500 ${size * 0.62}px ${BODY}`;
    const mark = g.measureText("°").width;
    const total = width + mark;
    if (align === 1) x -= total / 2;
    else if (align === 2) x -= total;
    textAt(digits, x, y, sizeDigits, face, colour, 200, 0, shadow);
    textAt("°", x + width, y + (face === DISPLAY ? size * 0.08 : 0), size * 0.62, BODY, colour, 40, 0, shadow);
    return total;
  }

  function headerContent() {
    const t = sky.t;
    const l = local(t);
    const clock = [
      String(l.h).padStart(2, "0") + ":" + String(l.m).padStart(2, "0"),
      `${DAYS[l.weekday]} ${l.day} ${MONTHS[l.month]}`,
    ];
    if (!wx) return ["waiting", clock];
    const where = place && place.city ? place.city : "";
    const line = where + (where ? "  ·  " : "") + "feels " + degrees(wx.feels) + "°";
    return ["weather", degrees(wx.t), condition(wx.code, wx.day), line, clock];
  }

  let headerImg = null;
  let headerDrawn = null;

  function paintHeader(content) {
    let clock;
    if (content[0] === "weather") {
      const [, temp, words, line] = content;
      clock = content[4];
      temperature(temp, 14, 2, 46, WHITE);
      textAt(words, 16, 58, 16, BODY, WHITE, 200);
      textAt(line, 16, 78, 12, BODY, css(WHITE, 215 / 255), 200);
    } else {
      clock = content[1];
      textAt("Sky Window", 16, 8, 26, DISPLAY, WHITE, 200);
      textAt("The sky outside, live", 16, 44, 13, BODY, css(WHITE, 215 / 255), 200);
    }
    if (clock) {
      textAt(clock[0], W - 14, 4, 26, DISPLAY, WHITE, 120, 2);
      textAt(clock[1], W - 15, 36, 12, BODY, css(WHITE, 215 / 255), 120, 2);
    }
  }

  // the header twice: dark and blurred for a halo that reads over any sky, then the text
  function renderHeader(content) {
    const [haloCanvas, haloCtx] = layer(W, 96);
    const [c, hc] = layer(W, 96);
    g = haloCtx;
    ink = HALO;
    paintHeader(content);
    ink = null;
    hc.save();
    hc.setTransform(1, 0, 0, 1, 0, 0);
    hc.filter = `blur(${2.5 * S}px)`;
    hc.drawImage(haloCanvas, 0, 0);
    hc.restore();
    g = hc;
    paintHeader(content);
    g = ctx;
    headerImg = c;
    headerDrawn = JSON.stringify(content);
  }

  const PANEL_Y = 180, PANEL_H = 56;
  let PANEL_X = 12, PANEL_W = 296;
  const CLOUD_ICON = [[-4, 1, 3.6], [0, -2, 5.0], [4.6, 1, 3.4]];
  const CRESCENT = [];
  for (let a = 40; a < 330; a += 20) CRESCENT.push([Math.cos(rad(a)), Math.sin(rad(a))]);
  for (let a = 300; a > 50; a -= 20) CRESCENT.push([0.42 + 0.78 * Math.cos(rad(a)), -0.18 + 0.78 * Math.sin(rad(a))]);

  function iconCloud(cx, cy, s, colour) {
    g.fillStyle = css(colour);
    for (const [dx, dy, r] of CLOUD_ICON) circle(g, cx + dx * s, cy + dy * s, r * s);
    g.fillRect(cx - 4 * s, cy + 1 * s, 8.6 * s, 3.4 * s);
  }
  function iconSun(cx, cy, s) {
    g.fillStyle = css(AMBER, 60 / 255);
    circle(g, cx, cy, 8.5 * s);
    g.fillStyle = css(AMBER);
    circle(g, cx, cy, 5.2 * s);
  }
  function iconMoon(cx, cy, s) {
    g.fillStyle = css([236, 234, 214]);
    path(g, CRESCENT.map(([x, y]) => [cx + x * 5.4 * s, cy + y * 5.4 * s]));
    g.fill();
  }

  function drawIcon(code, day, cx, cy, s = 1.0) {
    const kind = kindOf(code);
    if (kind === "clear") return (day ? iconSun : iconMoon)(cx, cy, s);
    if (kind === "partly") {
      (day ? iconSun : iconMoon)(cx - 3 * s, cy - 3 * s, s * 0.85);
      return iconCloud(cx + 2 * s, cy + 2 * s, s, [222, 230, 244]);
    }
    if (kind === "fog") {
      g.fillStyle = css([190, 200, 216]);
      [[12, 0], [16, -1], [10, 2]].forEach(([w, dx], i) => g.fillRect(cx - (w / 2) * s + dx * s, cy - 5 * s + i * 4 * s, w * s, 2 * s));
      return;
    }
    const wet = kind === "drizzle" || kind === "rain" || kind === "storm" || kind === "snow";
    iconCloud(cx, cy - (wet ? 3 * s : 0), s, wet ? [160, 172, 196] : [222, 230, 244]);
    if (kind === "drizzle" || kind === "rain") {
      g.strokeStyle = css(SKY_BLUE);
      g.lineCap = "round";
      for (let i = 0; i < (kind === "rain" ? 3 : 2); i++) {
        const x = cx - 4 * s + i * 4 * s + (kind === "drizzle" ? 2 * s : 0);
        line(g, x, cy + 4 * s, x - 1.5 * s, cy + 8 * s, 1.4 * s);
      }
    } else if (kind === "snow") {
      g.fillStyle = css(WHITE);
      for (let i = 0; i < 3; i++) circle(g, cx - 4 * s + i * 4 * s, cy + 5.5 * s + (i % 2) * 2 * s, 1.2 * s);
    } else if (kind === "storm") {
      g.fillStyle = css(AMBER);
      tri(g, cx + 1 * s, cy + 1 * s, cx - 3 * s, cy + 6 * s, cx, cy + 6 * s);
      tri(g, cx, cy + 5 * s, cx + 3 * s, cy + 5 * s, cx - 2 * s, cy + 10 * s);
    }
  }

  function isDayAt(t) {
    if (!wx) return true;
    return wx.days.some((d) => d[4] <= t && t < d[5]);
  }
  function upcomingHours() {
    const t = sky.t;
    return (wx ? wx.hours : []).filter((h) => h[0] + 3600 > t);
  }

  // the panels draw in their own coordinates, into a layer the size of the panel
  function panelHours() {
    const hours = upcomingHours().filter((_, i) => i % 2 === 0).slice(0, 6);
    if (!hours.length) return panelMessage("No forecast yet", "");
    const w = PANEL_W / 6;
    hours.forEach(([t, temp, pop, code], i) => {
      const cx = w * (i + 0.5);
      textAt(i === 0 ? "Now" : String(local(t).h).padStart(2, "0"), cx, 3, 11, BODY, MUTED, w - 4, 1, false);
      drawIcon(code, isDayAt(t + 1800), cx, 23, 0.85);
      temperature(temp, cx, 31, 14, WHITE, 1, false, BODY);
      if (pop >= 30) textAt(pop + "%", cx, 42, 10, BODY, SKY_BLUE, w - 6, 1, false);
    });
  }

  function nextSunEvent() {
    const t = sky.t;
    if (!wx) return null;
    for (const d of wx.days) {
      if (d[4] > t) return ["Sunrise", d[4]];
      if (d[5] > t) return ["Sunset", d[5]];
    }
    return null;
  }

  function cell(label, value, x, y, w = 130) {
    textAt(label, x, y + 3, 11, BODY, MUTED, 60, 0, false);
    textAt(value, x + w, y, 15, BODY, WHITE, w - 60, 2, false);
  }

  function panelToday() {
    const today = wx.days[0];
    const speed = wx.imperial ? "mph" : "km/h";
    const half = PANEL_W / 2;
    const w = half - 18;
    if (today) cell("High / low", degrees(today[1]) + "° / " + degrees(today[2]) + "°", 12, 8, w);
    cell("Wind", `${Math.trunc(wx.wind + 0.5)} ${speed} ${compass(wx.dir)}`, half + 6, 8, w);
    cell("Humidity", Math.round(wx.rh) + "%", 12, 31, w);
    const event = nextSunEvent();
    if (event) cell(event[0], hhmm(event[1]), half + 6, 31, w);
  }

  function panelTomorrow() {
    if (wx.days.length < 2) return panelMessage("No forecast for tomorrow", "");
    const [code, high, low, pop, rise] = wx.days[1];
    drawIcon(code, true, 30, 27, 1.8);
    const dayName = rise ? LONG_DAYS[local(rise).weekday] : "Tomorrow";
    textAt("Tomorrow  ·  " + dayName, 62, 8, 11, BODY, MUTED, 150, 0, false);
    textAt(CONDITIONS[code] || "Weather", 62, 25, 17, BODY, WHITE, 140, 0, false);
    const right = PANEL_W - 14;
    textAt(degrees(high) + "° / " + degrees(low) + "°", right, 8, 18, BODY, WHITE, 90, 2, false);
    textAt(pop >= 20 ? `Rain ${pop}%` : "Dry", right, 33, 12, BODY, pop >= 20 ? SKY_BLUE : MUTED, 90, 2, false);
  }

  function panelMessage(text, sub) {
    const cx = PANEL_W / 2;
    if (sub) {
      textAt(text, cx, 10, 15, BODY, WHITE, PANEL_W - 24, 1, false);
      textAt(sub, cx, 32, 12, BODY, MUTED, PANEL_W - 24, 1, false);
    } else {
      textAt(text, cx, 19, 15, BODY, WHITE, PANEL_W - 24, 1, false);
    }
  }

  function panelStatus() {
    if (!wx) return panelMessage(status, "The sky fills in as soon as the weather arrives");
    panelMessage(fault || "Offline", "Showing the last reading - trying again soon");
  }

  const PANELS = { hours: panelHours, today: panelToday, tomorrow: panelTomorrow, status: panelStatus };
  const panelImgs = {};
  let panelId = null;
  let panelPrev = null;
  let panelAt = 0;

  function panelKey(name) {
    return [wx ? wx.at : 0, fault, name === "status" ? status : "", Math.trunc(sky.t / 600), S, W].join("|");
  }

  function ensurePanel(name) {
    const key = panelKey(name);
    const held = panelImgs[name];
    if (held && held[0] === key) return held[1];
    const [c, pc] = layer(PANEL_W, PANEL_H);
    pc.fillStyle = "rgba(8, 13, 28, 0.65)";
    pc.beginPath();
    pc.roundRect(0, 0, PANEL_W, PANEL_H, 12);
    pc.fill();
    g = pc;
    PANELS[name]();
    g = ctx;
    panelImgs[name] = [key, c];
    return c;
  }

  const panelOrder = () => (!wx ? ["status"] : fault ? ["hours", "today", "tomorrow", "status"] : ["hours", "today", "tomorrow"]);

  function nextPanel(now) {
    const order = panelOrder();
    const index = order.includes(panelId) ? order.indexOf(panelId) + 1 : 0;
    panelPrev = panelId;
    panelId = order[index % order.length];
    ensurePanel(panelId);
    panelAt = now;
  }

  function drawPanel(now) {
    const order = panelOrder();
    if (!order.includes(panelId)) {
      panelId = order[0];
      panelPrev = null;
    }
    const current = ensurePanel(panelId);
    const k = Math.min(1, (now - panelAt) / SLIDE_MS);
    const previous = panelPrev && panelPrev !== panelId && panelImgs[panelPrev] ? panelImgs[panelPrev][1] : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(PANEL_X, PANEL_Y, PANEL_W, PANEL_H);
    ctx.clip();
    if (k < 1 && previous) {
      const e = easeOutCubic(k);
      ctx.drawImage(previous, PANEL_X - e * PANEL_W, PANEL_Y, PANEL_W, PANEL_H);
      ctx.drawImage(current, PANEL_X + (1 - e) * PANEL_W, PANEL_Y, PANEL_W, PANEL_H);
    } else {
      ctx.drawImage(current, PANEL_X, PANEL_Y, PANEL_W, PANEL_H);
    }
    ctx.restore();

    const n = order.length;
    if (n > 1) {
      const x = W / 2 - (n - 1) * 4;
      order.forEach((name, i) => {
        ctx.fillStyle = name === panelId ? css(WHITE) : css(WHITE, 90 / 255);
        circle(ctx, x + i * 8, PANEL_Y - 5, 1.6);
      });
    }
    // network state at the far right of that row
    if (pending) {
      const pulse = 0.5 + Math.sin(now / 160) * 0.5;
      ctx.fillStyle = css(VIOLET, (90 + pulse * 165) / 255);
    } else if (fault) ctx.fillStyle = css(ERROR);
    else if (wx && !wx.stale) ctx.fillStyle = css(GOOD);
    else ctx.fillStyle = css(WARN);
    circle(ctx, PANEL_X + PANEL_W - 5, PANEL_Y - 5, 2.4);
  }

  // ------------------------------------------------------------- case lights

  // The badge has four lights on its case. Here they become a glow around the
  // window: a flash with each lightning strike, a slow breath when rain is near.
  let glowShown = -1;
  function updateLights(t) {
    let level = 0;
    if (lightsOn) {
      if (flashing(t)) level = 0.9;
      else if (sky.rainSoon) level = 0.03 + 0.17 * (0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / 4));
    }
    const rounded = Math.round(level * 40) / 40;
    if (rounded === glowShown) return;
    glowShown = rounded;
    wrap.style.boxShadow = rounded > 0
      ? `0 0 ${6 + rounded * 26}px ${rounded * 10}px rgba(255, 244, 214, ${Math.min(0.85, rounded)})`
      : "";
  }

  // ------------------------------------------------------------- loop

  let lastTicks = performance.now();
  let lastDraw = 0;
  let skyAtTicks = -1e9;
  let motion = 0;

  function refreshLayers() {
    if (!landImg || sky.landKey !== landDrawn) renderLand();
    if (cloudsDrawn !== sky.cloudKey) renderClouds();
    const content = headerContent();
    if (JSON.stringify(content) !== headerDrawn) renderHeader(content);
    if (panelId) ensurePanel(panelId);
  }

  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now();
    if (now - lastDraw < (animate ? FRAME_MS - 2 : SLOW_FRAME_MS)) return;
    const elapsed = clamp(now - lastTicks, 0, animate ? 100 : SLOW_FRAME_MS);
    lastTicks = now;
    lastDraw = now;
    const dt = elapsed / 1000;
    motion += dt;

    if (now - panelAt >= PANEL_MS) nextPanel(now);
    if (now - skyAtTicks >= 1000) {
      skyAtTicks = now;
      updateSky();
      refreshLayers();
    }
    const t = motion;
    updateLights(t);
    ctx.setTransform(S, 0, 0, S, 0, 0);
    drawSky();
    drawStars(t);
    drawShootingStar(t, dt);
    drawMoon();
    drawSun();
    drawClouds(t);
    drawLand();
    drawSmoke(t);
    drawMist(t);
    drawPrecipitation(dt, t);
    drawLightning(t, dt);
    if (sky.veil) {
      ctx.fillStyle = sky.veil;
      ctx.fillRect(0, 0, W, PANEL_Y);
    }
    ctx.drawImage(headerImg, 0, 0, W, 96);
    drawPanel(now);
  }

  // The scene keeps the badge's 4:3 shape and is as big as the section allows:
  // full width when the section is tall enough, else as tall as it is. The
  // footer line shows only when there is room for it under the scene.
  const FOOTER_H = 22;
  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const box = wrap.parentElement;
    const availW = Math.max(80, box.clientWidth);
    // in the webview the scene fills the body; on the preview page height is free
    const availH = box === document.body || box.dataset.fixed ? Math.max(40, box.clientHeight) : Infinity;
    const width = availW;
    let height = (width * 3) / 4;
    let showFooter = height + FOOTER_H <= availH;
    if (height > availH) {
      // a wide, short section, like VS Code Pets: fill it and let the scene grow sideways
      height = availH;
      showFooter = false;
    }
    if (footer) footer.classList.toggle("hidden", !showFooter);
    wrap.style.width = width + "px";
    canvas.style.height = height + "px";
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    S = canvas.height / H;
    W = Math.max(320, canvas.width / S);
    layout();
    // every cached layer was drawn for the old size
    landDrawn = cloudsDrawn = headerDrawn = null;
    for (const name of Object.keys(panelImgs)) delete panelImgs[name];
    skyAtTicks = -1e9;
    lastDraw = 0;
  }

  function updateFooter() {
    if (!footer) return;
    if (!wx) {
      footer.textContent = status;
      return;
    }
    const when = wx.fetched ? `updated ${new Date(wx.fetched * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "";
    const where = place && place.city ? place.city + (place.src ? ` (via ${place.src})` : "") : "";
    footer.textContent = [where, when, "weather by Open-Meteo"].filter(Boolean).join("  ·  ");
    // with no room for the footer (a short section), the same line is the tooltip
    wrap.title = footer.textContent + "\nClick for the next forecast";
  }

  // ------------------------------------------------------------- messages

  function setState(message) {
    wx = message.wx || null;
    place = message.place || null;
    fault = message.fault || null;
    pending = !!message.pending;
    status = message.status || status;
    lightsOn = message.lights !== false;
    animate = message.animate !== false && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (message.fakeNow) fakeNow = [message.fakeNow, performance.now()];
    skyKey = null;
    skyAtTicks = -1e9;
    lastDraw = 0;
    updateFooter();
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message && message.type === "state") setState(message);
  });
  canvas.addEventListener("click", () => nextPanel(performance.now()));
  new ResizeObserver(resize).observe(wrap.parentElement);

  // preview pages and tests drive the renderer through this
  window.SkyWindow = {
    setState,
    show(name) {
      panelId = name;
      panelPrev = null;
      panelAt = performance.now();
    },
    // for screenshots: a lightning strike or a shooting star right now
    strike() {
      lightning[0] = null;
      lightning[1] = 0;
    },
    shoot() {
      shooting[0] = null;
      shooting[1] = 0;
    },
  };

  resize();
  updateSky();
  const fontsReady = document.fonts && document.fonts.load
    ? Promise.all([document.fonts.load(`500 16px ${BODY}`), document.fonts.load(`500 16px ${DISPLAY}`)]).catch(() => {})
    : Promise.resolve();
  fontsReady.then(() => {
    headerDrawn = null;
    for (const name of Object.keys(panelImgs)) delete panelImgs[name];
    nextPanel(performance.now());
    panelPrev = null;
    requestAnimationFrame(frame);
    const vscode = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null;
    if (vscode) vscode.postMessage({ type: "ready" });
  });
})();
