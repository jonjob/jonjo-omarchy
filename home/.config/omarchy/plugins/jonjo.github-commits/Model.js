// Parse and bound GitHub contribution JSON for the desktop commits card.
// Displayed text is a validated login, numbers, and localised strings.
// Markup-shaped strings never become labels.

var MAX_RESPONSE_CHARS = 131072
var MAX_WEEKS = 60
var MAX_DAYS = 400
var MAX_DAY_COUNT = 5000
var MAX_TOTAL = 200000
var RANGES = ["week", "month", "half", "year"]

var CONTRIBUTIONS_QUERY = "query { viewer { login contributionsCollection { contributionCalendar { totalContributions weeks { contributionDays { contributionCount date weekday } } } } } }"

function neutralizeMarkup(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function finiteCoord(value) {
  var n = typeof value === "number" ? value : parseFloat(String(value))
  return isFinite(n) ? n : null
}

function clamp(value, min, max) {
  var n = finiteCoord(value)
  if (n === null) n = min
  if (max < min) return min
  if (n < min) return min
  if (n > max) return max
  return n
}

function clampPosition(x, y, screenW, screenH, cardW, cardH, inset) {
  var pad = inset || {}
  var left = Math.max(0, finiteCoord(pad.left) || 0)
  var top = Math.max(0, finiteCoord(pad.top) || 0)
  var right = Math.max(0, finiteCoord(pad.right) || 0)
  var bottom = Math.max(0, finiteCoord(pad.bottom) || 0)
  var width = Math.max(1, finiteCoord(screenW) || 1)
  var height = Math.max(1, finiteCoord(screenH) || 1)
  var cw = Math.max(1, finiteCoord(cardW) || 1)
  var ch = Math.max(1, finiteCoord(cardH) || 1)
  return {
    x: Math.round(clamp(x, left, width - cw - right)),
    y: Math.round(clamp(y, top, height - ch - bottom))
  }
}

function defaultPosition(corner, screenW, screenH, cardW, cardH, inset) {
  var pad = inset || {}
  var left = Math.max(0, finiteCoord(pad.left) || 0)
  var top = Math.max(0, finiteCoord(pad.top) || 0)
  var right = Math.max(0, finiteCoord(pad.right) || 0)
  var bottom = Math.max(0, finiteCoord(pad.bottom) || 0)
  var width = Math.max(1, finiteCoord(screenW) || 1)
  var height = Math.max(1, finiteCoord(screenH) || 1)
  var cw = Math.max(1, finiteCoord(cardW) || 1)
  var ch = Math.max(1, finiteCoord(cardH) || 1)
  var place = String(corner || "bottom-left")
  var x = place.indexOf("left") !== -1 ? left : width - cw - right
  var y = place.indexOf("top") !== -1 ? top : height - ch - bottom
  return clampPosition(x, y, width, height, cw, ch, pad)
}

function isoDate(value) {
  var text = String(value || "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return ""
  var d = new Date(text + "T12:00:00")
  if (isNaN(d.getTime())) return ""
  if (formatDate(d) !== text) return ""
  return text
}

function pad2(n) {
  return (n < 10 ? "0" : "") + n
}

function formatDate(date) {
  return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate())
}

function addDays(iso, delta) {
  var date = isoDate(iso)
  if (!date) return ""
  var d = new Date(date + "T12:00:00")
  d.setDate(d.getDate() + delta)
  return formatDate(d)
}

function weekdayOf(iso) {
  var date = isoDate(iso)
  if (!date) return -1
  return new Date(date + "T12:00:00").getDay()
}

function loginName(value) {
  var text = String(value || "")
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(text)) return ""
  return text
}

function dayCount(value) {
  var n = typeof value === "number" ? value : parseInt(String(value), 10)
  if (!isFinite(n) || n < 0 || n > MAX_DAY_COUNT || Math.floor(n) !== n) return null
  return n
}

function weekdayValue(value) {
  var n = typeof value === "number" ? value : parseInt(String(value), 10)
  if (!isFinite(n) || n < 0 || n > 6 || Math.floor(n) !== n) return null
  return n
}

function validRange(value) {
  var text = String(value || "")
  for (var i = 0; i < RANGES.length; i++) {
    if (RANGES[i] === text) return text
  }
  return ""
}

function rangeLength(range) {
  var id = validRange(range) || "month"
  if (id === "week") return 7
  if (id === "month") return 30
  if (id === "half") return 183
  return 366
}

function parseContributions(raw) {
  var text = String(raw || "")
  if (!text || text.length > MAX_RESPONSE_CHARS) return null

  var data
  try {
    data = JSON.parse(text)
  } catch (e) {
    return null
  }
  if (!data || typeof data !== "object") return null
  if (data.errors) return null

  var viewer = data.data && data.data.viewer ? data.data.viewer : null
  if (!viewer || typeof viewer !== "object") return null
  var login = loginName(viewer.login)
  if (!login) return null

  var calendar = viewer.contributionsCollection
    && viewer.contributionsCollection.contributionCalendar
    ? viewer.contributionsCollection.contributionCalendar
    : null
  if (!calendar || typeof calendar !== "object") return null

  var total = dayCount(calendar.totalContributions)
  if (calendar.totalContributions > MAX_DAY_COUNT) {
    var rawTotal = typeof calendar.totalContributions === "number"
      ? calendar.totalContributions
      : parseInt(String(calendar.totalContributions), 10)
    if (!isFinite(rawTotal) || rawTotal < 0 || rawTotal > MAX_TOTAL || Math.floor(rawTotal) !== rawTotal)
      return null
    total = rawTotal
  }
  if (total === null) return null

  var weeks = calendar.weeks
  if (!Array.isArray(weeks) || weeks.length < 1 || weeks.length > MAX_WEEKS) return null

  var days = []
  var seen = {}
  for (var w = 0; w < weeks.length; w++) {
    var week = weeks[w]
    var entries = week && Array.isArray(week.contributionDays) ? week.contributionDays : null
    if (!entries || entries.length < 1 || entries.length > 7) return null
    for (var d = 0; d < entries.length; d++) {
      if (days.length >= MAX_DAYS) return null
      var entry = entries[d]
      if (!entry || typeof entry !== "object") return null
      var date = isoDate(entry.date)
      var count = dayCount(entry.contributionCount)
      var weekday = weekdayValue(entry.weekday)
      if (!date || count === null || weekday === null) return null
      if (weekdayOf(date) !== weekday) return null
      if (seen[date]) return null
      seen[date] = true
      days.push({ date: date, count: count, weekday: weekday })
    }
  }
  if (days.length < 1) return null

  days.sort(function(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0 })
  return { login: login, total: total, days: days }
}

function sliceDays(days, range, todayString) {
  var today = isoDate(todayString)
  var length = rangeLength(range)
  var source = Array.isArray(days) ? days : []
  var map = {}
  for (var i = 0; i < source.length; i++) {
    var day = source[i]
    if (!day || !isoDate(day.date)) continue
    var count = dayCount(day.count)
    if (count === null) continue
    map[day.date] = count
  }
  if (!today) return []

  var start = addDays(today, 1 - length)
  var out = []
  for (var n = 0; n < length; n++) {
    var date = addDays(start, n)
    if (!date || date > today) continue
    out.push({
      date: date,
      count: map.hasOwnProperty(date) ? map[date] : 0,
      weekday: weekdayOf(date)
    })
  }
  return out
}

function sumCounts(days) {
  var total = 0
  var source = Array.isArray(days) ? days : []
  for (var i = 0; i < source.length; i++) {
    var count = source[i] ? dayCount(source[i].count) : null
    if (count !== null) total += count
  }
  return total
}

function maxCount(days) {
  var max = 0
  var source = Array.isArray(days) ? days : []
  for (var i = 0; i < source.length; i++) {
    var count = source[i] ? dayCount(source[i].count) : null
    if (count !== null && count > max) max = count
  }
  return max
}

function intensity(count, max) {
  var n = dayCount(count)
  var peak = dayCount(max)
  if (n === null || n <= 0) return 0
  if (peak === null || peak <= 1) return 4
  var ratio = n / peak
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

function heatmapWeeks(days) {
  var source = Array.isArray(days) ? days : []
  if (source.length < 1) return []
  var firstWeekday = weekdayValue(source[0].weekday)
  if (firstWeekday === null) firstWeekday = weekdayOf(source[0].date)
  if (firstWeekday === null || firstWeekday < 0) return []

  var cells = []
  for (var p = 0; p < firstWeekday; p++)
    cells.push({ date: "", count: 0, weekday: p, empty: true })
  for (var i = 0; i < source.length && cells.length < MAX_DAYS + 7; i++) {
    var day = source[i]
    if (!day || !isoDate(day.date)) continue
    cells.push({
      date: day.date,
      count: dayCount(day.count) || 0,
      weekday: weekdayValue(day.weekday) === null ? weekdayOf(day.date) : day.weekday,
      empty: false
    })
  }
  while (cells.length % 7 !== 0)
    cells.push({ date: "", count: 0, weekday: cells.length % 7, empty: true })

  var weeks = []
  for (var c = 0; c < cells.length; c += 7)
    weeks.push(cells.slice(c, c + 7))
  return weeks
}

function weeklyBars(days) {
  var weeks = heatmapWeeks(days)
  var bars = []
  for (var w = 0; w < weeks.length; w++) {
    var week = weeks[w]
    var count = 0
    var date = ""
    for (var d = 0; d < week.length; d++) {
      var cell = week[d]
      if (!cell || cell.empty) continue
      count += dayCount(cell.count) || 0
      if (!date) date = cell.date
    }
    bars.push({ date: date, count: count, weekday: 0 })
  }
  return bars
}

function chartFor(parsed, range, todayString) {
  var id = validRange(range) || "month"
  var days = parsed && Array.isArray(parsed.days) ? parsed.days : []
  var sliced = sliceDays(days, id, todayString)
  var kind = id === "half" ? "heatmap" : "bars"
  var bars = id === "year" ? weeklyBars(sliced) : sliced
  return {
    range: id,
    kind: kind,
    days: sliced,
    bars: kind === "bars" ? bars : [],
    weeks: kind === "heatmap" ? heatmapWeeks(sliced) : [],
    total: sumCounts(sliced),
    max: kind === "bars" ? maxCount(bars) : maxCount(sliced)
  }
}

var MIN_SCALE = 0.7
var MAX_SCALE = 2

function clampScale(value, screenW, screenH, baseW, baseH, inset) {
  var scale = finiteCoord(value)
  if (scale === null) scale = 1
  var pad = inset || {}
  var left = Math.max(0, finiteCoord(pad.left) || 0)
  var top = Math.max(0, finiteCoord(pad.top) || 0)
  var right = Math.max(0, finiteCoord(pad.right) || 0)
  var bottom = Math.max(0, finiteCoord(pad.bottom) || 0)
  var width = Math.max(1, finiteCoord(screenW) || 1)
  var height = Math.max(1, finiteCoord(screenH) || 1)
  var bw = Math.max(1, finiteCoord(baseW) || 1)
  var bh = Math.max(1, finiteCoord(baseH) || 1)
  var maxScale = Math.min(MAX_SCALE, (width - left - right) / bw, (height - top - bottom) / bh)
  var minScale = Math.min(MIN_SCALE, maxScale)
  if (maxScale < 0.4) maxScale = 0.4
  if (minScale < 0.4) minScale = Math.min(0.4, maxScale)
  return Math.round(clamp(scale, minScale, maxScale) * 100) / 100
}

function parseStateFile(raw) {
  var empty = { screens: {}, range: "month" }
  var text = String(raw || "")
  if (!text || text.length > 8192) return empty
  try {
    var data = JSON.parse(text)
    var screens = data && data.screens && typeof data.screens === "object" ? data.screens : {}
    var out = {}
    var keys = Object.keys(screens)
    for (var i = 0; i < keys.length && i < 16; i++) {
      var name = String(keys[i] || "")
      if (!/^[A-Za-z0-9._:-]{1,64}$/.test(name)) continue
      var entry = screens[keys[i]]
      if (!entry || typeof entry !== "object") continue
      var x = finiteCoord(entry.x)
      var y = finiteCoord(entry.y)
      if (x === null || y === null) continue
      if (Math.abs(x) > 20000 || Math.abs(y) > 20000) continue
      var scale = finiteCoord(entry.scale)
      if (scale === null) scale = 1
      if (scale < 0.4) scale = 0.4
      if (scale > MAX_SCALE) scale = MAX_SCALE
      out[name] = { x: Math.round(x), y: Math.round(y), scale: Math.round(scale * 100) / 100 }
    }
    return {
      screens: out,
      range: validRange(data && data.range) || "month"
    }
  } catch (e) {
    return empty
  }
}

function pluginSettings(config, pluginId) {
  var defaults = {
    refreshEnabled: true,
    refreshMinutes: 30,
    corner: "bottom-left",
    range: "month"
  }
  var plugins = config && Array.isArray(config.plugins) ? config.plugins : []
  var id = String(pluginId || "")
  var entry = null
  for (var i = 0; i < plugins.length; i++) {
    if (plugins[i] && String(plugins[i].id || "") === id) {
      entry = plugins[i]
      break
    }
  }
  if (!entry) return defaults

  var minutes = parseInt(String(entry.refreshMinutes == null ? defaults.refreshMinutes : entry.refreshMinutes), 10)
  if (!isFinite(minutes)) minutes = defaults.refreshMinutes
  if (minutes < 5) minutes = 5
  if (minutes > 180) minutes = 180

  var corner = String(entry.corner || defaults.corner)
  if (corner !== "bottom-right" && corner !== "bottom-left" && corner !== "top-right" && corner !== "top-left")
    corner = defaults.corner

  return {
    refreshEnabled: entry.refreshEnabled === false ? false : true,
    refreshMinutes: minutes,
    corner: corner,
    range: validRange(entry.range) || defaults.range
  }
}

function contributionsQuery() {
  return CONTRIBUTIONS_QUERY
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_RESPONSE_CHARS: MAX_RESPONSE_CHARS,
    neutralizeMarkup: neutralizeMarkup,
    parseContributions: parseContributions,
    sliceDays: sliceDays,
    chartFor: chartFor,
    heatmapWeeks: heatmapWeeks,
    weeklyBars: weeklyBars,
    intensity: intensity,
    pluginSettings: pluginSettings,
    clampPosition: clampPosition,
    defaultPosition: defaultPosition,
    parseStateFile: parseStateFile,
    clampScale: clampScale,
    validRange: validRange,
    rangeLength: rangeLength,
    contributionsQuery: contributionsQuery,
    loginName: loginName
  }
}
