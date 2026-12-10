// Shoots the app (not the board) in one board state: flag on, the dev server, the fake backend and the state's
// scenario. A frozen clock, reduced motion, device pixel ratio 1, dark. Fakes only: anything that is not this machine is
// aborted.
//
//   bun e2e/tools/signature-shot.ts --state Chat:view=new [--out shot.png] [--url http://127.0.0.1:3000]
//   bun e2e/tools/signature-shot.ts --flag-off --route home --out home.png      (the old shell)
//
// The dev server must already run (`bun run dev -- --host 127.0.0.1 --port 3000` from packages/app, with
// VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096). The URL defaults to $APP_URL or
// http://127.0.0.1:3000. Write shots outside the repo.

import { chromium, type Browser, type Page } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import { pageVisibleText } from "./signature-compare"
import { installScenario, NOW, type Scenario } from "./signature-scenarios/base"
import { loadBoardStates, parseStateId, stateFor, type Action, type State, type Viewport } from "./signature-states/types"

export const DEFAULT_URL = process.env.APP_URL ?? "http://127.0.0.1:3000"

// Also hides the dev-only debug bar (layout-new.tsx draws it under `import.meta.env.DEV`), so a dev-server shot has the
// same layout as a built app.
const FREEZE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
aside.shrink-0[class~="mt-[-6px]"]{display:none!important}`

export type ShotInput = {
  state: Pick<State, "viewport" | "route" | "scenario" | "scenarioOptions" | "storage" | "settings" | "actions" | "masks">
  out: string
  baseURL?: string
  /** Default true. False shoots the old shell (the baselines). */
  flag?: boolean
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

/** Shoots each input in turn in one browser. */
/** Shoots each input in turn in one browser; returns the visible text of the app root per input (masked text left out). */
export async function shootApp(inputs: ShotInput[], existing?: Browser): Promise<string[]> {
  const texts: string[] = []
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
        await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.addStyleTag({ content: FREEZE_CSS })
        for (const action of state.actions) await run(page, action)
        // Let the sidebar, transcript and model lists settle: two frames after the last network answer.
        await page.waitForTimeout(800)
        await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
        texts.push(await page.evaluate(pageVisibleText, { root: "#root", masks: state.masks ?? [], origin: { x: 0, y: 0 } }))
        await page.screenshot({ path: input.out, animations: "disabled" })
      } finally {
        await context.close()
      }
    }
  } finally {
    if (!existing) await browser.close()
  }
  return texts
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
  if (!wanted) throw new Error("usage: bun e2e/tools/signature-shot.ts --state <Board>:<tweak=value,...> [--out file.png]")
  const parsed = parseStateId(wanted)
  const state = stateFor(await loadBoardStates(parsed.board), parsed.props)
  await shootApp([{ state, out, baseURL }])
  console.log(out)
}

if (import.meta.main) await main(process.argv.slice(2))
