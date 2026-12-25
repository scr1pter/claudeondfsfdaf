// Shoots the app (not the board) in one board state: flag on, the dev server, the fake backend and the state's
// scenario. A frozen clock, reduced motion, device pixel ratio 1, dark. Fakes only: anything that is not this machine is
// aborted.
//
//   bun e2e/tools/signature-shot.ts --state Chat:view=new [--out shot.png] [--url http://127.0.0.1:3000] [--wall wall.png]
//   bun e2e/tools/signature-shot.ts --flag-off --route home --out home.png      (the old shell)
//
// The dev server must already run (`bun run dev -- --host 127.0.0.1 --port 3000` from packages/app, with
// VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096). The URL defaults to $APP_URL or
// http://127.0.0.1:3000. Write shots outside the repo.
//
// The wall. A board draws its window on a wallpaper and its translucent sidebar over that wallpaper. On the desktop
// app the operating system puts the desktop behind the window; the web build shot here has only the page's own dark
// colour there. So a shot can be given the board's wallpaper (`wall`, the picture board-shot.ts writes with --wall;
// signature-run.ts passes it for every state): it is drawn as the page's own background, at the window's offset, and
// what the app paints between it and the sidebar is made see-through, for the shot only (`wallCss`). The sidebar's own
// fill and blur are not touched, so the app's sidebar shows the wallpaper exactly as far as its own values let it.
// With a solid sidebar (Translucent off) nothing of the wall is seen. The shot reports what still stood in the way.

import { chromium, type Browser, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { seedSignature } from "../signature/flag"
import { pageVisibleText } from "./signature-compare"
import { installScenario, NOW, type Scenario } from "./signature-scenarios/base"
import { loadBoardStates, parseStateId, stateFor, type Action, type State, type Viewport } from "./signature-states/types"

export const DEFAULT_URL = process.env.APP_URL ?? "http://127.0.0.1:3000"

// Also hides the dev-only debug bar (layout-new.tsx draws it under `import.meta.env.DEV`), so a dev-server shot has the
// same layout as a built app.
const FREEZE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
aside.shrink-0[class~="mt-[-6px]"]{display:none!important}`

// The app's surfaces are more purple than the boards' values (ui signature/tokens.css), because the boards take their
// purple from the wallpaper they stand on. A shot is compared with a board on that wallpaper, so it takes the boards'
// own values back: everything else stays comparable.
const BOARD_SURFACES = `html[data-shell="signature"]{--vxs-main:#161519!important;--vxs-sidebar:#201f24!important;--vxs-sidebar-fill:rgba(32,31,36,0.86)!important;--vxs-sidebar-glow:transparent!important;--vxs-raised:#27262c!important;--vxs-menu:#2a292f!important;--vxs-tooltip-bg:#35343b!important}
html[data-shell="signature"][data-vxs-glass="off"]{--vxs-sidebar-fill:#201f24!important}`

export type ShotInput = {
  state: Pick<State, "viewport" | "route" | "scenario" | "scenarioOptions" | "storage" | "settings" | "actions" | "masks"> &
    Partial<Pick<State, "launching">>
  out: string
  baseURL?: string
  /** Default true. False shoots the old shell (the baselines). */
  flag?: boolean
  /** The board's wallpaper (a PNG the size of the viewport, from board-shot's `wall`), drawn behind the app. */
  wall?: string
}

export type AppShot = {
  /** The visible text of the page, masked text left out. */
  text: string
  /** Only when a wall was given: what still painted between the wall and the sidebar. Empty when it shows through. */
  wallBlocked?: string[]
}

/**
 * The style that puts the wallpaper behind the app. The picture becomes the page's background, top left on the
 * window's top left. Between it and the sidebar the Signature frame paints four boxes in the stage colour: `body`,
 * `#root`, the shell root and the stage (`main`, which runs under the sidebar and is padded by the sidebar's width).
 * The first three become see-through; the stage keeps its colour but only over its content box, so under the sidebar
 * (its padding) the wall shows and right of it nothing changes. Every selector needs the Signature shell, so a
 * flag-off shot is never touched.
 *
 * The app paints those boxes with `!important`, inside a cascade layer (index.css) and outside one (frame.css). Among
 * `!important` rules the layer named first in the page wins, over later layers and over rules in no layer, so the
 * rules sit in a layer of their own and `drawWall` puts the style first in the page.
 */
export function wallCss(url: string, size: Viewport) {
  return `@layer signature-gate-wall{
html[data-shell="signature"]{background:url("${url}") 0 0 / ${size.width}px ${size.height}px no-repeat!important}
html[data-shell="signature"] body,html[data-shell="signature"] #root,html[data-shell="signature"] [data-vxs-shell]{background:transparent!important}
html[data-shell="signature"] [data-vxs-stage]{background-clip:content-box!important}
}`
}

/**
 * The page function that lists what still paints between the wall and the sidebar: every box under the sidebar's
 * corners and centre, other than the page root, with a fill that reaches that point (a fill kept to the content box
 * does not reach the padding). It runs in the browser: keep it free of imports.
 */
function pageWallBlockers() {
  const sidebar = document.querySelector("[data-vxs-sidebar]")
  const box = sidebar?.getBoundingClientRect()
  if (!sidebar || !box || box.width < 3 || box.height < 3) return []
  const paints = (element: Element, point: { x: number; y: number }) => {
    const style = getComputedStyle(element)
    const alpha = style.backgroundColor.match(/rgba?\(([^)]+)\)/)?.[1]?.split(/[,/]\s*/)[3]
    if (style.backgroundImage === "none" && alpha !== undefined && Number(alpha) === 0) return false
    if (style.backgroundClip !== "content-box") return true
    const outer = element.getBoundingClientRect()
    return (
      point.x >= outer.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft) &&
      point.x < outer.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) &&
      point.y >= outer.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) &&
      point.y < outer.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom)
    )
  }
  const name = (element: Element) => {
    const hooks = Array.from(element.attributes).filter((item) => item.name.startsWith("data-"))
    return `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${hooks.slice(0, 3).map((item) => `[${item.name}]`).join("")} ${getComputedStyle(element).backgroundColor}`
  }
  const points = [
    { x: box.left + 2, y: box.top + 2 },
    { x: box.right - 2, y: box.top + 2 },
    { x: box.left + 2, y: box.bottom - 2 },
    { x: box.right - 2, y: box.bottom - 2 },
    { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 },
  ]
  const found = points.flatMap((point) => {
    const stack = document.elementsFromPoint(point.x, point.y)
    const at = stack.indexOf(sidebar)
    if (at < 0) return []
    return stack.slice(at + 1).filter((element) => element !== document.documentElement && paints(element, point)).map(name)
  })
  return Array.from(new Set(found))
}

/** Draws the wall behind the app (see `wallCss`) and waits until the picture is decoded. */
async function drawWall(page: Page, wall: string, size: Viewport) {
  const url = `data:image/png;base64,${readFileSync(wall).toString("base64")}`
  await page.evaluate(
    (input) => {
      const style = document.createElement("style")
      style.textContent = input.css
      document.head.prepend(style)
      const picture = new Image()
      picture.src = input.url
      return picture.decode()
    },
    { css: wallCss(url, size), url },
  )
}

async function loadScenario(name: string, options: Record<string, unknown>): Promise<Scenario> {
  const mod = (await import(`./signature-scenarios/${name}.ts`)) as { default: (options: Record<string, unknown>) => Scenario }
  if (!mod.default) throw new Error(`signature-scenarios/${name}.ts has no default export`)
  return mod.default(options)
}

async function run(page: Page, action: Action) {
  if (action.do === "click") await page.locator(action.selector).first().click()
  else if (action.do === "hover") await page.locator(action.selector).first().hover()
  else if (action.do === "press") await page.keyboard.press(action.key)
  else if (action.do === "type") await page.locator(action.selector).first().fill(action.text)
  else await page.locator(action.selector).first().waitFor()
}

/** Shoots each input in turn in one browser; returns what was read from the page per input. */
export async function shootApp(inputs: ShotInput[], existing?: Browser): Promise<AppShot[]> {
  const shots: AppShot[] = []
  const browser = existing ?? (await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true }))
  try {
    for (const input of inputs) {
      const baseURL = input.baseURL ?? DEFAULT_URL
      const { viewport, state } = { viewport: input.state.viewport as Viewport, state: input.state }
      const context = await browser.newContext({
        baseURL,
        viewport,
        deviceScaleFactor: 1,
        colorScheme: "dark",
        reducedMotion: "reduce",
        locale: "en-US",
        timezoneId: "UTC",
      })
      await context.route(
        (url) => !["127.0.0.1", "localhost"].includes(url.hostname),
        (route) => route.abort(),
      )
      const page = await context.newPage()
      try {
        const scenario = await loadScenario(state.scenario, state.scenarioOptions)
        await page.clock.setFixedTime(new Date(NOW))
        await installScenario(page, scenario, baseURL)
        await seedSignature(page, {
          on: input.flag ?? true,
          settings: { appearance: { reduceAnimations: true }, ...state.settings },
          storage: { ...scenario.storage, ...state.storage },
        })
        const path = state.route in scenario.paths ? scenario.paths[state.route as keyof Scenario["paths"]] : state.route
        await page.goto(path)
        // The launch screen goes when the app is ready.
        if (!state.launching) await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.addStyleTag({ content: FREEZE_CSS + BOARD_SURFACES })
        if (input.wall) await drawWall(page, input.wall, viewport)
        for (const action of state.actions) await run(page, action)
        // Let the sidebar, transcript and model lists settle: two frames after the last network answer.
        await page.waitForTimeout(800)
        const wallBlocked = input.wall ? await page.evaluate(pageWallBlockers) : undefined
        await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
        const text = await page.evaluate(pageVisibleText, { root: "body", masks: state.masks ?? [], origin: { x: 0, y: 0 } })
        shots.push({ text, wallBlocked })
        await page.screenshot({ path: input.out, animations: "disabled" })
      } finally {
        await context.close()
      }
    }
  } finally {
    if (!existing) await browser.close()
  }
  return shots
}

async function main(argv: string[]) {
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  const out = value("--out") ?? "signature-shot.png"
  const baseURL = value("--url")
  if (argv.includes("--flag-off")) {
    const size = (value("--size") ?? "1520x900").split("x").map(Number)
    await shootApp([
      {
        flag: false,
        out,
        baseURL,
        state: {
          viewport: { width: size[0]!, height: size[1]! },
          route: value("--route") ?? "session",
          scenario: value("--scenario") ?? "base",
          scenarioOptions: {},
          storage: {},
          settings: {},
          actions: [],
          masks: [],
        },
      },
    ])
    console.log(out)
    return
  }
  const wanted = value("--state")
  if (!wanted) throw new Error("usage: bun e2e/tools/signature-shot.ts --state <Board>:<tweak=value,...> [--out file.png] [--wall wall.png]")
  const parsed = parseStateId(wanted)
  const state = stateFor(await loadBoardStates(parsed.board), parsed.props)
  const [shot] = await shootApp([{ state, out, baseURL, wall: value("--wall") }])
  console.log(out)
  if (shot?.wallBlocked?.length) console.error(`the wall is blocked by: ${shot.wallBlocked.join("; ")}`)
}

if (import.meta.main) await main(process.argv.slice(2))
