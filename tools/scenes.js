// Demo weather for the preview page: the same scenes the badge's screenshots
// use, for Amsterdam on 28 Nov 2026. Add ?scene=rain&panel=today&width=420 to
// the URL to open one directly.
(function () {
  "use strict";
  const BASE = 1795820400; // 28 Nov 2026 00:00 in Amsterdam (UTC+1)
  const RISE = BASE + 8 * 3600 + 19 * 60;
  const SET = BASE + 16 * 3600 + 32 * 60;

  function scene(hour, code, cloud, temp, wind = 9, direction = 250, pops = null, tomorrow = [61, 5, -1, 80]) {
    const now = BASE + Math.trunc(hour * 3600);
    const start = now - (now % 3600);
    const hours = [];
    for (let i = 0; i < 14; i++) {
      const t = start + i * 3600;
      const p = pops ? pops[i] : 0;
      hours.push([t, temp + 2.2 * Math.sin(((t - BASE - 9 * 3600) / 86400) * 6.283), p, i < 5 ? code : p > 40 ? tomorrow[0] : code]);
    }
    const days = [
      [code, temp + 3, temp - 3, pops ? Math.max(...pops) : 0, RISE, SET],
      [tomorrow[0], tomorrow[1], tomorrow[2], tomorrow[3], RISE + 86400 + 80, SET + 86400 - 50],
    ];
    return {
      type: "state",
      place: { city: "Amsterdam", cc: "NL", src: "demo" },
      wx: {
        at: now, t: temp, feels: temp - 3, rh: 78, day: RISE <= now && now < SET ? 1 : 0, code, cloud, wind, dir: direction,
        offset: 3600, imperial: false, lat: 52.37, lon: 4.9, hours, days, fetched: now - 240,
      },
      fakeNow: now,
      status: "Reading the sky over Amsterdam...",
    };
  }

  const RAIN = [90, 90, 80, 70, 60, 40, 30, 20, 10, 10, 10, 20, 30, 40];
  const SCENES = {
    clear_day: () => scene(12.0, 1, 15, 6, 11, 250, [0, 0, 0, 0, 0, 0, 10, 20, 40, 60, 70, 80, 80, 70]),
    sunset: () => scene(16.3, 2, 35, 4, 8, 240),
    night: () => scene(23.5, 0, 0, -1, 4, 60),
    rain: () => scene(14.0, 63, 100, 7, 26, 270, RAIN),
    snow: () => scene(10.0, 73, 100, -2, 12, 40, Array(14).fill(80), [3, 1, -4, 10]),
    storm: () => scene(17.2, 95, 100, 12, 30, 220, [90, 90, 90, 90, 90, 90, 50, 50, 50, 50, 50, 50, 50, 50]),
    fog: () => scene(8.6, 45, 100, 1, 3, 180),
    overcast: () => scene(13.0, 3, 100, 3, 14, 300),
    loading: () => ({ type: "state", status: "Reading the sky over Amsterdam...", fakeNow: BASE + 17.75 * 3600 }),
  };

  const params = new URLSearchParams(location.search);
  const side = document.getElementById("side");
  if (params.get("width")) side.style.setProperty("--side", params.get("width") + "px");
  if (params.get("only")) {
    // just the scene, edge to edge, for screenshots
    document.getElementById("footer").style.display = "none";
    document.getElementById("window").parentElement.style.padding = "0";
    document.getElementById("window").style.borderRadius = "0";
    document.getElementById("window").style.outline = "none";
    side.style.border = "none";
  }
  for (const [key, action] of [["strike", "strike"], ["shoot", "shoot"]]) {
    if (params.get(key)) setTimeout(() => window.SkyWindow[action](), Number(params.get(key)));
  }
  if (params.get("section")) {
    // a fixed-size Explorer section, e.g. section=480x200, to try wide layouts
    const [sw, sh] = params.get("section").split("x").map(Number);
    side.style.setProperty("--side", sw + "px");
    const box = document.getElementById("window").parentElement;
    Object.assign(box.style, { height: sh + "px", padding: "0", overflow: "hidden", display: "flex", flexDirection: "column", alignItems: "center" });
    box.dataset.fixed = "1";
  }
  if (params.get("bare")) {
    document.getElementById("tools").remove();
    document.getElementById("title").remove();
  }

  function show(name) {
    window.SkyWindow.setState(SCENES[name]());
    if (params.get("panel")) setTimeout(() => window.SkyWindow.show(params.get("panel")), 300);
  }

  const tools = document.getElementById("tools");
  for (const name of Object.keys(SCENES)) {
    const button = document.createElement("button");
    button.textContent = name.replace("_", " ");
    button.onclick = () => show(name);
    tools && tools.appendChild(button);
  }
  show(params.get("scene") || "clear_day");
})();
