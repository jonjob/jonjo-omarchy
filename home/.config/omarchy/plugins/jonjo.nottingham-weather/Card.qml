import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import Quickshell.Hyprland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Item {
  id: root

  property var shell: null
  property var manifest: null

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  readonly property string pluginId: "jonjo.nottingham-weather"
  readonly property string home: Quickshell.env("HOME") || ""
  readonly property string userAgent: "jonjo.nottingham-weather (+https://open-meteo.com/)"

  property var forecast: null
  property bool fetching: false
  property bool lastFetchFailed: false
  property var pluginConfig: ({ refreshEnabled: true, refreshMinutes: 15, corner: "bottom-right" })
  property var positions: ({})
  readonly property string stateDir: home + "/.local/state/omarchy"
  readonly property string positionPath: stateDir + "/nottingham-weather.json"

  readonly property bool hasForecast: !!forecast && !!forecast.current
  readonly property var current: hasForecast ? forecast.current : null
  readonly property var forecastDays: hasForecast ? Model.nextFiveDays(forecast.days, todayString) : []
  readonly property string todayString: Qt.formatDate(new Date(), "yyyy-MM-dd")
  readonly property string currentIcon: current ? Model.iconForOpenMeteoCode(current.weatherCode, current.isDay === false) : ""
  readonly property string currentTemp: current ? formatTemp(current.temperature) : "—"
  readonly property string feelsLike: current ? strings.t("card.feels").arg(formatTemp(current.feelsLike)) : ""
  readonly property string statusText: {
    if (hasForecast && lastFetchFailed) return strings.t("status.stale")
    if (hasForecast) return ""
    if (fetching) return strings.t("status.loading")
    return strings.t("status.offline")
  }

  readonly property var barRef: shell && shell.bar ? shell.bar : null
  readonly property string barPosition: {
    if (barRef && barRef.position) return String(barRef.position)
    if (shell && shell.barConfig && shell.barConfig.position) return String(shell.barConfig.position)
    return "top"
  }
  readonly property int barThickness: {
    if (barRef && typeof barRef.barSize === "number") return barRef.barSize
    return (barPosition === "left" || barPosition === "right") ? Style.bar.sizeVertical : Style.bar.sizeHorizontal
  }

  function formatTemp(value) {
    return Commons.I18n.formatNumber(value) + "°C"
  }

  function dayLabel(dateString) {
    var locale = Qt.locale(Commons.I18n.formatLocale)
    return Model.dayName(dateString, function(date) {
      return locale.standaloneDayName(date.getDay(), Locale.ShortFormat)
    })
  }

  function applySettings(raw) {
    try {
      pluginConfig = Model.pluginSettings(JSON.parse(String(raw || "{}")), pluginId)
    } catch (e) {
      pluginConfig = Model.pluginSettings({}, pluginId)
    }
  }

  function refresh() {
    if (forecastProc.running) return
    fetching = true
    forecastProc.running = true
  }

  function insetForBar() {
    var gap = Style.gapsOut + Style.space(8)
    return {
      top: gap + (barPosition === "top" ? barThickness : 0),
      bottom: gap + (barPosition === "bottom" ? barThickness : 0),
      left: gap + (barPosition === "left" ? barThickness : 0),
      right: gap + (barPosition === "right" ? barThickness : 0)
    }
  }

  function positionFor(screenName, screenW, screenH, cardW, cardH) {
    var inset = insetForBar()
    var saved = positions && positions[screenName] ? positions[screenName] : null
    if (saved) return Model.clampPosition(saved.x, saved.y, screenW, screenH, cardW, cardH, inset)
    return Model.defaultPosition(pluginConfig.corner, screenW, screenH, cardW, cardH, inset)
  }

  function savedScale(screenName) {
    var saved = positions && positions[screenName] ? positions[screenName] : null
    return saved && typeof saved.scale === "number" ? saved.scale : 1
  }

  function saveScreen(screenName, x, y, scale) {
    var name = String(screenName || "")
    if (!/^[A-Za-z0-9._:-]{1,64}$/.test(name)) return
    var next = ({})
    for (var key in positions) next[key] = positions[key]
    var kept = next[name] && typeof next[name].scale === "number" ? next[name].scale : 1
    var nextScale = typeof scale === "number" ? scale : kept
    next[name] = { x: Math.round(x), y: Math.round(y), scale: Math.round(nextScale * 100) / 100 }
    positions = next
    positionFile.setText(JSON.stringify({ screens: next }, null, 2) + "\n")
  }

  function savePosition(screenName, x, y) {
    saveScreen(screenName, x, y, savedScale(screenName))
  }

  Process {
    id: ensureStateDir
    command: ["mkdir", "-p", root.stateDir]
    running: true
  }

  FileView {
    id: positionFile
    path: root.positionPath
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.positions = Model.parsePositionFile(text())
    onLoadFailed: root.positions = ({})
  }

  FileView {
    id: shellFile
    path: root.home + "/.config/omarchy/shell.json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.applySettings(text())
    onLoadFailed: root.applySettings("{}")
  }

  Process {
    id: forecastProc
    command: ["curl", "-fsS", "--max-time", "8", "--max-filesize", "65536", "-A", root.userAgent, Model.forecastUrl()]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.fetching = false
        var parsed = Model.parseForecast(text)
        if (!parsed) {
          root.lastFetchFailed = true
          return
        }
        root.forecast = parsed
        root.lastFetchFailed = false
      }
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) {
        root.fetching = false
        root.lastFetchFailed = true
      }
    }
  }

  Timer {
    id: refreshTimer
    interval: Math.max(5, root.pluginConfig.refreshMinutes) * 60 * 1000
    running: root.pluginConfig.refreshEnabled !== false
    repeat: true
    triggeredOnStart: true
    onTriggered: root.refresh()
  }

  ShellIpc {
    target: root.pluginId
    function refresh(): void { root.refresh() }
    function state(): string {
      return root.hasForecast ? "ready" : (root.fetching ? "loading" : "empty")
    }
    function position(): string { return JSON.stringify(root.positions) }
    function place(screenName: string, x: int, y: int): void {
      root.savePosition(screenName, x, y)
    }
    function scale(): string { return JSON.stringify(root.positions) }
    function setScale(screenName: string, value: real): void {
      var saved = root.positions && root.positions[screenName] ? root.positions[screenName] : { x: 0, y: 0 }
      root.saveScreen(screenName, saved.x, saved.y, value)
    }
  }

  Variants {
    model: Quickshell.screens

    PanelWindow {
      id: window
      required property var modelData
      screen: modelData
      visible: window.onWorkspaceOne && !window.fullscreenCovered
      color: "transparent"
      exclusionMode: ExclusionMode.Ignore
      WlrLayershell.namespace: "jonjo-nottingham-weather"
      WlrLayershell.layer: WlrLayer.Bottom
      WlrLayershell.keyboardFocus: WlrKeyboardFocus.None

      readonly property var monitor: Hyprland.monitorFor(screen)
      readonly property int workspaceId: monitor && monitor.activeWorkspace ? monitor.activeWorkspace.id : -1
      // Omarchy numbers each monitor's workspaces 1-10; slot 1 is that monitor's first workspace.
      readonly property int workspaceSlot: workspaceId > 0 ? ((workspaceId - 1) % 10) + 1 : -1
      readonly property bool onWorkspaceOne: workspaceSlot === 1
      readonly property bool fullscreenCovered: {
        if (workspaceId < 0) return false
        var toplevels = Hyprland.toplevels.values
        for (var i = 0; i < toplevels.length; i++) {
          var toplevel = toplevels[i]
          if (!toplevel.workspace || toplevel.workspace.id !== workspaceId) continue
          var ipc = toplevel.lastIpcObject || {}
          if ((Number(ipc.fullscreen) & 2) !== 0) return true
        }
        return false
      }

      property bool dragging: false
      property bool resizing: false
      property real dragX: 0
      property real dragY: 0
      property real cardScale: 1

      readonly property real baseWidth: Style.space(328)
      readonly property real baseHeight: Math.max(1, card.height / Math.max(0.4, cardScale))

      function u(n) { return Math.max(1, Math.round(Style.space(n) * cardScale)) }
      function px(n) { return Math.max(8, Math.round(n * cardScale)) }

      function fitScale(value) {
        return Model.clampScale(value, width, height, baseWidth, baseHeight, root.insetForBar())
      }

      function applySavedScale() {
        if (resizing) return
        cardScale = fitScale(root.savedScale(String(modelData.name)))
      }

      onWidthChanged: applySavedScale()
      onHeightChanged: applySavedScale()
      Connections {
        target: root
        function onPositionsChanged() { window.applySavedScale() }
      }

      readonly property var placed: root.positionFor(String(modelData.name), width, height, card.width, card.height)
      readonly property real cardX: dragging ? dragX : placed.x
      readonly property real cardY: dragging ? dragY : placed.y

      anchors { top: true; bottom: true; left: true; right: true }
      mask: Region { item: card }

      Binding {
        target: window.contentItem
        property: "LayoutMirroring.enabled"
        value: Commons.I18n.rightToLeft
      }
      Binding {
        target: window.contentItem
        property: "LayoutMirroring.childrenInherit"
        value: true
      }

      BorderSurface {
        id: card
        x: window.cardX
        y: window.cardY
        width: Math.round(window.baseWidth * window.cardScale)
        height: column.implicitHeight + card.contentTopInset + card.contentBottomInset
        color: Util.alpha(Commons.Color.popups.background, 0.2)
        borderSpec: Border.none()
        padding: Math.max(4, Math.round(Style.spacing.popupPadding * window.cardScale))
        radius: Math.max(0, Math.round(Style.cornerRadius * window.cardScale))

        Column {
          id: column
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.leftMargin: card.contentLeftInset
          anchors.rightMargin: card.contentRightInset
          anchors.topMargin: card.contentTopInset
          spacing: window.u(12)

          Text {
            textFormat: Text.PlainText
            text: strings.t("card.place")
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: window.px(Style.font.subtitle)
            font.bold: true
            opacity: 0.78
          }

          Row {
            width: parent.width
            spacing: window.u(14)

            Text {
              textFormat: Text.PlainText
              text: root.currentIcon
              color: Commons.Color.popups.text
              font.family: Style.font.family
              font.pixelSize: window.px(Style.font.displayLarge)
              anchors.verticalCenter: parent.verticalCenter
            }

            Column {
              anchors.verticalCenter: parent.verticalCenter
              spacing: window.u(2)

              Row {
                spacing: window.u(2)
                LayoutMirroring.enabled: false

                Text {
                  textFormat: Text.PlainText
                  text: root.currentTemp
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.display)
                  font.bold: true
                }
              }

              Text {
                textFormat: Text.PlainText
                visible: root.feelsLike !== ""
                text: root.feelsLike
                color: Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: window.px(Style.font.body)
                opacity: 0.78
              }
            }
          }

          Text {
            visible: root.statusText !== ""
            textFormat: Text.PlainText
            text: root.statusText
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: window.px(Style.font.bodySmall)
            opacity: 0.7
          }

          Rectangle {
            visible: root.forecastDays.length > 0
            width: parent.width
            height: Math.max(1, Math.round(Style.spacing.hairline * window.cardScale))
            color: Commons.Color.popups.text
            opacity: 0.12
          }

          Text {
            visible: root.forecastDays.length > 0
            textFormat: Text.PlainText
            text: strings.t("card.forecast")
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: window.px(Style.font.caption)
            font.letterSpacing: 0.6 * window.cardScale
            opacity: 0.7
          }

          Row {
            visible: root.forecastDays.length > 0
            width: parent.width
            spacing: window.u(4)

            Repeater {
              model: root.forecastDays

              Column {
                required property var modelData
                width: (parent.width - window.u(4) * 4) / 5
                spacing: window.u(4)

                Text {
                  anchors.horizontalCenter: parent.horizontalCenter
                  width: parent.width
                  horizontalAlignment: Text.AlignHCenter
                  wrapMode: Text.NoWrap
                  elide: Text.ElideRight
                  maximumLineCount: 1
                  textFormat: Text.PlainText
                  text: root.dayLabel(modelData.date)
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.caption)
                  opacity: 0.78
                }
                Text {
                  anchors.horizontalCenter: parent.horizontalCenter
                  textFormat: Text.PlainText
                  text: Model.iconForOpenMeteoCode(modelData.weatherCode, false)
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.display)
                }
                Text {
                  anchors.horizontalCenter: parent.horizontalCenter
                  textFormat: Text.PlainText
                  text: Commons.I18n.formatNumber(modelData.high) + "°"
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.body)
                }
                Text {
                  anchors.horizontalCenter: parent.horizontalCenter
                  textFormat: Text.PlainText
                  text: Commons.I18n.formatNumber(modelData.low) + "°"
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.bodySmall)
                  opacity: 0.7
                }
              }
            }
          }
        }

        MouseArea {
          id: dragArea
          anchors.fill: parent
          cursorShape: window.dragging ? Qt.ClosedHandCursor : Qt.OpenHandCursor
          property real pressWindowX: 0
          property real pressWindowY: 0
          property real startX: 0
          property real startY: 0
          property bool moved: false

          onPressed: function(mouse) {
            var point = mapToItem(window.contentItem, mouse.x, mouse.y)
            pressWindowX = point.x
            pressWindowY = point.y
            startX = card.x
            startY = card.y
            moved = false
          }
          onPositionChanged: function(mouse) {
            if (!pressed) return
            var point = mapToItem(window.contentItem, mouse.x, mouse.y)
            var dx = point.x - pressWindowX
            var dy = point.y - pressWindowY
            if (!moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
              moved = true
              window.dragging = true
            }
            if (!window.dragging) return
            var next = Model.clampPosition(startX + dx, startY + dy, window.width, window.height, card.width, card.height, root.insetForBar())
            window.dragX = next.x
            window.dragY = next.y
          }
          onReleased: {
            if (window.dragging) {
              root.savePosition(String(window.modelData.name), window.dragX, window.dragY)
              window.dragging = false
            } else if (!moved) {
              root.refresh()
            }
            moved = false
          }
          onCanceled: {
            window.dragging = false
            moved = false
          }
        }

        Item {
          id: resizeGrip
          anchors.right: parent.right
          anchors.bottom: parent.bottom
          width: Math.max(18, window.u(18))
          height: width
          z: 2

          Rectangle {
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            anchors.margins: window.u(5)
            width: window.u(8)
            height: Math.max(1, Math.round(Style.spacing.hairline * window.cardScale))
            rotation: -45
            color: Commons.Color.popups.text
            opacity: 0.45
          }

          MouseArea {
            anchors.fill: parent
            cursorShape: Qt.SizeFDiagCursor
            property real pressX: 0
            property real pressY: 0
            property real startScale: 1
            property real startWidth: 1

            onPressed: function(mouse) {
              var point = mapToItem(window.contentItem, mouse.x, mouse.y)
              pressX = point.x
              pressY = point.y
              startScale = window.cardScale
              startWidth = Math.max(1, card.width)
              window.resizing = true
            }
            onPositionChanged: function(mouse) {
              if (!pressed) return
              var point = mapToItem(window.contentItem, mouse.x, mouse.y)
              var delta = ((point.x - pressX) + (point.y - pressY)) / 2
              window.cardScale = window.fitScale(startScale * (startWidth + delta) / startWidth)
            }
            onReleased: {
              window.resizing = false
              root.saveScreen(String(window.modelData.name), card.x, card.y, window.cardScale)
            }
            onCanceled: window.resizing = false
          }
        }
      }
    }
  }
}
