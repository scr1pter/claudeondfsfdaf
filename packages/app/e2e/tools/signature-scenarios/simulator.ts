// The Simulator board's session on top of the header and panel samples (U10B): "Check Remote’s Sessions screen on
// iPhone" (Simulator.dc.html 915) in the vector project, on `main`, with its first prompt and answer, no changed file
// and no background task. Header row 1 then reads as the board's: the title, `main`, and no count badge on Tasks or
// Changes (the boards that drive their header from data draw the Changes badge only when files changed, Plan 1076).
// base.ts, header.ts and panels.ts stay as they are; this file wraps them.
//
// With `simulator` it is one of the board's eight states: the agent's calls (simulator-parts.ts) and the fake
// simulator (src/features/simulator/fake.ts) behind the pane. What the phone shows is a picture of the board's own
// sample app, taken here as the desktop would take one of a real screen: the app never draws it.

import type { Page, Route } from "@playwright/test"
import { readFileSync } from "node:fs"
import { FAKE_DEVICES, FAKE_TARGETS, installFakeSimulator, type FakeSimulatorScript } from "../../../src/features/simulator/fake"
import type { LogLine, Snapshot } from "../../../src/features/simulator/types"
import { prepareBoard, runtimePath } from "../board-shot"
import baseScenario, { minutes, NOW, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"
import { withPanels } from "./panels"
import { simulatorAsk, simulatorParts, type SimulatorBoardState } from "./simulator-parts"

export const SIM_ID = "ses_sim"
export const SIM_TITLE = "Check Remote’s Sessions screen on iPhone"
export const SIM_BRANCH = "main"

type Options = ScenarioOptions & {
  /** The board's state; without it there is no simulator. */
  simulator?: SimulatorBoardState
  /** How big the pane draws the device (1 is 72%), so the picture has the pixels it is shown at. */
  scale?: number
}

type Item = { info: Record<string, unknown>; parts: unknown[] }

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

/** Adds the Simulator board's session to a scenario built on header.ts and opens the route on it. */
export function withSimulator(scenario: Scenario, options: Options = {}): Scenario {
  const open = projects[0]!
  const messages = scenario.mock.pageMessages
  const sessions = [
    ...scenario.mock.sessions,
    {
      id: SIM_ID,
      slug: "sim",
      projectID: open.id,
      directory: open.directory,
      title: SIM_TITLE,
      version: "dev",
      // A Codium session, as header.ts marks the Warn session (row 2's pill reads Codium).
      codiumSteps: 1,
      unpricedSteps: 1,
      tokensOwnOnly: true,
      subagentTokensOwnOnly: true,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: minutes(2), updated: minutes(1) },
    },
  ]
  // The Warn session's two messages give the model, the agent and the times; the words are the board's (352, 359).
  const transcript = () => {
    const [user, assistant] = (messages(WARN_ID, 100) as { items: Item[] }).items
    const text = (id: string, messageID: string, value: string) => ({
      id,
      sessionID: SIM_ID,
      messageID,
      type: "text",
      text: value,
    })
    return [
      {
        info: { ...user!.info, id: "msg_2000_user", sessionID: SIM_ID },
        parts: [
          text(
            "prt_sim_user",
            "msg_2000_user",
            "Check Remote’s Sessions screen on iPhone. The Done tab looks empty even when sessions finished today.",
          ),
        ],
      },
      {
        info: { ...assistant!.info, id: "msg_2001_assistant", sessionID: SIM_ID, parentID: "msg_2000_user" },
        parts: [
          text(
            "prt_sim_answer",
            "msg_2001_assistant",
            "I’ll build Remote, open Sessions in the simulator and tap through the tabs.",
          ),
          ...(options.simulator
            ? simulatorParts(options.simulator, { sessionID: SIM_ID, messageID: "msg_2001_assistant" }, NOW)
            : []),
        ],
      },
    ]
  }
  return {
    ...scenario,
    sessionID: SIM_ID,
    mock: {
      ...scenario.mock,
      sessions,
      ...(options.simulator === "permission"
        ? { permissions: [...(scenario.mock.permissions as unknown[]), simulatorAsk(SIM_ID)] }
        : {}),
      // The checkout is clean on `main`: the Changes pane, brought forward on this session, lists no file either.
      vcsDiff: [],
      sessionStatus: {
        ...(scenario.mock.sessionStatus as Record<string, unknown>),
        // The Warn session rests on this board; the Simulator session is the one at work.
        [WARN_ID]: { type: "idle" },
        ...(options.status === "busy" ? { [SIM_ID]: { type: "busy" } } : {}),
      },
      pageMessages: (id, limit, before) => (id === SIM_ID ? { items: transcript() } : messages(id, limit, before)),
    },
    setup: async (page, baseURL) => {
      await scenario.setup?.(page, baseURL)
      if (options.simulator) await page.addInitScript(installFakeSimulator, await script(page, options.simulator, options.scale ?? 1))
      // Registered after header.ts's routes for the same addresses, so these answers win.
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      await page.route(/\/vcs(?:\?|$)/, (route) =>
        data(route) ? json(route, { branch: SIM_BRANCH, default_branch: SIM_BRANCH }) : route.fallback(),
      )
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route)
          ? json(route, {
              branches: [SIM_BRANCH, "scope-evidence", "codium", "hands"].map((name) => ({
                name,
                current: name === SIM_BRANCH,
              })),
            })
          : route.fallback(),
      )
    },
    paths: { ...scenario.paths, session: scenario.paths.session.replace(WARN_ID, SIM_ID) },
  }
}

const at = (time: string) => Date.parse(`2026-12-09T${time}.000Z`)
const APP = "Vector Remote"
const LOGS: Partial<Record<SimulatorBoardState, Omit<LogLine, "seq">[]>> = {
  driving: [
    { at: at("10:41:02"), level: "info", source: APP, text: "Loaded 3 sessions" },
    { at: at("10:41:05"), level: "warn", source: APP, text: "Sessions › Done: list is empty for today" },
    { at: at("10:41:06"), level: "error", source: APP, text: "TypeError: finishedAt is undefined" },
  ],
  building: [
    { at: at("10:40:02"), level: "info", source: "build", text: "Building Vector Remote for iPhone 17 Pro" },
  ],
  failed: [
    { at: at("10:40:19"), level: "info", source: "build", text: "Building Vector Remote for iPhone 17 Pro" },
    ...[48, 62].map((line) => ({
      at: at("10:40:21"),
      level: "error" as const,
      source: "build",
      text: `sessions.tsx(${line}): Property ‘finishedAt’ does not exist on type ‘Session’.`,
    })),
  ],
}

async function script(page: Page, state: SimulatorBoardState, scale: number): Promise<FakeSimulatorScript> {
  const open = state === "driving" || state === "control"
  const snapshot: Snapshot = {
    hub: false,
    devices: FAKE_DEVICES.map((item, index) => ({ ...item, state: index === 0 && state !== "off" ? "on" : "off" })),
    targets: state === "noapp" ? [] : FAKE_TARGETS,
    touch: "ready",
    orientation: "portrait",
    appearance: "dark",
    ...(open ? { app: { name: APP, bundleID: "ai.vectordev.remote" } } : {}),
    ...(state === "driving"
      ? // The board's touch, 233 and 114 on its 290 px wide screen, in the device's points.
        { lease: { sessionID: "", control: "agent", step: { verb: "tap", label: "Done", x: 323, y: 158 } } }
      : {}),
    ...(state === "control" ? { lease: { sessionID: "", control: "person" } } : {}),
    ...(state === "building" ? { build: { phase: "building", startedAt: NOW - 24_000, errors: 0 } } : {}),
    ...(state === "failed" ? { build: { phase: "failed", startedAt: NOW - 41_000, errors: 2 } } : {}),
  }
  return {
    snapshot,
    logs: (LOGS[state === "control" ? "driving" : state] ?? []).map((line, index) => ({ ...line, seq: index + 1 })),
    pictures: open ? { portrait: await samplePicture(page, scale) } : undefined,
  }
}

/** The board's sample app alone, without what the pane draws over a screen (the touch, the camera). */
async function samplePicture(page: Page, scale: number) {
  const tab = await page.context().newPage()
  const html = prepareBoard("Simulator", { state: "driving" }).page
  await tab.route("http://127.0.0.1:9/**", (route) =>
    route.request().url().endsWith("/support.js")
      ? route.fulfill({ contentType: "text/javascript", body: readFileSync(runtimePath(), "utf8") })
      : route.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
  )
  await tab.setViewportSize({ width: 1700, height: 1000 })
  await tab.goto("http://127.0.0.1:9/board")
  const screen = tab.locator(`[role="region"][aria-label="${APP} on iPhone 17 Pro"]`)
  await screen.waitFor()
  await tab.evaluate(() => document.fonts.ready)
  await screen.evaluate((node, scale) => {
    const screen = node as HTMLElement
    for (const child of Array.from(screen.children) as HTMLElement[])
      if (child.tagName === "SPAN" && child.style.bottom !== "6px") child.remove()
    screen.style.borderRadius = "0"
    screen.style.fontFamily = getComputedStyle(screen).fontFamily
    // Alone at the page's corner, and half a pixel off it: the pane is 655 px wide, so the board’s phone stands so too,
    // and its words with it.
    document.body.style.background = "#161519"
    screen.style.cssText += `;position:fixed;left:-0.5px;top:0;transform-origin:0 0;transform:scale(${scale})`
    document.body.replaceChildren(screen)
  }, scale)
  const [width, height] = [Math.round(290 * scale), Math.round(630 * scale)]
  const jpeg = await tab.screenshot({ type: "png", clip: { x: 0, y: 0, width, height }, animations: "disabled" })
  await tab.close()
  return { jpeg: jpeg.toString("base64"), width, height }
}

export default function scenario(options: Options = {}): Scenario {
  return withSimulator(withPanels(withHeader(baseScenario(options), options)), options)
}
