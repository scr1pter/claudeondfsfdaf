// U08's gate: the sidebar's top (chrome row, verbs, Live strip), its footer and the More and Help menus, compared
// region by region against the boards (plan 1.7 thresholds: at most 0.5% differing pixels, no cluster over 24 x 24,
// exact copy). The rest of the window (tree, header, transcript, composer) belongs to other units and is left out.
//
//   bun e2e/tools/u08-sidebar-gate.ts [--url http://127.0.0.1:3108] [--out dir] [--only <id substring>]
//
// Why regions: Chat draws five verbs (no On-call) where the plan builds six (B13), so on Chat the Live strip sits
// 30 px lower in the app; it is compared at that offset. Glass is compared at 0 (solid fill): at 50 the board's
// sidebar shows its decorative wall through the glass, which the app does not draw (U07 status). Chat's sidebar width
// is the board's rendered width (383, or 405 when a needs-you line widens it), measured per state.

import { chromium, type Browser, type Page } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { seedSignature } from "../signature/flag"
import { prepareBoard } from "./board-shot"
import { compareImages, diffText, writeComposite } from "./signature-compare"
import { installScenario, NOW, type Scenario } from "./signature-scenarios/base"
import { DEFAULT_URL } from "./signature-shot"
import { loadBoardStates, stateFor, type Action } from "./signature-states/types"

type Rect = { x: number; y: number; width: number; height: number }
type Region = { name: string; board: Rect; app: Rect }
type GateState = {
  id: string
  board: "Chat" | "More"
  props: Record<string, string>
  /** Extra clicks on the board after it renders (the board's own handlers). */
  boardClicks?: string[]
  /** Extra app actions after the state's own. */
  appActions?: Action[]
  menu?: "more" | "help"
}

const repo = resolve(import.meta.dir, "../../../..")
const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const WINDOW = 'div[style*="max-width"][style*="min-height"][style*="border-radius: 12px"][style*="z-index: 1"]'

const states: GateState[] = [
  { id: "Chat:view=session", board: "Chat", props: {} },
  { id: "Chat:view=running", board: "Chat", props: { view: "running" } },
  { id: "Chat:view=permission", board: "Chat", props: { view: "permission" } },
  { id: "Chat:founding=true", board: "Chat", props: { founding: "true" } },
  { id: "More:open=more", board: "More", props: {}, menu: "more" },
  { id: "More:runs=false", board: "More", props: { runs: "false" }, menu: "more" },
  { id: "More:connect=false", board: "More", props: { connect: "false" }, menu: "more" },
  { id: "More:setup=false", board: "More", props: { setup: "false" }, menu: "more" },
  { id: "More:menu=help", board: "More", props: { menu: "help" } },
  {
    // The Help menu itself: the board opens it from its Help button (menu=help shows the Help drawer instead).
    id: "More:help-menu",
    board: "More",
    props: { menu: "help" },
    boardClicks: ['button[aria-label="Close help"]', 'button[aria-label="Help"][aria-haspopup="menu"]'],
    appActions: [{ do: "click", selector: '[data-vxs-sidebar] button[aria-label="Help"]' }],
    menu: "help",
  },
]

/** Visible text nodes whose centre lies in `rect` (page coordinates), in DOM order, one per line. */
function regionText(input: { root: string; rect: Rect }) {
  const root = document.querySelector(input.root) ?? document.body
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const lines: string[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.replace(/\s+/g, " ").trim()
    if (!text) continue
    const parent = node.parentElement
    if (!parent) continue
    const style = getComputedStyle(parent)
    if (style.visibility === "hidden" || style.display === "none" || parent.closest("[aria-hidden='true']")) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    if (!box.width || !box.height) continue
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const r = input.rect
    if (x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height) lines.push(text)
  }
  return lines.join("\n")
}

const rectOf = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((node) => {
    const box = node.getBoundingClientRect()
    return { x: box.x, y: box.y, width: box.width, height: box.height }
  })

async function renderBoard(browser: Browser, state: GateState, server: string) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: "dark", reducedMotion: "reduce", locale: "en-US" })
  await page.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort())
  await page.goto(`${server}/${encodeURIComponent(state.id)}/${state.board}.dc.html`)
  await page.waitForLoadState("networkidle")
  await page.evaluate(() => document.fonts.ready)
  const win = page.locator(WINDOW).first()
  const wanted = await win.evaluate((node) => parseFloat((node as HTMLElement).style.maxWidth))
  let width = Math.ceil(wanted / 0.94) + 2
  if ((width - wanted) % 2 !== 0) width++
  if (width > 1600) await page.setViewportSize({ width, height: 1000 })
  // The solid sidebar (glass 0): More has no glass tweak, so its fill is set the way Chat's glass=0 draws it.
  await page.addStyleTag({ content: 'nav[aria-label="Vector sidebar"]{background:#201F24!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}' })
  for (const selector of state.boardClicks ?? []) await page.locator(selector).first().click()
  await page.waitForTimeout(500)
  const box = (await win.boundingBox())!
  const origin = { x: Math.round(box.x), y: Math.round(box.y) }
  const rel = (r: Rect): Rect => ({ x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height })
  const nav = rel(await rectOf(page, 'nav[aria-label="Vector sidebar"]'))
  const live = rel(await rectOf(page, 'nav[aria-label="Vector sidebar"] section[aria-label="Live"]'))
  const menu = state.menu
    ? rel(await rectOf(page, state.menu === "more" ? 'div[role="menu"][aria-label="More"]' : 'div[role="menu"][aria-label="Help"]'))
    : undefined
  return { page, origin, nav, live, menu, height: Math.round(box.height), width: Math.round(box.width) }
}

async function renderApp(browser: Browser, state: GateState, baseURL: string, sidebarWidth: number) {
  const def = await loadBoardStates(state.board)
  const app = stateFor(def, { ...state.props, glass: state.board === "Chat" ? "0" : (state.props.glass ?? "50") })
  if (state.board === "Chat") app.storage[SIDEBAR_KEY] = JSON.stringify({ mode: "expanded", width: sidebarWidth })
  if (state.board === "More") app.storage["vector.global.dat:shell.appearance"] = JSON.stringify({ translucent: false })
  const context = await browser.newContext({ baseURL, viewport: app.viewport, deviceScaleFactor: 1, colorScheme: "dark", reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC" })
  await context.route((url) => !["127.0.0.1", "localhost"].includes(url.hostname), (route) => route.abort())
  const page = await context.newPage()
  const mod = (await import(`./signature-scenarios/${app.scenario}.ts`)) as { default: (o: Record<string, unknown>) => Scenario }
  const scenario = mod.default(app.scenarioOptions)
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, scenario, baseURL)
  await seedSignature(page, { on: true, settings: { appearance: { reduceAnimations: true }, ...app.settings }, storage: { ...scenario.storage, ...app.storage } })
  await page.goto(app.route in scenario.paths ? scenario.paths[app.route as keyof Scenario["paths"]] : app.route)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.evaluate(() => document.fonts.ready)
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" })
  for (const action of [...app.actions, ...(state.appActions ?? [])]) {
    const target = "selector" in action ? page.locator(action.selector).first() : undefined
    if (action.do === "click") await target!.click()
    else if (action.do === "hover") await target!.hover()
    else if (action.do === "press") await page.keyboard.press(action.key)
    else if (action.do === "wait") await target!.waitFor()
  }
  await page.waitForTimeout(800)
  const live = await rectOf(page, '[data-vxs-sb="live"]')
  const menu = state.menu ? await rectOf(page, `[data-vxs-sb-menu="${state.menu}"]`) : undefined
  return { page, context, live, menu, viewport: app.viewport }
}

async function main(argv: string[]) {
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  const baseURL = value("--url") ?? DEFAULT_URL
  const out = resolve(value("--out") ?? join(tmpdir(), "vector-signature", "u08-sidebar"))
  if (!relative(repo, out).startsWith("..")) throw new Error(`write outside the repo: ${out}`)
  const only = value("--only")
  mkdirSync(join(out, "crops"), { recursive: true })
  mkdirSync(join(out, "composite"), { recursive: true })
  const runtime = process.env.VECTOR_CANVAS_RUNTIME ?? join(process.env.HOME ?? "", ".cache/vector-canvas-runtime/support.js")
  const list = states.filter((state) => !only || state.id.includes(only))
  const pages = new Map(list.map((state) => [`/${encodeURIComponent(state.id)}/${state.board}.dc.html`, prepareBoard(state.board, { ...state.props, ...(state.board === "Chat" ? { glass: "0" } : {}) }).page]))
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path.endsWith("/support.js")) return new Response(Bun.file(runtime), { headers: { "content-type": "text/javascript" } })
      const page = pages.get(path)
      return page ? new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("no", { status: 404 })
    },
  })
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
  const report: Record<string, unknown>[] = []
  try {
    for (const state of list) {
      const board = await renderBoard(browser, state, `http://127.0.0.1:${server.port}`)
      const sidebarWidth = Math.round(board.nav.width)
      const app = await renderApp(browser, state, baseURL, sidebarWidth)
      const shift = Math.round(app.live.y - board.live.y)
      const footer = { x: 0, y: board.height - 50, width: sidebarWidth, height: 50 }
      const regions: Region[] = [
        // Chrome row and the verbs both boards draw alike (Chat: the first three; More: all six).
        { name: "top", board: { x: 0, y: 0, width: sidebarWidth, height: state.board === "Chat" ? 136 : 226 }, app: { x: 0, y: 0, width: sidebarWidth, height: state.board === "Chat" ? 136 : 226 } },
        {
          name: "live",
          board: { x: 0, y: Math.floor(board.live.y) - 4, width: sidebarWidth, height: Math.ceil(board.live.height) + 8 },
          app: { x: 0, y: Math.floor(board.live.y) - 4 + shift, width: sidebarWidth, height: Math.ceil(board.live.height) + 8 },
        },
        { name: "footer", board: footer, app: footer },
      ]
      if (board.menu && app.menu) {
        const r = { x: Math.round(board.menu.x), y: Math.round(board.menu.y), width: Math.round(board.menu.width), height: Math.round(board.menu.height) }
        regions.push({ name: `${state.menu}-menu`, board: r, app: r })
      }
      for (const region of regions) {
        const slug = `${state.id.replace(/[:=,]/g, "_")}-${region.name}`
        const boardFile = join(out, "crops", `${slug}-board.png`)
        const appFile = join(out, "crops", `${slug}-app.png`)
        await board.page.screenshot({ path: boardFile, clip: { ...region.board, x: region.board.x + board.origin.x, y: region.board.y + board.origin.y } })
        await app.page.screenshot({ path: appFile, clip: region.app })
        const boardText = await board.page.evaluate(regionText, { root: WINDOW, rect: { ...region.board, x: region.board.x + board.origin.x, y: region.board.y + board.origin.y } })
        const appText = await app.page.evaluate(regionText, { root: "#root", rect: region.app })
        const text = diffText(boardText, appText)
        let result = await compareImages(boardFile, appFile, { masks: [] }, browser)
        if (!(result.pass && text.pass)) result = await compareImages(boardFile, appFile, { masks: [], composite: true }, browser)
        const composite = writeComposite(result, join(out, "composite", `${slug}.png`))
        const pass = result.pass && text.pass
        report.push({ state: state.id, region: region.name, pass, ratio: Number(result.ratio.toFixed(5)), oversize: result.oversize, clusters: result.clusters.slice(0, 6), text: text.differences, composite })
        console.log(`${pass ? "pass" : "FAIL"}  ${(result.ratio * 100).toFixed(2).padStart(6)}%  ${String(result.oversize).padStart(2)} big  ${String(text.differences.length).padStart(2)} text  ${state.id} ${region.name}${shift && region.name === "live" ? ` (app +${shift}px)` : ""}`)
      }
      await board.page.close()
      await app.context.close()
    }
  } finally {
    await browser.close()
    server.stop()
  }
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2))
  const failed = report.filter((item) => !item.pass).length
  console.log(`${report.length - failed} passed, ${failed} failed. Report: ${join(out, "report.json")}`)
}

await main(process.argv.slice(2))
