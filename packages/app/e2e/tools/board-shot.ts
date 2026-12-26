// Renders Vector Signature canvas boards to PNGs, in any tweak state, for side-by-side checks.
//
//   bun e2e/tools/board-shot.ts <Board> <out.png> [prop=value ...] [--clip window] [--wall wall.png]
//   bun e2e/tools/board-shot.ts Chat /tmp/chat-new.png view=new --clip window
//   bun e2e/tools/board-shot.ts Chat /tmp/chat-help.png --clip window --click '[title="Help"]'
//   bun e2e/tools/board-shot.ts --batch requests.json     (one browser for many shots)
//
// A batch file is a JSON array of { board, out, props?, clip?, wall?, actions? }; the shape shootBoards takes.
// `--click <selector>`, `--type <selector> <text>` and `--press <key>` open the menus and popovers a board only draws
// after input. They run in the order given, then the pointer is moved off the page before the shot.
// `--tall` (with `--clip window`) makes the window as much taller as its longest scrolling area needs, so content
// below the fold is in the picture too.
// `--dock` (with `--clip window`) puts right a fault some Chat states have (build/status/u04c.md): their stage row
// wraps, so the conversation takes its content height and the composer falls below the window. Docked, the row does
// not wrap, the transcript scrolls and the composer sits at the foot, which is the layout to build.
// board-export.ts renders every state of every board with this.
//
// Boards live in docs/vector/design/signature/canvas/<Board>.dc.html. Each one loads ./support.js,
// the canvas runtime. The runtime is the canvas maker's code, so it is not committed here: fetch
// the file artifact-type/dc-runtime.js from the design canvas artifact (named in
// docs/vector/design/signature/README.md) with the artifacts connector and save it as
// ~/.cache/vector-canvas-runtime/support.js, or point VECTOR_CANVAS_RUNTIME at it. On a machine that has
// neither, the stand-in ./board-runtime.js draws the board (see its header for what it covers).
//
// A prop=value pair replaces that tweak's default in the board's data-props before rendering.
// Values are parsed as JSON when they can be (true, 3, "x"), otherwise used as plain strings.
// `--clip window` crops to the board's window (1520 x 900, or 1360 x 860 on 1440 boards) and widens the
// canvas first so the window reaches its own max-width. `--wall` (with `--clip window`) also writes the board's
// wallpaper alone: the same rectangle shot again with the window hidden, so what is left is what the board draws
// behind its window (the base colour, the gradients, the blurred ribbon and glow). The board's translucent sidebar
// shows that wallpaper through its fill; signature-shot.ts draws the picture behind the app so the app's sidebar has
// the same thing behind it. Fakes only: every request that is not this machine is aborted.

import { chromium, type Browser, type Page } from "@playwright/test"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { pageVisibleText } from "./signature-compare"
import type { Action, Mask } from "./signature-states/types"

export type BoardRequest = {
  board: string
  out: string
  /** Tweak values, as board-shot's prop=value pairs (strings are parsed as JSON when they can be). */
  props?: Record<string, string>
  /** `window` crops to the board's window. Without it the whole artboard is shot. */
  clip?: "window"
  /** Regions (window pixels) whose text is left out of `BoardShot.text`. Only used with clip "window". */
  masks?: Mask[]
  /** Where to write the wallpaper behind the window: the same rectangle as `out`, window hidden. Clip "window" only. */
  wall?: string
  /** Steps run after the board has drawn and before the shot, for menus and popovers. */
  actions?: Action[]
  /** Grow the window until its scrolling areas show all they hold. Only used with clip "window". */
  tall?: boolean
  /** Keep the composer in the window where the board's stage row lets the conversation run past it. Clip "window". */
  dock?: boolean
}

export type BoardShot = {
  out: string
  /** The cropped rectangle in canvas pixels, or the whole artboard when no clip was asked for. */
  rect: { x: number; y: number; width: number; height: number }
  errors: string[]
  /** innerText of the window element (clip "window" only), masked text left out. */
  text?: string
  /** The sidebar's width in the shot, in whole pixels (clip "window" only; undefined when the board draws none). */
  sidebar?: number
  /** The docked side pane was moved to whole pixels: where it was drawn, and its width after (see pinPane). */
  pane?: { from: { x: number; width: number }; width: number }
  /** How far the longest scrolling area outside the sidebar still runs past its fold, in pixels (clip "window"). */
  overflow?: number
  /** `dock` was asked for and this board state needed it. */
  docked?: boolean
  /** The wallpaper picture, when the request asked for one. Its top left is the window's top left. */
  wall?: string
}

const canvas = resolve(import.meta.dir, "../../../../docs/vector/design/signature/canvas")
export const runtimePath = () => {
  if (process.env.VECTOR_CANVAS_RUNTIME) return process.env.VECTOR_CANVAS_RUNTIME
  const real = join(homedir(), ".cache/vector-canvas-runtime/support.js")
  return existsSync(real) ? real : join(import.meta.dir, "board-runtime.js")
}

const unescapeAttr = (value: string) =>
  value.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")
const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll("'", "&#39;")
const parseValue = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

type Prepared = { page: string; width: number; height: number }

/**
 * Runs in the board's page before it draws. The boards say "project" where Vector says "repository" (the owner's rule,
 * kept by test/no-project-wording.test.ts), and they are not redrawn: this is the one wanted difference in words, so
 * the board is read the way the app must say it. Pictures, copy and the button check all get the board from here.
 * Another product's own project keeps its word ("the hosting project"), and so do paths and template expressions.
 */
function sayRepository() {
  const word =
    /(?<![\w\-./#@$]|\{\{\s*|\b(?:hosting|database|link|Vercel|Supabase|GitLab) )([Pp])roject(s?)\b(?![\w\-/]| board| you want Vector)(?!\.\w)/g
  const swap = (text: string) =>
    text.replace(word, (_, first: string, many: string) => (first === "P" ? "R" : "r") + (many ? "epositories" : "epository"))
  const names = ["title", "aria-label", "placeholder", "alt"]
  const say = (node: Node) => {
    if (node instanceof Text) {
      if (node.parentElement?.closest("script, style")) return
      const text = swap(node.data)
      if (text !== node.data) node.data = text
      return
    }
    if (node instanceof Element)
      for (const name of names) {
        const text = node.getAttribute(name)
        if (text && swap(text) !== text) node.setAttribute(name, swap(text))
      }
    node.childNodes.forEach(say)
  }
  new MutationObserver((changes) =>
    changes.forEach((change) => (change.type === "childList" ? change.addedNodes.forEach(say) : say(change.target))),
  ).observe(document, { subtree: true, childList: true, characterData: true, attributeFilter: names })
}

/** The board's page with the requested tweak values written into its data-props. */
export function prepareBoard(board: string, values: Record<string, string> = {}): Prepared {
  const source = join(canvas, `${board}.dc.html`)
  if (!existsSync(source)) throw new Error(`no board at ${source}`)
  const html = readFileSync(source, "utf8")
  const match = html.match(/data-props='([^']*)'/)
  if (!match) throw new Error(`${board} has no data-props block`)
  const props = JSON.parse(unescapeAttr(match[1])) as Record<string, Record<string, unknown>>
  for (const [key, value] of Object.entries(values)) {
    if (!props[key]) throw new Error(`${board} has no tweak "${key}" (has: ${Object.keys(props).join(", ")})`)
    props[key] = { ...props[key], default: parseValue(value) }
  }
  const preview = (props.$preview ?? {}) as { width?: number; height?: number }
  return {
    page: html
      .replace(match[0], () => `data-props='${escapeAttr(JSON.stringify(props))}'`)
      .replace("<head>", () => `<head>\n<script>(${sayRepository.toString()})()</script>`),
    width: preview.width ?? 1600,
    height: preview.height ?? 1000,
  }
}

/** The window element: the one rounded box with a max-width and a z-index of 1 (every board draws it the same way). */
export const WINDOW = 'div[style*="max-width"][style*="min-height"][style*="border-radius: 12px"][style*="z-index: 1"]'

/**
 * Pins the board's sidebar to whole pixels, draws it afresh and returns that width. The expanded sidebar is 383 px, but
 * the rail shares the spare room (`flex: 1 1 52px`, 52.75), and the app's sidebar is always a whole number. Within a
 * pixel of its flex-basis it takes the basis; wider than that, its own width rounded up, so no row is squeezed.
 *
 * It is drawn afresh whatever its width. Chrome first draws it before the window has its last size and place, and
 * keeps the sub-pixel offset of the layers it already has: under a translucent sidebar (its own layer) text stays a
 * fraction of a pixel off from where the layout puts it, 5% of the sidebar's pixels on the Chat board. Taking the
 * sidebar out of the page and putting it back makes Chrome build its layers again. Scroll offsets are kept.
 */
export function pinSidebar(selector: string) {
  const nav = document.querySelector(selector)?.querySelector<HTMLElement>(":scope > nav")
  if (!nav) return undefined
  const width = nav.getBoundingClientRect().width
  const basis = parseFloat(getComputedStyle(nav).flexBasis)
  const whole = Math.abs(width - basis) < 1 ? Math.round(basis) : Math.ceil(width)
  nav.style.flex = `0 0 ${whole}px`
  const scrolled = Array.from(nav.querySelectorAll<HTMLElement>("*"))
    .filter((item) => item.scrollTop > 0)
    .map((item) => ({ item, top: item.scrollTop }))
  const display = nav.style.display
  nav.style.display = "none"
  nav.getBoundingClientRect()
  nav.style.display = display
  for (const entry of scrolled) entry.item.scrollTop = entry.top
  return whole
}

/**
 * Keeps a pane docked beside the chat in the window. Where the 383 px sidebar leaves too little room for both, the
 * board's row wraps and draws the pane below the chat; the app never wraps that row.
 * The pane keeps the width the board gives it (its flex-basis), as in the app: the chat gives way, not the pane.
 */
export function keepPaneBeside(selector: string) {
  const inFlow = (item: Element) => ["static", "relative"].includes(getComputedStyle(item).position)
  for (const pane of document.querySelector(selector)?.querySelectorAll<HTMLElement>("aside") ?? []) {
    const row = pane.parentElement
    if (!row || !inFlow(pane)) continue
    const layout = getComputedStyle(row)
    if (layout.display !== "flex" || !layout.flexDirection.startsWith("row")) continue
    const top = pane.getBoundingClientRect().top
    const wrapped = Array.from(row.children).some((item) => {
      const box = item.getBoundingClientRect()
      return item !== pane && inFlow(item) && box.height > 0 && box.width > 0 && top >= box.bottom
    })
    if (!wrapped) continue
    row.style.flexWrap = "nowrap"
    if (getComputedStyle(pane).flexBasis.endsWith("px")) pane.style.flexShrink = "0"
  }
}

/**
 * Pins the docked side pane (an `aside` that ends at the window's right edge) to whole pixels. On some boards it shares
 * the row's spare room and lands between two pixels (Tasks: 320.34 wide from 1199.66), so all its text is drawn a third
 * of a pixel off, which no app layout repeats. It is only rounded, by less than a pixel: a pane that is a pixel or more
 * from where the app puts it still is afterwards, and the app's side is never touched. A pane already on whole pixels,
 * floating, or wrapped below the chat is left alone.
 */
export function pinPane(selector: string) {
  const window = document.querySelector(selector)
  if (!window) return undefined
  const edge = window.getBoundingClientRect()
  const pane = Array.from(window.querySelectorAll<HTMLElement>("aside")).find((item) => {
    const box = item.getBoundingClientRect()
    const position = getComputedStyle(item).position
    return box.height >= 500 && Math.abs(box.right - edge.right) < 1 && position !== "absolute" && position !== "fixed"
  })
  if (!pane) return undefined
  const box = pane.getBoundingClientRect()
  const whole = Math.round(box.width)
  if (Math.abs(box.width - whole) < 0.01) return undefined
  const flex = pane.style.flex
  pane.style.flex = `0 0 ${whole}px`
  const after = pane.getBoundingClientRect()
  // The row gave the pane another place than its own width says: this is no rounding, so it is taken back.
  if (Math.abs(after.left - box.left) >= 1 || Math.abs(after.top - box.top) >= 1 || Math.abs(after.width - whole) > 0.01) {
    pane.style.flex = flex
    return undefined
  }
  const round = (value: number) => Math.round(value * 100) / 100
  return { from: { x: round(box.left - edge.left), width: round(box.width) }, width: whole }
}

async function act(tab: Page, action: Action) {
  if (action.do === "press") return tab.keyboard.press(action.key)
  const target = tab.locator(action.selector).first()
  if (action.do === "wait") return target.waitFor({ timeout: 5000 })
  if (action.do === "hover") await target.hover({ timeout: 5000 })
  if (action.do === "click") await target.click({ timeout: 5000 })
  if (action.do === "type") {
    await target.click({ timeout: 5000 })
    await tab.keyboard.type(action.text)
  }
  await tab.waitForTimeout(150)
}

/** The most any scrolling area of the window, the sidebar aside, holds beyond what it shows. */
function belowTheFold(selector: string) {
  const window = document.querySelector(selector)
  if (!window) return 0
  return Math.max(
    0,
    ...Array.from(window.querySelectorAll<HTMLElement>("*"))
      .filter((item) => !item.closest("nav") && item.clientWidth > 200 && item.clientHeight > 80)
      .filter((item) => /auto|scroll/.test(getComputedStyle(item).overflowY))
      .map((item) => item.scrollHeight - item.clientHeight),
  )
}

/** Boards give their window and its columns fixed heights (900, 856, ...): every one of them gets taller. */
function grow(input: { selector: string; by: number }) {
  const window = document.querySelector<HTMLElement>(input.selector)
  if (!window) return
  for (const item of [window, ...Array.from(window.querySelectorAll<HTMLElement>("*"))]) {
    for (const key of ["height", "minHeight", "maxHeight"] as const) {
      const value = item.style[key]
      if (value.endsWith("px") && parseFloat(value) >= 600) item.style[key] = `${parseFloat(value) + input.by}px`
    }
  }
}

/** Stops any full-height wrapping row whose child has outgrown it from wrapping; says how many there were. */
export function dockStage(selector: string) {
  const window = document.querySelector<HTMLElement>(selector)
  if (!window) return 0
  const overrun = Array.from(window.querySelectorAll<HTMLElement>("*")).filter(
    (row) =>
      row.clientHeight >= 500 &&
      getComputedStyle(row).display === "flex" &&
      getComputedStyle(row).flexWrap === "wrap" &&
      Array.from(row.children).some((child) => (child as HTMLElement).offsetHeight > row.clientHeight + 4),
  )
  for (const row of overrun) row.style.flexWrap = "nowrap"
  return overrun.length
}

/** Renders every request in one browser. Requests run one after another so the pixels stay deterministic. */
export async function shootBoards(requests: BoardRequest[], existing?: Browser): Promise<BoardShot[]> {
  const runtime = runtimePath()
  if (!existsSync(runtime)) throw new Error(`no canvas runtime at ${runtime} (see the header of this file)`)
  const pages = new Map<string, string>()
  const prepared = requests.map((request, index) => {
    const item = prepareBoard(request.board, request.props)
    pages.set(`/${index}/${request.board}.dc.html`, item.page)
    return item
  })
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path.endsWith("/support.js"))
        return new Response(Bun.file(runtime), { headers: { "content-type": "text/javascript" } })
      const page = pages.get(path)
      if (page) return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
      return new Response("not found", { status: 404 })
    },
  })
  const browser = existing ?? (await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true }))
  const shots: BoardShot[] = []
  try {
    const context = await browser.newContext({
      viewport: { width: 1600, height: 1000 },
      deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1),
      colorScheme: "dark",
      reducedMotion: "reduce",
      locale: "en-US",
    })
    await context.route(
      (url) => url.hostname !== "127.0.0.1",
      (route) => route.abort(),
    )
    for (const [index, request] of requests.entries()) {
      const item = prepared[index]!
      const tab = await context.newPage()
      const errors: string[] = []
      tab.on("pageerror", (error) => errors.push(String(error)))
      await tab.setViewportSize({ width: item.width, height: item.height })
      await tab.goto(`http://127.0.0.1:${server.port}/${index}/${request.board}.dc.html`)
      await tab.waitForLoadState("networkidle")
      await tab.evaluate(() => document.fonts.ready)
      let rect = { x: 0, y: 0, width: item.width, height: item.height }
      if (request.clip === "window") {
        const window = tab.locator(WINDOW).first()
        const wanted = await window.evaluate((node) => parseFloat((node as HTMLElement).style.maxWidth))
        // The artboard pads its window by 3% a side, so widen the canvas until the window reaches its max-width,
        // keeping the margins whole pixels.
        let width = Math.ceil(wanted / 0.94) + 2
        if ((width - wanted) % 2 !== 0) width++
        if (width > item.width) await tab.setViewportSize({ width, height: item.height })
        await tab.evaluate(keepPaneBeside, WINDOW)
        const box = await window.boundingBox()
        if (!box) throw new Error(`${request.board} has no window box`)
        rect = {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        }
      }
      await tab.waitForTimeout(500)
      // Before the steps: a click on something below the window would scroll the whole layout to reach it.
      const dock = request.clip === "window" && request.dock
      let docked = dock ? (await tab.evaluate(dockStage, WINDOW)) > 0 : undefined
      for (const action of request.actions ?? []) await act(tab, action)
      if (dock && request.actions?.length) docked = (await tab.evaluate(dockStage, WINDOW)) > 0 || docked
      if (request.clip === "window" && request.actions?.length) await tab.evaluate(keepPaneBeside, WINDOW)
      if (request.actions?.length) {
        await tab.mouse.move(0, 0)
        await tab.waitForTimeout(400)
      }
      let overflow: number | undefined
      if (request.clip === "window") {
        overflow = await tab.evaluate(belowTheFold, WINDOW)
        // A few rounds: an area can share the new height with its neighbours and still run over.
        for (let round = 0; request.tall && overflow > 16 && round < 3; round++) {
          await tab.evaluate(grow, { selector: WINDOW, by: overflow })
          const view = tab.viewportSize()!
          await tab.setViewportSize({ width: view.width, height: view.height + overflow })
          await tab.waitForTimeout(200)
          const box = (await tab.locator(WINDOW).first().boundingBox())!
          rect = {
            x: Math.round(box.x),
            y: Math.round(box.y),
            width: Math.round(box.width),
            height: Math.round(box.height),
          }
          overflow = await tab.evaluate(belowTheFold, WINDOW)
        }
      }
      let text: string | undefined
      let sidebar: number | undefined
      let pane: BoardShot["pane"]
      if (request.clip === "window") {
        sidebar = await tab.evaluate(pinSidebar, WINDOW)
        pane = await tab.evaluate(pinPane, WINDOW)
        text = await tab.evaluate(pageVisibleText, {
          root: WINDOW,
          masks: request.masks ?? [],
          origin: { x: rect.x, y: rect.y },
        })
      }
      await tab.screenshot({
        path: request.out,
        animations: "disabled",
        ...(request.clip === "window" ? { clip: rect, fullPage: !!request.tall } : {}),
      })
      // The wallpaper alone. `visibility` keeps the window's box, so the artboard (and with it the wallpaper's
      // gradients and shapes, which are sized from it) stays exactly as it was in the shot above.
      const wall = request.clip === "window" ? request.wall : undefined
      if (wall) {
        await tab
          .locator(WINDOW)
          .first()
          .evaluate((node) => ((node as HTMLElement).style.visibility = "hidden"))
        await tab.screenshot({ path: wall, animations: "disabled", clip: rect })
      }
      shots.push({ out: request.out, rect, errors, text, sidebar, pane, wall, overflow, docked })
      await tab.close()
    }
    await context.close()
  } finally {
    if (!existing) await browser.close()
    server.stop()
  }
  return shots
}

async function main(argv: string[]) {
  const batch = argv.indexOf("--batch")
  if (batch >= 0) {
    const file = argv[batch + 1]
    if (!file) throw new Error("usage: bun e2e/tools/board-shot.ts --batch <requests.json>")
    const requests = JSON.parse(readFileSync(file, "utf8")) as BoardRequest[]
    for (const shot of await shootBoards(requests)) {
      console.log(shot.out)
      if (shot.errors.length) console.error(`page errors in ${shot.out}:\n${shot.errors.join("\n")}`)
    }
    return
  }
  let clip: "window" | undefined
  let wall: string | undefined
  let tall = false
  let dock = false
  const actions: Action[] = []
  const rest: string[] = []
  for (let index = 0; index < argv.length; index++) {
    const item = argv[index]!
    if (item === "--clip") clip = argv[++index] as "window"
    else if (item === "--wall") wall = argv[++index]
    else if (item === "--tall") tall = true
    else if (item === "--dock") dock = true
    else if (item === "--click") actions.push({ do: "click", selector: argv[++index]! })
    else if (item === "--press") actions.push({ do: "press", key: argv[++index]! })
    else if (item === "--type") actions.push({ do: "type", selector: argv[++index]!, text: argv[++index]! })
    else rest.push(item)
  }
  const [board, out, ...pairs] = rest
  if (!board || !out) {
    console.error(
      "usage: bun e2e/tools/board-shot.ts <Board> <out.png> [prop=value ...] [--clip window] [--wall wall.png] [--click selector] [--tall] [--dock]",
    )
    process.exit(2)
  }
  const props: Record<string, string> = {}
  for (const pair of pairs) {
    const at = pair.indexOf("=")
    if (at < 1) throw new Error(`bad tweak "${pair}", expected prop=value`)
    props[pair.slice(0, at)] = pair.slice(at + 1)
  }
  const [shot] = await shootBoards([{ board, out, props, clip, wall, actions, tall, dock }])
  console.log(shot!.out)
  if (shot!.wall) console.log(shot!.wall)
  if (shot!.errors.length) console.error(`page errors:\n${shot!.errors.join("\n")}`)
}

if (import.meta.main) await main(process.argv.slice(2))
