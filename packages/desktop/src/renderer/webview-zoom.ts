// Copyright 2019-2024 Tauri Programme within The Commons Conservancy
// SPDX-License-Identifier: Apache-2.0
// SPDX-License-Identifier: MIT

import { signatureZoom } from "@vectordevai/app/signature-default"
import { createSignal } from "solid-js"

const OS_NAME = (() => {
  if (navigator.userAgent.includes("Mac")) return "macos"
  if (navigator.userAgent.includes("Windows")) return "windows"
  if (navigator.userAgent.includes("Linux")) return "linux"
  return "unknown"
})()

const [webviewZoom, setZoom] = createSignal(1)
let requestedZoom = 1
let pinchZoomEnabled = false
// The new design keeps the zoom as its UI scaling (setWebviewZoom); today's lasts until it is reset.
let scaling = false
let wheelPinch = undefined as
  | {
      active: boolean
      startZoom: number
      totalDelta: number
      timeout: ReturnType<typeof setTimeout> | undefined
    }
  | undefined

const MAX_ZOOM_LEVEL = 10
const MIN_ZOOM_LEVEL = 0.2
const WHEEL_PINCH_THRESHOLD = 20
const WHEEL_PINCH_STEP = 0.2
const WHEEL_PINCH_END_DELAY = 160

// A scale is kept: a stray pinch must not leave Vector too small or too large to use at every start.
const MAX_SCALE = 2
const MIN_SCALE = 0.5

const clamp = (value: number) =>
  Math.min(Math.max(value, scaling ? MIN_SCALE : MIN_ZOOM_LEVEL), scaling ? MAX_SCALE : MAX_ZOOM_LEVEL)

const applyZoom = (next: number) => {
  requestedZoom = next
  void window.api
    .setZoomFactor(next, scaling)
    .then(() => {
      if (requestedZoom !== next) return
      setZoom(next)
    })
    .catch(() => {
      if (requestedZoom !== next) return
      requestedZoom = webviewZoom()
    })
}

window.api.onZoomFactorChanged((factor) => {
  requestedZoom = clamp(factor)
  setZoom(requestedZoom)
})

// The Mac's own View menu zooms the window without a word to the page, and all of Vector's windows share one zoom. A new
// zoom is a new pixel ratio and a resize.
let ratio = window.devicePixelRatio
window.addEventListener("resize", () => {
  if (!scaling || window.devicePixelRatio === ratio) return
  ratio = window.devicePixelRatio
  void window.api
    .getZoomFactor()
    .then((factor) => {
      // A zoom of this page's own that is still on its way answers for itself.
      if (requestedZoom !== webviewZoom() || Math.abs(factor - requestedZoom) < 0.005) return
      // The window the person is in tells the main process, which keeps the scale. Another one only follows: sending the
      // zoom back would undo one that has moved on.
      if (document.hasFocus()) return applyZoom(clamp(factor))
      requestedZoom = factor
      setZoom(factor)
    })
    .catch(() => undefined)
})

/** The new design's UI scaling. Undefined: today's design, at 100 %. */
const setWebviewZoom = (scale: number | undefined) => {
  scaling = scale !== undefined
  applyZoom(clamp(scale ?? 1))
}

void window.api.getPinchZoomEnabled().then((enabled) => {
  pinchZoomEnabled = enabled
})

window.api.onPinchZoomEnabledChanged((enabled) => {
  pinchZoomEnabled = enabled
  resetWheelPinch()
})

const setPinchZoomEnabled = (enabled: boolean) => {
  pinchZoomEnabled = enabled
  resetWheelPinch()
  return window.api.setPinchZoomEnabled(enabled)
}

/** Back to 100 %, which in the new design is a zoom of its own. */
const resetZoom = () => applyZoom(scaling ? signatureZoom : 1)
const zoomIn = () => applyZoom(clamp(requestedZoom + 0.2))
const zoomOut = () => applyZoom(clamp(requestedZoom - 0.2))

const resetWheelPinch = () => {
  clearTimeout(wheelPinch?.timeout)
  wheelPinch = undefined
}

const normalizeWheelDelta = (event: WheelEvent) => {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * window.innerHeight
  return event.deltaY
}

const updateWheelPinch = (event: WheelEvent) => {
  wheelPinch ??= {
    active: false,
    startZoom: requestedZoom,
    totalDelta: 0,
    timeout: undefined,
  }

  clearTimeout(wheelPinch.timeout)
  wheelPinch.timeout = setTimeout(resetWheelPinch, WHEEL_PINCH_END_DELAY)
  wheelPinch.totalDelta += normalizeWheelDelta(event)

  if (!wheelPinch.active && Math.abs(wheelPinch.totalDelta) < WHEEL_PINCH_THRESHOLD) return
  if (!wheelPinch.active) {
    wheelPinch.active = true
    wheelPinch.startZoom = requestedZoom
    wheelPinch.totalDelta = 0
    return
  }

  wheelPinch.active = true
  applyZoom(clamp(wheelPinch.startZoom - (wheelPinch.totalDelta / WHEEL_PINCH_THRESHOLD) * WHEEL_PINCH_STEP))
}

window.addEventListener(
  "wheel",
  (event) => {
    if (!pinchZoomEnabled) return
    if (!event.ctrlKey) return

    event.preventDefault()
    updateWheelPinch(event)
  },
  { passive: false },
)

window.addEventListener("keydown", (event) => {
  if (!(OS_NAME === "macos" ? event.metaKey : event.ctrlKey)) return

  if (event.key === "-") {
    event.preventDefault()
    zoomOut()
    return
  }
  if (event.key === "=" || event.key === "+") {
    event.preventDefault()
    zoomIn()
    return
  }
  if (event.key === "0") {
    event.preventDefault()
    resetZoom()
  }
})

export { webviewZoom, resetZoom, setPinchZoomEnabled, setWebviewZoom, zoomIn, zoomOut }
