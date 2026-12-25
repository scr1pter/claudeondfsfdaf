// The Commands board's session (Commands.dc.html 430 to 460) on top of the header, panel and tree samples: "Put the
// Codium bugs in a note" in the vector project, on `main`, with its first prompt and answer. With `run` the person has
// sent the message with the Hands pill and the agent is using Notes. Computer use is always the fake platform
// (features/computer/fake-platform.ts), which records what it is asked and never touches a real app.
// The other scenario files stay as they are; this one wraps them.

import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import type { FakeComputerScript } from "../../../src/features/computer/fake-platform"
import type { ComputerTestWindow } from "../../utils/fake-computer"
import baseScenario, { minutes, NOW, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"
import { withPanels } from "./panels"
import { withSidebar } from "./sidebar"
import { SIM_ID } from "./simulator"

export const NOTES_ID = "ses_notes"
export const NOTES_TITLE = "Put the Codium bugs in a note"
export const NOTES_DRAFT = "put the five Codium bugs into a new note in Notes"

export type HandsOptions = ScenarioOptions & {
  /** The message with the pill is sent and the agent works in Notes: on the screen, or behind the person's windows. */
  run?: "screen" | "alongside" | "paused" | "stopped"
  /** The chosen model cannot see pictures, and the engine refused a step of the run for it. */
  blind?: boolean
  /** Computer use is set up (consented, granted, on). Default: only while `run` is set. */
  ready?: boolean
  /** The permissions read as granted, with or without consent. */
  granted?: boolean
  computer?: FakeComputerScript
}

type Item = { info: Record<string, unknown>; parts: unknown[] }

const NOTES = { key: "app:macos:com.apple.Notes", name: "Notes" }
const STARTED = NOW - 108_000

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export const permissions = (status: "granted" | "denied"): Computer.PermissionsView => ({
  rows: (["screen", "accessibility"] as const).map((id) => ({
    id,
    status,
    pane: `x-apple.systempreferences:com.apple.preference.security?Privacy_${id === "screen" ? "ScreenCapture" : "Accessibility"}`,
  })),
  canReset: false,
  adhoc: false,
  helperStart: "ok",
  vectorHoldsGrant: { screen: false, accessibility: false },
})

/** What desktop main publishes while the run is in the given state. */
export function computerState(run: NonNullable<HandsOptions["run"]>): Computer.ComputerState {
  const background = run === "alongside"
  return {
    phase: run === "paused" ? "paused" : run === "stopped" ? "stopped" : "working",
    ...(run === "paused" ? { pause: "input" as const } : {}),
    backend: "local-macos",
    mode: background ? "background" : "foreground",
    holder: {
      sessionID: NOTES_ID as never,
      directory: projects[0]!.directory as never,
      title: NOTES_TITLE,
      startedAt: STARTED,
      actions: 9,
    },
    apps: [{ key: NOTES.key as never, name: NOTES.name }],
    // The board's words. Desktop main builds this line itself and never names a document: "Typing in Notes".
    step: "Typing in Codium bugs · Notes",
    queue: [],
    escStops: run === "screen",
    stopChord: Hands.STOP_CHORD.darwin,
    lease: 1,
    reduceMotion: true,
  }
}

// The board's picture of Notes (456): a list at the left, a heading and three lines at the right, 96 x 60.
const shot = `data:image/svg+xml;base64,${btoa(
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="94" height="58" viewBox="0 0 94 58">`,
    `<rect width="94" height="58" fill="#1E1D22"/><rect width="28" height="58" fill="#1A191E"/>`,
    `<rect x="27" width="1" height="58" fill="#fff" fill-opacity=".06"/>`,
    `<rect x="4" y="6" width="20" height="6" rx="2" fill="#B69FF7" fill-opacity=".3"/>`,
    `<rect x="4" y="16" width="14" height="4" rx="2" fill="#fff" fill-opacity=".1"/>`,
    `<rect x="4" y="24" width="12" height="4" rx="2" fill="#fff" fill-opacity=".1"/>`,
    `<rect x="36" y="8" width="25" height="5" rx="2" fill="#ECEBEF" fill-opacity=".55"/>`,
    `<rect x="36" y="17" width="41" height="3" rx="1.5" fill="#fff" fill-opacity=".16"/>`,
    `<rect x="36" y="24" width="35" height="3" rx="1.5" fill="#fff" fill-opacity=".16"/>`,
    `<rect x="36" y="31" width="38" height="3" rx="1.5" fill="#fff" fill-opacity=".16"/></svg>`,
  ].join(""),
)}`

/** Adds the Commands board's session to a scenario built on header.ts and panels.ts. */
export function withHands(scenario: Scenario, options: HandsOptions = {}): Scenario {
  const open = projects[0]!
  const run = options.run
  const busy = !!run && run !== "stopped"
  const messages = scenario.mock.pageMessages
  const sessions = [
    ...scenario.mock.sessions,
    {
      id: NOTES_ID,
      slug: "notes",
      projectID: open.id,
      directory: open.directory,
      title: NOTES_TITLE,
      version: "dev",
      codiumSteps: 1,
      unpricedSteps: 1,
      tokensOwnOnly: true,
      subagentTokensOwnOnly: true,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: minutes(2), updated: minutes(run ? 2 : 1) },
    },
  ]
  const transcript = () => {
    const [user, assistant] = (messages(WARN_ID, 100) as { items: Item[] }).items
    const text = (id: string, messageID: string, value: string, extra: object = {}) => ({
      id,
      sessionID: NOTES_ID,
      messageID,
      type: "text",
      text: value,
      ...extra,
    })
    const at = (time: number, end?: number) => ({ created: time, ...(end ? { completed: end } : {}) })
    // The board's context ring reads 18%.
    const tokens = { input: 35_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } }
    const call = (id: string, action: string, count: number, meta: object, state: "done" | "running" | "stopped") => ({
      id,
      sessionID: NOTES_ID,
      messageID: "msg_3003_assistant",
      type: "tool",
      tool: Hands.ID,
      callID: `call_${id}`,
      state: {
        input: { actions: Array.from({ length: count }, () => ({ action })) },
        status: state === "running" ? "running" : "completed",
        metadata: { action, app: NOTES, ...meta, ...(state === "stopped" ? { code: "stopped" } : {}) },
        ...(state === "running"
          ? { time: { start: STARTED + 60_000 } }
          : {
              title: "",
              output: "",
              time: { start: STARTED, end: state === "stopped" ? NOW : STARTED + 50_000 },
              attachments:
                state === "stopped"
                  ? []
                  : [
                      {
                        id: `file_${id}`,
                        sessionID: NOTES_ID,
                        messageID: "msg_3003_assistant",
                        type: "file",
                        mime: "image/svg+xml",
                        url: shot,
                      },
                    ],
            }),
      },
    })
    const first = [
      {
        info: { ...user!.info, id: "msg_3000_user", sessionID: NOTES_ID, time: at(minutes(3)) },
        parts: [
          text(
            "prt_notes_user",
            "msg_3000_user",
            "Put the five Codium bugs from today’s review into a new note called “Codium bugs” in Notes.",
          ),
        ],
      },
      {
        info: {
          ...assistant!.info,
          id: "msg_3001_assistant",
          sessionID: NOTES_ID,
          parentID: "msg_3000_user",
          time: at(minutes(3) + 500, minutes(3) + 4_000),
          tokens,
        },
        parts: [
          text(
            "prt_notes_answer",
            "msg_3001_assistant",
            "I can’t use your apps yet. Type /computer and I’ll do it in Notes, or I can write the list here.",
          ),
        ],
      },
    ]
    if (!run) return first
    const message = `@${Hands.MENTION} ${NOTES_DRAFT}`
    return [
      ...first,
      {
        info: { ...user!.info, id: "msg_3002_user", sessionID: NOTES_ID, time: at(STARTED - 500) },
        parts: [
          text("prt_notes_ask", "msg_3002_user", message),
          text("prt_notes_mark", "msg_3002_user", "", {
            synthetic: true,
            metadata: { [Hands.MARKER]: { kind: "feature" } },
          }),
        ],
      },
      {
        info: {
          ...assistant!.info,
          id: "msg_3003_assistant",
          sessionID: NOTES_ID,
          parentID: "msg_3002_user",
          time: at(STARTED, busy ? undefined : NOW),
          tokens,
        },
        parts: [
          text(
            "prt_notes_0",
            "msg_3003_assistant",
            "I’ll open Notes, make a note called “Codium bugs” and add the five bugs as a list.",
          ),
          call("prt_notes_1", "click", 4, {}, "done"),
          call("prt_notes_2", "type", 5, {}, "done"),
          ...(options.blind
            ? [
                call(
                  "prt_notes_blind",
                  "scroll",
                  1,
                  { code: "unsupported_action", executed: 0, needs: "vision" },
                  "done",
                ),
              ]
            : []),
          call("prt_notes_3", "type", 1, {}, busy ? "running" : "stopped"),
        ],
      },
    ]
  }
  // Every model on the board sees pictures, so the composer has no note about reading app controls instead.
  const provider = scenario.mock.provider as {
    all: { models: Record<string, object> }[]
    connected: string[]
    default: Record<string, string>
  }
  const seeing = {
    ...provider,
    all: provider.all.map((item) => ({
      ...item,
      models: Object.fromEntries(
        Object.entries(item.models).map(([id, model]) => [
          id,
          { ...model, modalities: { input: options.blind ? ["text"] : ["text", "image"] } },
        ]),
      ),
    })),
  }
  const ready = options.ready ?? !!run
  const computer: FakeComputerScript = {
    prefs: ready ? { enabled: true, consentedAt: 1 } : {},
    permissions: permissions(ready || options.granted ? "granted" : "denied"),
    apps: [{ ...NOTES, running: true }],
    ...(run ? { state: computerState(run) } : {}),
    ...options.computer,
  }
  return {
    ...scenario,
    sessionID: NOTES_ID,
    mock: {
      ...scenario.mock,
      sessions,
      provider: seeing,
      vcsDiff: [],
      sessionStatus: {
        ...(scenario.mock.sessionStatus as Record<string, unknown>),
        [WARN_ID]: { type: "idle" },
        ...(busy ? { [NOTES_ID]: { type: "busy" } } : {}),
      },
      pageMessages: (id, limit, before) => (id === NOTES_ID ? { items: transcript() } : messages(id, limit, before)),
    },
    setup: async (page, baseURL) => {
      await scenario.setup?.(page, baseURL)
      await page.addInitScript((script) => {
        const target = window as ComputerTestWindow
        target.__vectorE2E = { ...target.__vectorE2E, computer: script }
      }, computer)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      // The "@" list asks for files; the board's draft names none.
      await page.route(/\/find\/file(?:\?|$)/, (route) => (data(route) ? json(route, []) : route.fallback()))
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route)
          ? json(route, { branches: ["main", "codium", "hands"].map((name) => ({ name, current: name === "main" })) })
          : route.fallback(),
      )
    },
    paths: { ...scenario.paths, session: `/${base64Encode(open.directory)}/session/${NOTES_ID}` },
  }
}

export default function scenario(options: HandsOptions = {}): Scenario {
  const inner = withHands(withPanels(withHeader(baseScenario(options), options)), options)
  // Live lists the open session right after what needs the person, before the other work.
  return withSidebar(inner, {
    ...options,
    started: { [NOTES_ID]: options.run ? 200 : 1 },
    without: [SIM_ID],
  })
}
