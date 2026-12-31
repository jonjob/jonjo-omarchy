const assert = require("assert")
const Model = require("../Model.js")

const sample = {
  current: {
    temperature_2m: 3.9,
    apparent_temperature: -0.2,
    weather_code: 1,
    is_day: 0
  },
  daily: {
    time: ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"],
    weather_code: [51, 61, 3, 51, 51, 61],
    temperature_2m_max: [9.0, 5.4, 3.4, 4.3, 4.6, 5.8],
    temperature_2m_min: [3.8, 2.3, 0.7, 1.0, -0.3, -3.2]
  }
}

function run(name, fn) {
  try {
    fn()
    console.log("ok " + name)
  } catch (error) {
    console.error("fail " + name)
    throw error
  }
}

run("parses a bounded Open-Meteo payload", () => {
  const parsed = Model.parseForecast(JSON.stringify(sample))
  assert.equal(parsed.current.temperature, 4)
  assert.equal(parsed.current.feelsLike, 0)
  assert.equal(parsed.current.isDay, false)
  assert.equal(parsed.days.length, 6)
})

run("keeps the next five days after today", () => {
  const parsed = Model.parseForecast(JSON.stringify(sample))
  const days = Model.nextFiveDays(parsed.days, "2026-12-30")
  assert.deepEqual(days.map((day) => day.date), [
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
    "2027-01-04"
  ])
})

run("rejects oversized and malformed payloads", () => {
  assert.equal(Model.parseForecast(""), null)
  assert.equal(Model.parseForecast("{"), null)
  assert.equal(Model.parseForecast("x".repeat(Model.MAX_RESPONSE_CHARS + 1)), null)
  assert.equal(Model.parseForecast(JSON.stringify({ current: sample.current })), null)
})

run("rejects out-of-range temperatures and markup dates", () => {
  const hot = JSON.parse(JSON.stringify(sample))
  hot.current.temperature_2m = 120
  assert.equal(Model.parseForecast(JSON.stringify(hot)), null)

  const markup = JSON.parse(JSON.stringify(sample))
  markup.daily.time[1] = "<img src=\"https://example.invalid/tracker\">"
  assert.equal(Model.parseForecast(JSON.stringify(markup)), null)
})

run("neutralizes markup-shaped input for shared sinks", () => {
  const hostile = "<img src=\"https://example.invalid/tracker\">"
  assert.equal(
    Model.neutralizeMarkup(hostile),
    "&lt;img src=\"https://example.invalid/tracker\"&gt;"
  )
  assert.equal(Model.neutralizeMarkup("Nottingham"), "Nottingham")
})

run("reads refresh and corner settings from shell.json", () => {
  const settings = Model.pluginSettings({
    plugins: [{ id: "jonjo.nottingham-weather", refreshEnabled: false, refreshMinutes: 2, corner: "top-left" }]
  }, "jonjo.nottingham-weather")
  assert.equal(settings.refreshEnabled, false)
  assert.equal(settings.refreshMinutes, 5)
  assert.equal(settings.corner, "top-left")
})

run("maps weather codes to distinct condition glyphs", () => {
  const sunny = Model.iconForOpenMeteoCode(0, false)
  const cloudy = Model.iconForOpenMeteoCode(3, false)
  const rainy = Model.iconForOpenMeteoCode(61, false)
  assert.notEqual(sunny, cloudy)
  assert.notEqual(cloudy, rainy)
  assert.ok(sunny.length > 0)
})

run("clamps a dragged card onto the screen", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  const placed = Model.clampPosition(-20, 900, 1200, 750, 328, 211, inset)
  assert.equal(placed.x, 12)
  assert.equal(placed.y, 750 - 211 - 12)
})

run("defaults to the configured corner", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  const placed = Model.defaultPosition("bottom-right", 1200, 750, 328, 211, inset)
  assert.equal(placed.x, 1200 - 328 - 12)
  assert.equal(placed.y, 750 - 211 - 12)
})

run("reads saved screen positions and ignores markup names", () => {
  const parsed = Model.parsePositionFile(JSON.stringify({
    screens: {
      "eDP-1": { x: 40.4, y: 80.6 },
      "<img src=x>": { x: 1, y: 1 },
      "HDMI-A-1": { x: "nope", y: 10 }
    }
  }))
  assert.deepEqual(parsed, { "eDP-1": { x: 40, y: 81, scale: 1 } })
})

run("clamps a resize so the card keeps its ratio and stays on screen", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  assert.equal(Model.clampScale(1.25, 1200, 750, 328, 240, inset), 1.25)
  assert.equal(Model.clampScale(0.2, 1200, 750, 328, 240, inset), 0.7)
  assert.equal(Model.clampScale(9, 1200, 750, 328, 240, inset), 2)
  const fitted = Model.clampScale(2, 400, 300, 328, 240, inset)
  assert.ok(fitted < 2)
  assert.ok(328 * fitted <= 400 - 12 - 12)
  assert.ok(240 * fitted <= 300 - 40 - 12)
})

run("forecast URL stays on the fixed Nottingham HTTPS endpoint", () => {
  const url = Model.forecastUrl()
  assert.ok(url.indexOf("https://api.open-meteo.com/v1/forecast") === 0)
  assert.ok(url.indexOf("latitude=52.9548") !== -1)
  assert.ok(url.indexOf("longitude=-1.1581") !== -1)
})

console.log("all tests passed")
