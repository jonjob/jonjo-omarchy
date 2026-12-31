// Parse and bound Open-Meteo forecast JSON for the Nottingham desktop card.
// Displayed text is numbers, dates we format ourselves, and localised strings.
// Markup-shaped strings never become labels.

var MAX_RESPONSE_CHARS = 65536
var MAX_DAILY_DAYS = 8
var MIN_TEMP_C = -90
var MAX_TEMP_C = 60
var PLACE_LATITUDE = 52.9548
var PLACE_LONGITUDE = -1.1581

function neutralizeMarkup(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function boundedNumber(value, min, max) {
  var n = typeof value === "number" ? value : parseFloat(String(value))
  if (!isFinite(n) || n < min || n > max) return null
  return n
}

function roundedTemp(value) {
  var n = boundedNumber(value, MIN_TEMP_C, MAX_TEMP_C)
  return n === null ? null : Math.round(n)
}

function isoDate(value) {
  var text = String(value || "")
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : ""
}

function weatherCode(value) {
  var n = parseInt(String(value), 10)
  if (!isFinite(n) || n < 0 || n > 99) return null
  return n
}

function isDayFlag(value) {
  if (value === 0 || value === "0" || value === false) return false
  if (value === 1 || value === "1" || value === true) return true
  return null
}

function parseForecast(raw) {
  var text = String(raw || "")
  if (!text || text.length > MAX_RESPONSE_CHARS) return null

  var data
  try {
    data = JSON.parse(text)
  } catch (e) {
    return null
  }
  if (!data || typeof data !== "object") return null

  var current = data.current
  if (!current || typeof current !== "object") return null

  var temperature = roundedTemp(current.temperature_2m)
  var feelsLike = roundedTemp(current.apparent_temperature)
  var code = weatherCode(current.weather_code)
  var day = isDayFlag(current.is_day)
  if (temperature === null || feelsLike === null || code === null || day === null) return null

  var daily = data.daily
  if (!daily || typeof daily !== "object") return null
  var times = daily.time
  var codes = daily.weather_code
  var highs = daily.temperature_2m_max
  var lows = daily.temperature_2m_min
  if (!Array.isArray(times) || !Array.isArray(codes) || !Array.isArray(highs) || !Array.isArray(lows))
    return null

  var count = Math.min(times.length, codes.length, highs.length, lows.length, MAX_DAILY_DAYS)
  if (count < 1) return null

  var days = []
  for (var i = 0; i < count; i++) {
    var date = isoDate(times[i])
    var dayCode = weatherCode(codes[i])
    var high = roundedTemp(highs[i])
    var low = roundedTemp(lows[i])
    if (!date || dayCode === null || high === null || low === null) return null
    days.push({ date: date, weatherCode: dayCode, high: high, low: low })
  }

  return {
    current: {
      temperature: temperature,
      feelsLike: feelsLike,
      weatherCode: code,
      isDay: day
    },
    days: days
  }
}

function nextFiveDays(days, todayString) {
  var today = isoDate(todayString)
  var source = Array.isArray(days) ? days : []
  var result = []
  for (var i = 0; i < source.length && result.length < 5; i++) {
    var day = source[i]
    if (!day || !isoDate(day.date)) continue
    if (today && day.date <= today) continue
    result.push(day)
  }
  return result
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
  var place = String(corner || "bottom-right")
  var x = place.indexOf("left") !== -1 ? left : width - cw - right
  var y = place.indexOf("top") !== -1 ? top : height - ch - bottom
  return clampPosition(x, y, width, height, cw, ch, pad)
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

function parsePositionFile(raw) {
  var text = String(raw || "")
  if (!text || text.length > 8192) return {}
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
    return out
  } catch (e) {
    return {}
  }
}

function pluginSettings(config, pluginId) {
  var defaults = {
    refreshEnabled: true,
    refreshMinutes: 15,
    corner: "bottom-right"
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
    corner: corner
  }
}

function dayName(dateString, formatter) {
  var date = isoDate(dateString)
  if (!date) return ""
  var d = new Date(date + "T12:00:00")
  if (isNaN(d.getTime())) return ""
  if (formatter) return formatter(d)
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()]
}

function iconForOpenMeteoCode(code, night) {
  var c = parseInt(String(code || "0"), 10)
  if (c === 0) return iconForCode(113, night)
  if (c === 1 || c === 2) return iconForCode(116, night)
  if (c === 3) return iconForCode(119, night)
  if (c === 45 || c === 48) return iconForCode(143, night)
  if (c === 51 || c === 53 || c === 55 || c === 56 || c === 57 || c === 61) return iconForCode(266, night)
  if (c === 63 || c === 65 || c === 66 || c === 67 || c === 80 || c === 81 || c === 82) return iconForCode(308, night)
  if (c === 71 || c === 73 || c === 75 || c === 77 || c === 85 || c === 86) return iconForCode(338, night)
  if (c === 95 || c === 96 || c === 99) return iconForCode(389, night)
  return iconForCode(119, night)
}

function iconForCode(code, night) {
  var c = parseInt(String(code || "0"), 10)
  switch (c) {
    case 113: return night ? "" : ""
    case 116: return night ? "" : ""
    case 119: case 122: return ""
    case 143: case 248: case 260: return night ? "\ue346" : "\ue313"
    case 176: case 263: case 353: return night ? "" : ""
    case 179: case 227: case 230: case 323: case 326: case 368: return night ? "" : ""
    case 182: case 185: case 281: case 284: case 311: case 314:
    case 317: case 320: case 350: case 362: case 365: case 374: case 377: return ""
    case 200: case 386: case 389: case 392: case 395: return ""
    case 266: case 293: case 296: case 299: case 302: case 305: case 308: case 356: case 359: return ""
    case 329: case 332: case 335: case 338: case 371: return ""
    default: return ""
  }
}

function forecastUrl() {
  return "https://api.open-meteo.com/v1/forecast"
    + "?latitude=" + PLACE_LATITUDE
    + "&longitude=" + PLACE_LONGITUDE
    + "&current=temperature_2m,apparent_temperature,weather_code,is_day"
    + "&daily=weather_code,temperature_2m_max,temperature_2m_min"
    + "&forecast_days=6"
    + "&timezone=Europe%2FLondon"
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_RESPONSE_CHARS: MAX_RESPONSE_CHARS,
    neutralizeMarkup: neutralizeMarkup,
    parseForecast: parseForecast,
    nextFiveDays: nextFiveDays,
    pluginSettings: pluginSettings,
    clampPosition: clampPosition,
    defaultPosition: defaultPosition,
    parsePositionFile: parsePositionFile,
    clampScale: clampScale,
    dayName: dayName,
    iconForOpenMeteoCode: iconForOpenMeteoCode,
    iconForCode: iconForCode,
    forecastUrl: forecastUrl,
    roundedTemp: roundedTemp
  }
}
