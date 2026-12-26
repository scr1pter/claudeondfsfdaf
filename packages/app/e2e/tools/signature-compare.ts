// Compares a board image with an app image, pixel by pixel, in headless Chrome (no image library needed).
//
//   bun e2e/tools/signature-compare.ts <board.png> <app.png> [--out dir] [--masks masks.json] [--composite]
//
// A pixel differs when any colour channel is more than `TOLERANCE` apart. Masked pixels are left out of both the count
// and the clusters. Besides the caller's masks there are built-in ones, `windowChromeMasks`: the parts of a board's
// window that the operating system's window draws on the desktop app, so the web build this gate shoots can never
// show them (the rounded corners, the 1 px rim, the three traffic lights). They are returned as `builtIn` and
// `signature-run` prints them with every run, so they are never silent. The result:
//   ratio      differing pixels / compared pixels
//   clusters   the differing pixels, grown by `GROW` px so anti-aliasing specks join their shape, as bounding boxes
//   pass       ratio <= MAX_RATIO and no cluster whose box is wider than MAX_CLUSTER and taller than MAX_CLUSTER
// (build plan 1.7: at most 0.5% differing pixels and no cluster over 24 x 24 px; exact copy is checked apart.)
// With --out it writes report.json, and with --composite (or when the state fails and `signature-run` asks) a
// board | app | difference picture. `signature-run.ts` calls `compareImages` once per state in one browser.

import { chromium, type Browser } from "@playwright/test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Mask } from "./signature-states/types"

/** Largest per-channel difference (0-255) still counted as the same pixel. Tuned on Chat: see build/status/u04.md. */
export const TOLERANCE = 4
/** The most differing pixels allowed, as a share of the compared pixels. */
export const MAX_RATIO = 0.005
/** A cluster fails when its box is wider and taller than this many pixels. */
export const MAX_CLUSTER = 24
/** Pixels of growth that join the specks of one shape into one cluster. */
export const GROW = 3
/** The board's window radius; the corners are masked. */
export const CORNER = 12
/** The board's window rim: a 1 px ring just inside the window's edge (`windowRim`, build/maps/board-frame.md 1.2). */
export const RIM = 1
/** The boards' traffic lights: three 12 px circles from left 16, top 16, 8 px apart (specs/2-blend.md 2.1). */
export const LIGHTS = { x: 16, y: 16, size: 12, gap: 8 }

export type Cluster = { x: number; y: number; width: number; height: number; pixels: number }
export type Comparison = {
  width: number
  height: number
  /** The built-in masks this comparison left out (`windowChromeMasks`), named in each mask's note. */
  builtIn: Mask[]
  compared: number
  different: number
  ratio: number
  clusters: Cluster[]
  /** Clusters over the limit. */
  oversize: number
  pass: boolean
  /** Set when the two images are not the same size; nothing else is meaningful then. */
  sizeMismatch?: { board: [number, number]; app: [number, number] }
  /** The composite as a PNG data URL, when asked for. */
  composite?: string
}

export type CompareOptions = { masks?: Mask[]; composite?: boolean; compositeScale?: number }

/**
 * The built-in masks for a window picture `width` x `height`: what a board draws of its window that the operating
 * system draws on the desktop app, not the app (packages/desktop/src/main/windows.ts, `createMainWindow`). On macOS
 * the window keeps the system frame with `titleBarStyle: "hidden"` and a `trafficLightPosition`, so the system draws
 * the three window buttons, the rounded corners and the window's outline; the app has no element for any of them
 * and only keeps their room free (components/native-window-chrome.tsx). Everything else on the window's edge is the
 * app's to draw and is compared.
 */
export function windowChromeMasks(width: number, height: number): Mask[] {
  return [
    ...[0, width - CORNER].flatMap((x) =>
      [0, height - CORNER].map((y) => ({ x, y, width: CORNER, height: CORNER, note: "window corner (the system rounds the window)" })),
    ),
    ...[
      { x: 0, y: 0, width, height: RIM },
      { x: 0, y: height - RIM, width, height: RIM },
      { x: 0, y: 0, width: RIM, height },
      { x: width - RIM, y: 0, width: RIM, height },
    ].map((edge) => ({ ...edge, note: "window rim (the system draws the window's outline)" })),
    ...[0, 1, 2].map((index) => ({
      x: LIGHTS.x + index * (LIGHTS.size + LIGHTS.gap),
      y: LIGHTS.y,
      width: LIGHTS.size,
      height: LIGHTS.size,
      note: "traffic light (the system draws the window buttons)",
    })),
  ]
}

/** Masks as one line per kind (their notes), for a run's printout: `3 x traffic light (...): 12 x 12 at 16,16; ...`. */
export function describeMasks(masks: Mask[]) {
  const notes = Array.from(new Set(masks.map((mask) => mask.note ?? "unnamed")))
  return notes.map((note) => {
    const items = masks.filter((mask) => (mask.note ?? "unnamed") === note)
    return `${items.length} x ${note}: ${items.map((item) => `${item.width} x ${item.height} at ${item.x},${item.y}`).join("; ")}`
  })
}

/** The width and height a PNG file declares (its IHDR chunk). */
export function pngSize(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

export type TextDifference = { op: "board-only" | "app-only"; text: string; boardLine?: number; appLine?: number }
export type TextComparison = { pass: boolean; boardLines: number; appLines: number; differences: TextDifference[] }

/** Whitespace-normalised visible lines: runs of whitespace (nbsp too) become one space, blank lines drop. */
export function normalizeText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/[\s\u00a0\u200b]+/g, " ").trim())
    .filter(Boolean)
}

/**
 * Compares the board's visible lines with the app's as two bags of lines: every line the board shows must be shown by
 * the app the same number of times, and the app may show nothing else. The order of the lines is not compared, because
 * it is the order of the markup (the app draws a menu at the end of the page, a board draws it in place), and where a
 * line sits is the pixel comparison's job. Any difference fails.
 */
export function diffText(board: string | string[], app: string | string[]): TextComparison {
  const a = typeof board === "string" ? normalizeText(board) : board
  const b = typeof app === "string" ? normalizeText(app) : app
  const differences: TextDifference[] = [
    ...unmatched(a, b).map((item) => ({ op: "board-only" as const, text: item.text, boardLine: item.line })),
    ...unmatched(b, a).map((item) => ({ op: "app-only" as const, text: item.text, appLine: item.line })),
  ]
  return { pass: differences.length === 0, boardLines: a.length, appLines: b.length, differences }
}

/** The lines (1-based) of `lines` that have no partner left in `other`; each line of `other` pairs once. */
function unmatched(lines: string[], other: string[]) {
  const left = new Map<string, number>()
  other.forEach((text) => left.set(text, (left.get(text) ?? 0) + 1))
  return lines.flatMap((text, index) => {
    const spare = left.get(text) ?? 0
    if (spare === 0) return [{ text, line: index + 1 }]
    left.set(text, spare - 1)
    return []
  })
}

/**
 * The page function that reads the text a person can see inside `root` (a selector; the window element of a board,
 * `body` of the app, so menus and dialogs drawn outside the app root count too) as innerText. A text node is left out
 * while reading, and restored after, when none of it is drawn (an ancestor clips it away, as with the spare digits
 * of a rolling number, a row scrolled out of its list or a screen-reader-only label; an ancestor is fully
 * transparent; it lies outside the picture) or when the centre of its drawn part lies inside a mask (coordinates
 * relative to `origin`, the window's top left in page pixels). It runs in the browser: keep it free of imports.
 */
export function pageVisibleText(input: { root: string; masks: Mask[]; origin: { x: number; y: number } }): string {
  const root = (document.querySelector(input.root) ?? document.body) as HTMLElement
  // What the picture shows: the root's own box, or the viewport when the root is the page body.
  const frame =
    root === document.body ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : root.getBoundingClientRect()
  const styles = new Map<Element, CSSStyleDeclaration>()
  const styleOf = (element: Element) => {
    const known = styles.get(element)
    if (known) return known
    const computed = getComputedStyle(element)
    styles.set(element, computed)
    return computed
  }
  /** The centre of the part of a text node that is drawn, or undefined when none of it is. */
  const drawn = (node: Text) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    const part = {
      left: Math.max(box.left, frame.left),
      top: Math.max(box.top, frame.top),
      right: Math.min(box.right, frame.right),
      bottom: Math.min(box.bottom, frame.bottom),
    }
    // The position of the box whose containing block is being looked for: an absolutely placed box is not clipped
    // by an unpositioned ancestor, and a fixed one only by an ancestor that makes its own containing block.
    let placed = "static"
    for (let element = node.parentElement; element; element = element.parentElement) {
      const style = styleOf(element)
      if (Number(style.opacity) === 0) return undefined
      const makesBlock =
        style.transform !== "none" ||
        style.filter !== "none" ||
        style.perspective !== "none" ||
        /paint|layout|strict|content/.test(style.contain)
      const holds =
        makesBlock || (placed === "absolute" && style.position !== "static") || !["absolute", "fixed"].includes(placed)
      if (holds) {
        if (style.display !== "inline" && style.display !== "contents") {
          const outer = element.getBoundingClientRect()
          if (style.overflowX !== "visible") {
            part.left = Math.max(part.left, outer.left + element.clientLeft)
            part.right = Math.min(part.right, outer.left + element.clientLeft + element.clientWidth)
          }
          if (style.overflowY !== "visible") {
            part.top = Math.max(part.top, outer.top + element.clientTop)
            part.bottom = Math.min(part.bottom, outer.top + element.clientTop + element.clientHeight)
          }
        }
        placed = style.position
      }
      if (element === root) break
    }
    // Under 2 px either way nothing readable is left (a screen-reader-only label keeps a 1 px box).
    if (part.right - part.left < 2 || part.bottom - part.top < 2) return undefined
    return { x: (part.left + part.right) / 2 - input.origin.x, y: (part.top + part.bottom) / 2 - input.origin.y }
  }
  const blanked: { node: Text; value: string }[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.nodeValue?.trim()) continue
    const centre = drawn(node)
    if (
      centre &&
      !input.masks.some(
        (m) => centre.x >= m.x && centre.x < m.x + m.width && centre.y >= m.y && centre.y < m.y + m.height,
      )
    )
      continue
    blanked.push({ node, value: node.nodeValue })
  }
  // Emptied only once every text is measured: an emptied one can collapse its box and move the texts after it.
  for (const item of blanked) item.node.nodeValue = ""
  const text = root.innerText
  for (const item of blanked) item.node.nodeValue = item.value
  return text
}

/** The page function. It runs in the browser: keep it free of imports. */
async function pageCompare(input: {
  board: string
  app: string
  masks: Mask[]
  tolerance: number
  grow: number
  maxRatio: number
  maxCluster: number
  composite: boolean
  scale: number
}) {
  const load = async (url: string) => {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob())
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = canvas.getContext("2d", { willReadFrequently: true })!
    context.drawImage(bitmap, 0, 0)
    return { bitmap, data: context.getImageData(0, 0, bitmap.width, bitmap.height) }
  }
  const [a, b] = await Promise.all([load(input.board), load(input.app)])
  const w = a.bitmap.width
  const h = a.bitmap.height
  if (w !== b.bitmap.width || h !== b.bitmap.height)
    return { sizeMismatch: { board: [w, h], app: [b.bitmap.width, b.bitmap.height] } }
  const masked = new Uint8Array(w * h)
  const mask = (x0: number, y0: number, mw: number, mh: number) => {
    for (let y = Math.max(0, y0); y < Math.min(h, y0 + mh); y++)
      for (let x = Math.max(0, x0); x < Math.min(w, x0 + mw); x++) masked[y * w + x] = 1
  }
  for (const m of input.masks) mask(m.x, m.y, m.width, m.height)

  const diff = new Uint8Array(w * h)
  const da = a.data.data
  const db = b.data.data
  let compared = 0
  let different = 0
  for (let i = 0; i < w * h; i++) {
    if (masked[i]) continue
    compared++
    const p = i * 4
    const delta = Math.max(Math.abs(da[p]! - db[p]!), Math.abs(da[p + 1]! - db[p + 1]!), Math.abs(da[p + 2]! - db[p + 2]!))
    if (delta > input.tolerance) {
      diff[i] = 1
      different++
    }
  }

  // Grow the differing pixels (box of `grow`), label the grown shapes, and box the original pixels of each.
  const grown = new Uint8Array(w * h)
  const g = input.grow
  if (different) {
    const horizontal = new Uint8Array(w * h)
    for (let y = 0; y < h; y++) {
      let last = -1e9
      const row = y * w
      for (let x = 0; x < w; x++) {
        if (diff[row + x]) last = x
        if (x - last <= g) horizontal[row + x] = 1
      }
      last = 1e9
      for (let x = w - 1; x >= 0; x--) {
        if (diff[row + x]) last = x
        if (last - x <= g) horizontal[row + x] = 1
      }
    }
    for (let x = 0; x < w; x++) {
      let last = -1e9
      for (let y = 0; y < h; y++) {
        if (horizontal[y * w + x]) last = y
        if (y - last <= g) grown[y * w + x] = 1
      }
      last = 1e9
      for (let y = h - 1; y >= 0; y--) {
        if (horizontal[y * w + x]) last = y
        if (last - y <= g) grown[y * w + x] = 1
      }
    }
  }
  const seen = new Uint8Array(w * h)
  const clusters: { x: number; y: number; width: number; height: number; pixels: number }[] = []
  const stack: number[] = []
  for (let start = 0; start < w * h; start++) {
    if (!grown[start] || seen[start]) continue
    let minX = w, minY = h, maxX = -1, maxY = -1, pixels = 0
    seen[start] = 1
    stack.push(start)
    while (stack.length) {
      const at = stack.pop()!
      const x = at % w
      const y = (at - x) / w
      if (diff[at]) {
        pixels++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      if (x > 0 && grown[at - 1] && !seen[at - 1]) (seen[at - 1] = 1), stack.push(at - 1)
      if (x < w - 1 && grown[at + 1] && !seen[at + 1]) (seen[at + 1] = 1), stack.push(at + 1)
      if (y > 0 && grown[at - w] && !seen[at - w]) (seen[at - w] = 1), stack.push(at - w)
      if (y < h - 1 && grown[at + w] && !seen[at + w]) (seen[at + w] = 1), stack.push(at + w)
    }
    if (pixels) clusters.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1, pixels })
  }
  clusters.sort((left, right) => right.pixels - left.pixels)
  const oversize = clusters.filter((item) => item.width > input.maxCluster && item.height > input.maxCluster).length
  const ratio = compared ? different / compared : 0

  let composite: string | undefined
  if (input.composite) {
    const s = input.scale
    const pw = Math.round(w * s)
    const ph = Math.round(h * s)
    const gap = 8
    const canvas = new OffscreenCanvas(pw * 3 + gap * 2, ph)
    const ctx = canvas.getContext("2d")!
    ctx.fillStyle = "#000"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(a.bitmap, 0, 0, pw, ph)
    ctx.drawImage(b.bitmap, pw + gap, 0, pw, ph)
    // Third panel: the app dimmed, differing pixels red, masked areas hatched dark.
    const out = new ImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      const p = i * 4
      if (diff[i]) [out.data[p], out.data[p + 1], out.data[p + 2]] = [255, 40, 90]
      else if (masked[i]) [out.data[p], out.data[p + 1], out.data[p + 2]] = [40, 40, 60]
      else [out.data[p], out.data[p + 1], out.data[p + 2]] = [db[p]! >> 2, db[p + 1]! >> 2, db[p + 2]! >> 2]
      out.data[p + 3] = 255
    }
    const layer = new OffscreenCanvas(w, h)
    layer.getContext("2d")!.putImageData(out, 0, 0)
    ctx.drawImage(layer, (pw + gap) * 2, 0, pw, ph)
    ctx.strokeStyle = "#ffd400"
    ctx.lineWidth = 1
    for (const item of clusters.slice(0, 30))
      if (item.width > input.maxCluster && item.height > input.maxCluster)
        ctx.strokeRect((pw + gap) * 2 + item.x * s - 1, item.y * s - 1, item.width * s + 2, item.height * s + 2)
    const blob = await canvas.convertToBlob({ type: "image/png" })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let text = ""
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    composite = "data:image/png;base64," + btoa(text)
  }
  return {
    width: w,
    height: h,
    compared,
    different,
    ratio,
    clusters: clusters.slice(0, 50),
    oversize,
    pass: ratio <= input.maxRatio && oversize === 0,
    composite,
  }
}

const dataUrl = (path: string) => `data:image/png;base64,${readFileSync(path).toString("base64")}`

/** Compares two PNG files. Pass a browser to reuse one across many comparisons. */
export async function compareImages(
  boardPng: string,
  appPng: string,
  options: CompareOptions = {},
  existing?: Browser,
): Promise<Comparison> {
  const browser = existing ?? (await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true }))
  const size = pngSize(readFileSync(boardPng))
  const builtIn = windowChromeMasks(size.width, size.height)
  try {
    const page = await browser.newPage()
    const result = await page.evaluate(pageCompare, {
      board: dataUrl(boardPng),
      app: dataUrl(appPng),
      masks: [...(options.masks ?? []).filter((mask) => !mask.words), ...builtIn],
      tolerance: TOLERANCE,
      grow: GROW,
      maxRatio: MAX_RATIO,
      maxCluster: MAX_CLUSTER,
      composite: options.composite ?? false,
      scale: options.compositeScale ?? 0.5,
    })
    await page.close()
    if ("sizeMismatch" in result && result.sizeMismatch) {
      return {
        width: 0,
        height: 0,
        builtIn,
        compared: 0,
        different: 0,
        ratio: 1,
        clusters: [],
        oversize: 0,
        pass: false,
        sizeMismatch: result.sizeMismatch as Comparison["sizeMismatch"],
      }
    }
    return { ...result, builtIn } as Comparison
  } finally {
    if (!existing) await browser.close()
  }
}

/** Writes a comparison's composite next to the report and returns its path. */
export function writeComposite(comparison: Comparison, path: string) {
  if (!comparison.composite) return undefined
  writeFileSync(path, Buffer.from(comparison.composite.split(",")[1]!, "base64"))
  return path
}

async function main(argv: string[]) {
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  const files = argv.filter((item, index) => !item.startsWith("--") && !["--out", "--masks"].includes(argv[index - 1] ?? ""))
  const [board, app] = files
  if (!board || !app) throw new Error("usage: bun e2e/tools/signature-compare.ts <board.png> <app.png> [--out dir] [--masks masks.json] [--composite]")
  const masks = value("--masks") ? (JSON.parse(readFileSync(value("--masks")!, "utf8")) as Mask[]) : []
  const comparison = await compareImages(board, app, { masks, composite: argv.includes("--composite") })
  const out = value("--out")
  const { composite, ...report } = comparison
  if (out) {
    mkdirSync(resolve(out), { recursive: true })
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2))
    if (composite) writeComposite(comparison, join(out, "composite.png"))
  }
  console.log(JSON.stringify({ ...report, clusters: report.clusters.slice(0, 5) }, null, 2))
}

if (import.meta.main) await main(process.argv.slice(2))
