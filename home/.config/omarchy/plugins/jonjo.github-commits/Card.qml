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

  readonly property string pluginId: "jonjo.github-commits"
  readonly property string home: Quickshell.env("HOME") || ""
  readonly property string graphqlQuery: Model.contributionsQuery()

  property var contributions: null
  property bool fetching: false
  property bool lastFetchFailed: false
  property var pluginConfig: ({ refreshEnabled: true, refreshMinutes: 30, corner: "bottom-left", range: "month" })
  property var positions: ({})
  property string rangeId: "month"
  property bool rangeFromFile: false
  readonly property string stateDir: home + "/.local/state/omarchy"
  readonly property string statePath: stateDir + "/github-commits.json"

  readonly property bool hasData: !!contributions && !!contributions.login
  readonly property string todayString: Qt.formatDate(new Date(), "yyyy-MM-dd")
  readonly property var chart: Model.chartFor(contributions, rangeId, todayString)
  readonly property int chartMax: chart && typeof chart.max === "number" ? chart.max : 0
  readonly property int chartTotal: chart && typeof chart.total === "number" ? chart.total : 0
  readonly property string loginText: hasData ? contributions.login : ""
  readonly property string totalText: hasData ? strings.tn("card.total", chartTotal).arg(Commons.I18n.formatNumber(chartTotal)) : ""
  readonly property string statusText: {
    if (hasData && lastFetchFailed) return strings.t("status.stale")
    if (hasData) return ""
    if (fetching) return strings.t("status.loading")
    return strings.t("status.offline")
  }
  readonly property var rangeChoices: [
    { id: "week", key: "range.week" },
    { id: "month", key: "range.month" },
    { id: "half", key: "range.half" },
    { id: "year", key: "range.year" }
  ]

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

  function dayLabel(dateString) {
    var locale = Qt.locale(Commons.I18n.formatLocale)
    var date = String(dateString || "")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ""
    var parsed = new Date(date + "T12:00:00")
    if (isNaN(parsed.getTime())) return ""
    if (rangeId === "week") return locale.standaloneDayName(parsed.getDay(), Locale.ShortFormat)
    if (rangeId === "year") return locale.standaloneMonthName(parsed.getMonth(), Locale.ShortFormat)
    return String(parsed.getDate())
  }

  function applySettings(raw) {
    try {
      pluginConfig = Model.pluginSettings(JSON.parse(String(raw || "{}")), pluginId)
    } catch (e) {
      pluginConfig = Model.pluginSettings({}, pluginId)
    }
    if (!rangeFromFile) rangeId = pluginConfig.range
  }

  function applyState(raw) {
    var parsed = Model.parseStateFile(raw)
    positions = parsed.screens
    rangeId = parsed.range
    rangeFromFile = true
  }

  function persistState() {
    stateFile.setText(JSON.stringify({ range: rangeId, screens: positions }, null, 2) + "\n")
  }

  function refresh() {
    if (contribProc.running) return
    fetching = true
    contribProc.running = true
  }

  function setRange(next) {
    var range = Model.validRange(next)
    if (!range || range === rangeId) return
    rangeId = range
    rangeFromFile = true
    persistState()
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
    persistState()
  }

  function savePosition(screenName, x, y) {
    saveScreen(screenName, x, y, savedScale(screenName))
  }

  function heatColor(count) {
    var level = Model.intensity(count, chartMax)
    if (level <= 0) return Util.alpha(Commons.Color.popups.text, 0.22)
    if (level === 1) return Util.alpha(Commons.Color.accent, 0.48)
    if (level === 2) return Util.alpha(Commons.Color.accent, 0.66)
    if (level === 3) return Util.alpha(Commons.Color.accent, 0.82)
    return Util.alpha(Commons.Color.accent, 0.96)
  }

  function showBarLabel(dateString) {
    if (rangeId === "week") return true
    var date = String(dateString || "")
    if (!date) return false
    if (rangeId === "year") {
      var yearDay = parseInt(date.slice(-2), 10)
      return yearDay >= 1 && yearDay <= 7
    }
    if (date === todayString) return true
    var day = parseInt(date.slice(-2), 10)
    return day === 1 || day % 5 === 0
  }

  Process {
    id: ensureStateDir
    command: ["mkdir", "-p", root.stateDir]
    running: true
  }

  FileView {
    id: stateFile
    path: root.statePath
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: root.applyState(text())
    onLoadFailed: {
      root.positions = ({})
      root.rangeFromFile = false
    }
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
    id: contribProc
    command: ["timeout", "12", "gh", "api", "graphql", "-f", "query=" + root.graphqlQuery]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.fetching = false
        var parsed = Model.parseContributions(text)
        if (!parsed) {
          root.lastFetchFailed = true
          return
        }
        root.contributions = parsed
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
      return root.hasData ? "ready" : (root.fetching ? "loading" : "empty")
    }
    function range(): string { return root.rangeId }
    function setRange(range: string): void { root.setRange(range) }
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
      WlrLayershell.namespace: "jonjo-github-commits"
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

      readonly property real baseWidth: Style.space(root.rangeId === "year" ? 560 : 440)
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

        Column {
          id: column
          anchors.left: parent.left
          anchors.right: parent.right
          anchors.top: parent.top
          anchors.leftMargin: card.contentLeftInset
          anchors.rightMargin: card.contentRightInset
          anchors.topMargin: card.contentTopInset
          spacing: window.u(10)

          Text {
            width: parent.width
            wrapMode: Text.NoWrap
            maximumLineCount: 1
            textFormat: Text.PlainText
            text: strings.t("card.title")
            color: Commons.Color.popups.text
            font.family: Style.font.family
            font.pixelSize: window.px(Style.font.subtitle)
            font.bold: true
            opacity: 0.78
          }

          Row {
            width: parent.width
            spacing: window.u(8)

            Text {
              visible: root.loginText !== ""
              textFormat: Text.PlainText
              text: root.loginText
              color: Commons.Color.popups.text
              font.family: Style.font.family
              font.pixelSize: window.px(Style.font.display)
              font.bold: true
            }

            Text {
              visible: root.totalText !== ""
              anchors.verticalCenter: parent.verticalCenter
              textFormat: Text.PlainText
              text: root.totalText
              color: Commons.Color.popups.text
              font.family: Style.font.family
              font.pixelSize: window.px(Style.font.body)
              opacity: 0.78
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

          Row {
            id: rangeRow
            width: parent.width
            spacing: window.u(6)

            Repeater {
              model: root.rangeChoices

              Rectangle {
                required property var modelData
                width: (rangeRow.width - window.u(6) * 3) / 4
                height: window.u(26)
                radius: Math.max(0, Math.round(Style.cornerRadius * window.cardScale))
                color: root.rangeId === modelData.id
                  ? Util.alpha(Commons.Color.accent, 0.38)
                  : Util.alpha(Commons.Color.popups.text, 0.1)

                Text {
                  anchors.centerIn: parent
                  textFormat: Text.PlainText
                  text: strings.t(modelData.key)
                  color: Commons.Color.popups.text
                  font.family: Style.font.family
                  font.pixelSize: window.px(Style.font.caption)
                }

                MouseArea {
                  anchors.fill: parent
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.setRange(modelData.id)
                }
              }
            }
          }

          Item {
            id: barsChart
            visible: root.hasData && root.chart.kind === "bars"
            width: parent.width
            height: root.rangeId === "year" ? window.u(132) : window.u(118)
            readonly property real labelBand: window.u(18)

            Row {
              id: barRow
              anchors.fill: parent
              spacing: root.rangeId === "week" ? window.u(8) : (root.rangeId === "year" ? window.u(1) : window.u(2))

              Repeater {
                model: root.chart.bars

                Item {
                  required property var modelData
                  width: {
                    var count = Math.max(1, root.chart.bars.length)
                    var gaps = barRow.spacing * Math.max(0, count - 1)
                    return (barRow.width - gaps) / count
                  }
                  height: barRow.height

                  Rectangle {
                    anchors.bottom: parent.bottom
                    anchors.bottomMargin: barsChart.labelBand
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: Math.max(2, parent.width * (root.rangeId === "week" ? 0.62 : (root.rangeId === "year" ? 0.86 : 0.72)))
                    height: {
                      var room = parent.height - barsChart.labelBand
                      if (modelData.count <= 0 || root.chartMax <= 0) return window.u(2)
                      return Math.max(window.u(4), room * modelData.count / root.chartMax)
                    }
                    radius: window.u(2)
                    color: root.heatColor(modelData.count)
                  }

                  Text {
                    anchors.bottom: parent.bottom
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: root.rangeId === "year" ? window.u(28) : parent.width
                    horizontalAlignment: Text.AlignHCenter
                    visible: root.rangeId !== "year" && root.showBarLabel(modelData.date)
                    textFormat: Text.PlainText
                    text: root.dayLabel(modelData.date)
                    color: Commons.Color.popups.text
                    font.family: Style.font.family
                    font.pixelSize: window.px(Style.font.caption)
                    opacity: 0.78
                  }
                }
              }
            }

            Repeater {
              model: root.rangeId === "year" ? root.chart.bars : []

              Text {
                required property var modelData
                required property int index
                readonly property int barCount: Math.max(1, root.chart.bars.length)
                readonly property real barW: (barRow.width - barRow.spacing * Math.max(0, barCount - 1)) / barCount
                x: index * (barW + barRow.spacing) + barW / 2 - width / 2
                y: barsChart.height - height
                width: window.u(28)
                visible: window.cardScale >= 0.9 && root.showBarLabel(modelData.date)
                horizontalAlignment: Text.AlignHCenter
                textFormat: Text.PlainText
                text: root.dayLabel(modelData.date)
                color: Commons.Color.popups.text
                font.family: Style.font.family
                font.pixelSize: window.px(Style.font.caption)
                opacity: 0.78
              }
            }
          }

          Item {
            id: heatChart
            visible: root.hasData && root.chart.kind === "heatmap"
            width: parent.width
            height: window.u(108)

            readonly property int weekCount: Math.max(1, root.chart.weeks.length)
            readonly property real gap: root.rangeId === "year" ? window.u(2) : window.u(3)
            readonly property real cell: Math.max(3, Math.min(
              (width - gap * (weekCount - 1)) / weekCount,
              (height - gap * 6) / 7
            ))

            Row {
              anchors.horizontalCenter: parent.horizontalCenter
              anchors.verticalCenter: parent.verticalCenter
              spacing: heatChart.gap

              Repeater {
                model: root.chart.weeks

                Column {
                  required property var modelData
                  spacing: heatChart.gap

                  Repeater {
                    model: modelData

                    Rectangle {
                      required property var modelData
                      width: heatChart.cell
                      height: heatChart.cell
                      radius: window.u(2)
                      color: modelData.empty ? "transparent" : root.heatColor(modelData.count)
                    }
                  }
                }
              }
            }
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
