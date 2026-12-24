// The device sizes Inspect shows a page at (board Browser C). Pure, so the sizes are tested without the app.

export type DeviceId = "phone" | "tablet" | "desktop" | "fit"
export type Rect = { x: number; y: number; width: number; height: number }
type Size = { width: number; height: number }

const SIZES: Record<Exclude<DeviceId, "fit">, Size> = {
  phone: { width: 375, height: 812 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
}

/** The empty edge around a frame, and what its caption takes under it. */
const EDGE = { across: 32, down: 54 }

export const canRotate = (device: DeviceId) => device === "phone" || device === "tablet"

export type Frame = {
  /** The page's own size, in its CSS pixels. */
  page: Size
  /** What it takes on screen. */
  width: number
  height: number
  scale: number
  radius: number
}

/** How far a page can be zoomed: what Chromium allows, unless the desktop says otherwise. */
export type Zoom = { least: number; most: number }
const ZOOM: Zoom = { least: 0.25, most: 5 }

export function deviceFrame(input: { device: DeviceId; rotated: boolean; room: Size; zoom?: Zoom }): Frame {
  const zoom = input.zoom ?? ZOOM
  const room = {
    width: Math.max(1, input.room.width - EDGE.across),
    height: Math.max(1, input.room.height - EDGE.down),
  }
  if (input.device === "fit") {
    const scale = clamp(1, zoom.least, zoom.most)
    const page = { width: Math.round(room.width / scale), height: Math.round(room.height / scale) }
    return { page, ...room, scale, radius: 6 }
  }
  const size = SIZES[input.device]
  const whole = input.rotated && canRotate(input.device) ? { width: size.height, height: size.width } : size
  const scale = clamp(Math.min(room.width / whole.width, room.height / whole.height, 1), zoom.least, zoom.most)
  // Where the zoom is held and the device has no room at it, the page is a smaller one, and the readout says so.
  const page = {
    width: Math.min(whole.width, Math.round(room.width / scale)),
    height: Math.min(whole.height, Math.round(room.height / scale)),
  }
  return {
    page,
    width: Math.round(page.width * scale),
    height: Math.round(page.height * scale),
    scale,
    radius: input.device === "desktop" ? 6 : 12,
  }
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** Where a pick's name and its note stand on the frame, which is centred in a room this wide. */
export function pickPlaces(rect: Rect, frame: Frame, room: number) {
  const beside = (room - frame.width) / 2
  return {
    tag: { x: Math.round(rect.x * frame.scale + 12), y: Math.max(-22, Math.round(rect.y * frame.scale - 24)) },
    note: {
      x: Math.max(
        12 - Math.round(beside),
        Math.min(Math.round((room + frame.width) / 2) - 292, Math.round((rect.x + rect.width) * frame.scale + 8)),
      ),
      y: clamp(Math.round(rect.y * frame.scale - 4), 0, Math.max(0, frame.height - 124)),
    },
  }
}

/** The area between two corners, kept on the page and in whole pixels. */
export function areaBetween(from: { x: number; y: number }, to: { x: number; y: number }, page: Size): Rect {
  const [left, right] = [from.x, to.x].map((x) => Math.round(clamp(x, 0, page.width))).sort((a, b) => a - b)
  const [top, bottom] = [from.y, to.y].map((y) => Math.round(clamp(y, 0, page.height))).sort((a, b) => a - b)
  return { x: left!, y: top!, width: right! - left!, height: bottom! - top! }
}

const STEP = 8
const DIRECTIONS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** An area moved, or with `grow` sized, by one arrow key. The first arrow makes one in the middle of the page. */
export function areaByKey(key: string, grow: boolean, area: Rect | undefined, page: Size): Rect | undefined {
  const direction = DIRECTIONS[key]
  if (!direction) return undefined
  if (!area) {
    const size = { width: Math.min(160, page.width), height: Math.min(120, page.height) }
    return {
      x: Math.round((page.width - size.width) / 2),
      y: Math.round((page.height - size.height) / 2),
      ...size,
    }
  }
  const [dx, dy] = [direction[0] * STEP, direction[1] * STEP]
  if (grow)
    return {
      ...area,
      width: clamp(area.width + dx, STEP, page.width - area.x),
      height: clamp(area.height + dy, STEP, page.height - area.y),
    }
  return {
    ...area,
    x: clamp(area.x + dx, 0, page.width - area.width),
    y: clamp(area.y + dy, 0, page.height - area.height),
  }
}
