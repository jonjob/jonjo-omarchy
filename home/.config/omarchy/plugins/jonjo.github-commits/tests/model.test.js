const assert = require("assert")
const Model = require("../Model.js")

function day(date, count, weekday) {
  return { contributionCount: count, date: date, weekday: weekday }
}

const sample = {
  data: {
    viewer: {
      login: "jonjob",
      contributionsCollection: {
        contributionCalendar: {
          totalContributions: 6,
          weeks: [
            {
              contributionDays: [
                day("2026-12-20", 0, 0),
                day("2026-12-21", 1, 1),
                day("2026-12-22", 0, 2),
                day("2026-12-23", 2, 3),
                day("2026-12-24", 0, 4),
                day("2026-12-25", 0, 5),
                day("2026-12-26", 3, 6)
              ]
            },
            {
              contributionDays: [
                day("2026-12-27", 0, 0),
                day("2026-12-28", 0, 1),
                day("2026-12-29", 0, 2),
                day("2026-12-30", 0, 3)
              ]
            }
          ]
        }
      }
    }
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

run("parses a bounded GitHub contribution payload", () => {
  const parsed = Model.parseContributions(JSON.stringify(sample))
  assert.equal(parsed.login, "jonjob")
  assert.equal(parsed.total, 6)
  assert.equal(parsed.days.length, 11)
  assert.equal(parsed.days[0].date, "2026-12-20")
  assert.equal(parsed.days[10].count, 0)
})

run("rejects oversized, malformed, and markup payloads", () => {
  assert.equal(Model.parseContributions(""), null)
  assert.equal(Model.parseContributions("{"), null)
  assert.equal(Model.parseContributions("x".repeat(Model.MAX_RESPONSE_CHARS + 1)), null)

  const markupLogin = JSON.parse(JSON.stringify(sample))
  markupLogin.data.viewer.login = "<img src=\"https://example.invalid/tracker\">"
  assert.equal(Model.parseContributions(JSON.stringify(markupLogin)), null)

  const markupDate = JSON.parse(JSON.stringify(sample))
  markupDate.data.viewer.contributionsCollection.contributionCalendar.weeks[0].contributionDays[1].date =
    "<img src=\"https://example.invalid/tracker\">"
  assert.equal(Model.parseContributions(JSON.stringify(markupDate)), null)
})

run("neutralizes markup-shaped input for shared sinks", () => {
  const hostile = "<img src=\"https://example.invalid/tracker\">"
  assert.equal(
    Model.neutralizeMarkup(hostile),
    "&lt;img src=\"https://example.invalid/tracker\"&gt;"
  )
  assert.equal(Model.neutralizeMarkup("jonjob"), "jonjob")
})

run("slices week, month, half-year, and year ranges", () => {
  const parsed = Model.parseContributions(JSON.stringify(sample))
  const week = Model.sliceDays(parsed.days, "week", "2026-12-30")
  const month = Model.sliceDays(parsed.days, "month", "2026-12-30")
  const half = Model.sliceDays(parsed.days, "half", "2026-12-30")
  const year = Model.sliceDays(parsed.days, "year", "2026-12-30")
  assert.equal(week.length, 7)
  assert.equal(week[0].date, "2026-12-24")
  assert.equal(week[6].date, "2026-12-30")
  assert.equal(month.length, 30)
  assert.equal(half.length, 183)
  assert.equal(year.length, 366)
  assert.equal(week.reduce((sum, day) => sum + day.count, 0), 3)
})

run("builds bars for week, month, and year, and a heatmap for 6 months", () => {
  const parsed = Model.parseContributions(JSON.stringify(sample))
  const week = Model.chartFor(parsed, "week", "2026-12-30")
  const half = Model.chartFor(parsed, "half", "2026-12-30")
  const year = Model.chartFor(parsed, "year", "2026-12-30")
  assert.equal(week.kind, "bars")
  assert.equal(week.bars.length, 7)
  assert.equal(week.total, 3)
  assert.equal(half.kind, "heatmap")
  assert.ok(half.weeks.length >= 26)
  assert.equal(half.weeks[0].length, 7)
  assert.equal(year.kind, "bars")
  assert.ok(year.bars.length >= 52)
  assert.equal(year.total, 6)
  assert.equal(Model.intensity(0, 10), 0)
  assert.equal(Model.intensity(10, 10), 4)
})

run("reads refresh, corner, and range settings from shell.json", () => {
  const settings = Model.pluginSettings({
    plugins: [{
      id: "jonjo.github-commits",
      refreshEnabled: false,
      refreshMinutes: 2,
      corner: "top-left",
      range: "year"
    }]
  }, "jonjo.github-commits")
  assert.equal(settings.refreshEnabled, false)
  assert.equal(settings.refreshMinutes, 5)
  assert.equal(settings.corner, "top-left")
  assert.equal(settings.range, "year")
})

run("clamps a dragged card onto the screen", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  const placed = Model.clampPosition(-20, 900, 1200, 750, 400, 220, inset)
  assert.equal(placed.x, 12)
  assert.equal(placed.y, 750 - 220 - 12)
})

run("defaults to the configured corner", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  const placed = Model.defaultPosition("bottom-left", 1200, 750, 400, 220, inset)
  assert.equal(placed.x, 12)
  assert.equal(placed.y, 750 - 220 - 12)
})

run("reads saved screen positions and range, ignoring markup names", () => {
  const parsed = Model.parseStateFile(JSON.stringify({
    range: "half",
    screens: {
      "eDP-1": { x: 40.4, y: 80.6 },
      "<img src=x>": { x: 1, y: 1 },
      "HDMI-A-1": { x: "nope", y: 10 }
    }
  }))
  assert.equal(parsed.range, "half")
  assert.deepEqual(parsed.screens, { "eDP-1": { x: 40, y: 81, scale: 1 } })
})

run("clamps a resize so the card keeps its ratio and stays on screen", () => {
  const inset = { left: 12, top: 40, right: 12, bottom: 12 }
  assert.equal(Model.clampScale(1.25, 1200, 750, 440, 260, inset), 1.25)
  assert.equal(Model.clampScale(0.2, 1200, 750, 440, 260, inset), 0.7)
  assert.equal(Model.clampScale(9, 1200, 750, 440, 260, inset), 2)
  const fitted = Model.clampScale(2, 500, 360, 440, 260, inset)
  assert.ok(fitted < 2)
  assert.ok(440 * fitted <= 500 - 12 - 12)
  assert.ok(260 * fitted <= 360 - 40 - 12)
})

run("keeps the GraphQL query fixed and free of interpolation", () => {
  const query = Model.contributionsQuery()
  assert.ok(query.indexOf("contributionCalendar") !== -1)
  assert.ok(query.indexOf("viewer") !== -1)
  assert.equal(query.indexOf("%"), -1)
  assert.equal(Model.validRange("week"), "week")
  assert.equal(Model.validRange("decade"), "")
})

console.log("all tests passed")
