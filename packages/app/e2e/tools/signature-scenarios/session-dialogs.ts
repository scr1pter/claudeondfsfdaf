// The session dialogs' data (U35), as the SessionTools board draws it in its `overlay` states: the messages the Fork
// dialog lists, the public copy, the GitHub account and its repositories, the servers, MCP and LSP rows of the status
// popover, a session with old public links, and a Vector Hands run held by another conversation. It wraps the sidebar
// scenario; the shared files stay as they are.
//
// Fakes only: the public copy, the push, the commit check and the delete are answered here and reach no real service.
// Each scenario keeps what the app sent in `window.__sessionDialogs`, for the specs to read back.

import type { Page, Route } from "@playwright/test"
import type { FakeComputerScript } from "../../../src/features/computer/fake-platform"
import { NOW, projects, WARN_ID, type Scenario } from "./base"
import sidebarScenario from "./sidebar"

export type Github = {
  /** `repos` and `empty` are signed in; `cli` has no Vector sign-in, so the GitHub CLI's own form shows. */
  state?: "repos" | "empty" | "signed-out" | "cli"
  /** What a push answers. Default: it works. */
  fails?: string
}

/** What a test does with GitLab's sign-in: `code` answers the oldest `start` that waits, `answer` the wait for a code. */
export type GitlabSignIn = {
  codes: ((code: string) => void)[]
  answers: ((outcome: { ok: boolean; login?: string; error?: string }) => void)[]
  cancelled: number
}

/** The desktop app's GitLab bridge, signed in or out. A push lands in `__sessionDialogs.pushed`. */
async function gitlab(page: Page, signedIn: boolean) {
  await page.addInitScript(
    ({ repos, signedIn }) => {
      const target = window as unknown as {
        api?: Record<string, unknown>
        __sessionDialogs?: { pushed: unknown[]; opened: unknown[] }
        __gitlab?: GitlabSignIn
      }
      const seen = (target.__sessionDialogs ??= { pushed: [], opened: [] })
      const asked: GitlabSignIn = (target.__gitlab = { codes: [], answers: [], cancelled: 0 })
      target.api = {
        ...target.api,
        gitlab: {
          repos: { list: async () => repos },
          pushOauth: async (value: unknown) => {
            seen.pushed.push(value)
            return { ok: true, url: "https://gitlab.com/you/vector", log: "$ git push" }
          },
          auth: {
            status: async () => ({ configured: true, authenticated: signedIn, login: signedIn ? "you" : undefined }),
            start: () =>
              new Promise((resolve) =>
                asked.codes.push((userCode) =>
                  resolve({ userCode, verificationUri: "https://gitlab.com/oauth/device", expiresIn: 900 }),
                ),
              ),
            complete: () => new Promise((resolve) => asked.answers.push(resolve)),
            cancel: async () => void (asked.cancelled += 1),
          },
        },
      }
    },
    {
      signedIn,
      repos: REPOS.map((repo, index) => ({
        id: index + 1,
        name: repo.name,
        pathWithNamespace: repo.fullName,
        private: repo.private,
        lastActivityAt: repo.pushedAt,
        webUrl: `https://gitlab.com/${repo.fullName}`,
        httpUrl: `https://gitlab.com/${repo.fullName}.git`,
      })),
    },
  )
}

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & {
  github?: Github
  gitlab?: boolean | "signed-out"
  /** Sentences of a commit message that repeat what Vector knows about the owner; `fails` cannot check. */
  repeats?: string[] | "fails"
  /** A public copy that already exists. */
  shared?: boolean
  /** The account agreed before to share its future sessions automatically. */
  automatic?: boolean
  /** A server from before a share could end at a message: it answers with the whole session. */
  wholeOnly?: boolean
  /** The conversation used the computer, so its screenshots can be shared too. */
  screenshots?: boolean
  /** Links an earlier release shared: deleting asks to save them first. */
  oldLinks?: string[]
  /** The Vector Hands run the Watch dialog shows, held by the "Recheck keyboard focus" conversation. */
  hands?: "working" | "paused" | "stopped"
  /** Paused after the computer was locked: the mouse and keyboard have to be checked before it goes on. */
  checkInput?: boolean
  /** The holder is the open conversation in place of another one. */
  own?: boolean
  mcp?: Record<string, { status: string; error?: string }>
  plugins?: string[]
  /** What the engine says about a plugin that did not start. */
  pluginError?: string
  /** Filled in by the scenario: the agent of the open conversation writes this, as one more message of its answer. */
  live?: {
    /** An engine error of no session, from the repository in this folder. */
    fail?: (directory: string, message: string) => void
    say?: (text: string, id?: string) => void
    /** An undo, made in another window, takes back this message and what follows it. */
    undo?: (id: string) => void
  }
  /** The last message runs over many screens, with this word on its first and its last line only. */
  long?: string
  /** The server hands out the newest question and answer first, the ones before them when asked. */
  older?: boolean
  /** An undo took back this message and what follows it. */
  undone?: string
}

const open = projects[0]!
const at = (time: string) => Date.parse(`2026-12-08T${time}:00.000Z`)
export const SHARE_URL = "https://vectordev.ai/s/7f3c9a2e5b1d4f60a8c2e9b7d1f4a6c3"
export const OLD_LINKS = ["https://vectordev.ai/s/k3Qm8ZtRw2", "https://vectordev.ai/s/Hw2pX9cN4v"]
export const KNOWN = "I review every change with Vectorscope before merging."
export const RECHECK_ID = "ses_recheck"
export const RECHECK_TITLE = "Recheck keyboard focus across menu reads"

/** The three messages the Fork dialog lists. The first is the base transcript's own, at the board's time. */
const ASKED = [
  { time: "11:42", text: undefined },
  { time: "11:58", text: "Run the full app test suite and fix what fails." },
  { time: "12:06", text: "Also treat a finding with no timestamp as missing evidence." },
] as const
const ANSWERS = [
  undefined,
  "Every test passes. I fixed two that still expected the old evidence label.",
  "A finding with no timestamp now counts as missing evidence.",
]

const tall = (first: string, word: string) =>
  [`${first} ${word}`, ...Array.from({ length: 160 }, (_, index) => `Line ${index + 1}`), word].join("\n")

type Item = { info: Record<string, unknown>; parts: Record<string, unknown>[] }

function transcript(items: Item[], long?: string): Item[] {
  const [user, reply] = items
  if (!user || !reply) return items
  return ASKED.flatMap((asked, index) => {
    const userID = index ? `msg_10${index}0_user` : String(user.info.id)
    const replyID = index ? `msg_10${index}1_assistant` : String(reply.info.id)
    const time = at(asked.time)
    const text = (id: string, messageID: string, value: string) => ({
      id: `prt_${id}`,
      sessionID: WARN_ID,
      messageID,
      type: "text",
      text: value,
    })
    return [
      {
        info: { ...user.info, id: userID, time: { created: time } },
        parts: asked.text
          ? [text(`t${index}_user`, userID, long && index === ASKED.length - 1 ? tall(asked.text, long) : asked.text)]
          : user.parts,
      },
      {
        info: { ...reply.info, id: replyID, parentID: userID, time: { created: time + 500, completed: time + 60_000 } },
        parts: ANSWERS[index] ? [text(`t${index}_reply`, replyID, ANSWERS[index])] : reply.parts,
      },
    ]
  })
}

/** What the server would publish: 14 messages, the transcript's own six among them. */
const OWN: Record<number, string> = {
  0: "msg_1000_user",
  7: "msg_1001_assistant",
  8: "msg_1010_user",
  9: "msg_1011_assistant",
  12: "msg_1020_user",
  13: "msg_1021_assistant",
}
export const archive = {
  version: 1,
  engine: "v1",
  title: "Warn on review model evidence",
  messages: Array.from({ length: 14 }, (_, index) => ({
    id: OWN[index] ?? `msg_${index}`,
    role: index === 0 || index === 8 || index === 12 ? "user" : "assistant",
    createdAt: at(index < 8 ? "11:42" : index < 12 ? "11:58" : "12:06"),
    parts: [{ type: "text", text: `Message ${index + 1}` }],
  })),
}

/** The engine's answer for a share that ends at a message: everything up to it, then the notice. */
function archiveUntil(id: string) {
  const index = archive.messages.findIndex((message) => message.id === id)
  const held =
    index < 0
      ? [
          ...archive.messages,
          { id, role: "assistant", createdAt: at("12:06"), parts: [{ type: "text", text: "Written since." }] },
        ]
      : archive.messages.slice(0, index + 1)
  return {
    ...archive,
    messages: [
      ...held,
      {
        id: "share-end",
        role: "notice",
        createdAt: at("12:06"),
        parts: [{ type: "text", text: "This shared session ends here." }],
      },
    ],
  }
}

const hours = (count: number) => new Date(NOW - count * 3_600_000).toISOString()
const repository = (name: string, when: number, secret = false) => ({
  owner: "you",
  name,
  fullName: `you/${name}`,
  private: secret,
  pushedAt: hours(when),
  htmlUrl: `https://github.com/you/${name}`,
  canPush: true,
})
export const REPOS = [repository("vector", 2), repository("vectordev.ai", 72), repository("vector-hands", 120, true)]

// The board draws each step's screenshot with plain boxes; this is the same markup as a picture.
const box = (style: string) => `<div style="${style}"></div>`
const bar = (width: string, height: number, color: string) =>
  box(`height:${height}px;width:${width};border-radius:${height > 2 ? 2 : 1}px;background:${color}`)
const picture = (width: number, height: number, body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="position:relative;width:${width}px;height:${height}px;background:#1A191E">${body}</div></foreignObject></svg>`,
  )}`
const step = (focus: boolean) =>
  picture(
    94,
    58,
    `<div style="position:absolute;left:0;top:0;bottom:0;width:24px;padding:5px 4px;box-sizing:border-box;display:flex;flex-direction:column;gap:4px;background:#222127">${["80%", "60%", "70%"].map((width) => bar(width, 2, "rgba(255,255,255,0.14)")).join("")}</div>` +
      `<div style="position:absolute;left:30px;right:6px;top:6px;display:flex;flex-direction:column;gap:4px">${bar("50%", 4, "rgba(236,235,239,0.45)")}${bar("auto", 8, "rgba(255,255,255,0.05)")}${box(
        `height:8px;border-radius:2px;background:${focus ? "rgba(182,159,247,0.12);box-shadow:0 0 0 1px #B69FF7" : "rgba(255,255,255,0.05)"}`,
      )}${bar("auto", 8, "rgba(255,255,255,0.05)")}</div>`,
  )

const HANDS_START = NOW - 108_000
/** The run's calls, with where each clicked in the 94 x 58 picture. */
const CALLS = [
  { after: 2, action: "open_app", focus: false, intent: "Brought its window to the front" },
  {
    after: 9,
    action: "click",
    target: "Settings",
    focus: false,
    point: { x: 12, y: 48 },
    intent: "Gear at the bottom of the sidebar",
  },
  {
    after: 15,
    action: "click",
    target: "Default models",
    focus: false,
    point: { x: 14, y: 20 },
    intent: "Settings navigation",
  },
  { after: 41, action: "key", focus: true, intent: "Focus moved down the model rows" },
] as const

function hands(sessionID: string, phase: NonNullable<Options["hands"]>): Item[] {
  const userID = "msg_2000_user"
  const replyID = "msg_2001_assistant"
  const model = { providerID: "vector-plan", modelID: "vector/codium-auto" }
  const part = (id: string, rest: Record<string, unknown>) => ({
    id: `prt_h_${id}`,
    sessionID,
    messageID: replyID,
    ...rest,
  })
  const file = (id: string, focus: boolean) => ({
    id: `prt_h_${id}_image`,
    sessionID,
    messageID: replyID,
    type: "file",
    mime: "image/svg+xml",
    url: step(focus),
  })
  const live = phase === "working"
  return [
    {
      info: { id: userID, sessionID, role: "user", time: { created: HANDS_START - 1_000 }, agent: "build", model },
      parts: [
        { id: "prt_h_user", sessionID, messageID: userID, type: "text", text: "Recheck keyboard focus in Settings." },
      ],
    },
    {
      info: {
        id: replyID,
        sessionID,
        role: "assistant",
        time: { created: HANDS_START - 500, ...(live ? {} : { completed: NOW }) },
        parentID: userID,
        ...model,
        mode: "build",
        agent: "build",
        path: { cwd: open.directory, root: open.directory },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [
        ...CALLS.map((call, index) =>
          part(`call${index}`, {
            type: "tool",
            callID: `call_h_${index}`,
            tool: "computer",
            state: {
              status: "completed",
              input:
                call.action === "key"
                  ? { actions: Array.from({ length: 4 }, () => ({ action: "key", keys: "Tab" })) }
                  : { action: call.action },
              output: "",
              title: "Computer",
              metadata: {
                action: call.action,
                app: { name: "Vector Dev", key: "dev.vector.dev" },
                intent: call.intent,
                ...("target" in call ? { target: { name: call.target } } : {}),
                ...("point" in call ? { point: call.point, frame: { width: 94, height: 58 } } : {}),
                ...(call.action === "key" ? { executed: 4 } : {}),
              },
              time: { start: HANDS_START + call.after * 1000, end: HANDS_START + call.after * 1000 + 500 },
              attachments: [file(`call${index}`, call.focus)],
            },
          }),
        ),
        part("call0_note", {
          type: "text",
          text: "Checking that focus moves through every row in Default models.",
          time: { start: HANDS_START + 3_000, end: HANDS_START + 4_000 },
        }),
        ...(live
          ? [
              part("running", {
                type: "tool",
                callID: "call_h_running",
                tool: "computer",
                state: {
                  status: "running",
                  input: { action: "key" },
                  title: "Computer",
                  metadata: {
                    action: "key",
                    app: { name: "Vector Dev", key: "dev.vector.dev" },
                    keys: "Tab",
                    intent: "Focus is on Review model",
                  },
                  time: { start: NOW - 2_000 },
                },
              }),
            ]
          : []),
      ],
    },
  ]
}

const computer = (
  phase: NonNullable<Options["hands"]>,
  sessionID: string,
  title: string,
  checkInput?: boolean,
): FakeComputerScript => ({
  prefs: { enabled: true, consentedAt: 1 },
  state: {
    phase,
    backend: "local-macos",
    mode: "foreground",
    holder: { sessionID, directory: open.directory, title, startedAt: HANDS_START, actions: 9 },
    apps: [{ key: "dev.vector.dev", name: "Vector Dev" }],
    step: "Pressing Tab through Settings › Default models in Vector Dev",
    ...(phase === "paused" ? { pause: checkInput ? ("locked" as const) : ("button" as const) } : {}),
    ...(checkInput ? { problem: "input_check" as const } : {}),
  },
})

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    },
    body: JSON.stringify(body),
  })
const data = (route: Route) => ["fetch", "xhr"].includes(route.request().resourceType())
const reads = (route: Route) => data(route) && route.request().method() === "GET"

/** The desktop app's GitHub bridge, in the page. `window.__sessionDialogs.pushed` keeps what a push was given. */
async function github(page: Page, options: Github) {
  await page.addInitScript(
    (input) => {
      const target = window as unknown as {
        api?: Record<string, unknown>
        __sessionDialogs?: { pushed: unknown[]; opened: unknown[] }
      }
      const seen = (target.__sessionDialogs ??= { pushed: [], opened: [] })
      const auth = {
        configured: input.state !== "cli",
        authenticated: input.state === "repos" || input.state === "empty",
        login: "you",
      }
      const push = async (value: { repo?: { owner: string; name: string }; createNew?: { name: string } }) => {
        seen.pushed.push(value)
        if (input.fails) return { ok: false, error: input.fails, log: "$ git push\nremote: denied" }
        const name = value.repo?.name ?? value.createNew?.name ?? "vector"
        return {
          ok: true,
          url: `https://github.com/you/${name}`,
          log: '$ git add -A\n$ git commit -m "Warn on stale review evidence"\n$ git push',
        }
      }
      target.api = {
        ...target.api,
        github: {
          detect: async () => ({ ghInstalled: true, authenticated: true, login: "you", detail: "" }),
          publish: push,
          pushOauth: push,
          repos: { list: async () => input.repos, create: async () => input.repos[0] },
          auth: {
            status: async () => ({ ...auth }),
            start: async () => ({
              userCode: "WDJB-MJHT",
              verificationUri: "https://github.com/login/device",
              expiresIn: 900,
            }),
            openVerification: async () => void seen.opened.push("github.com/login/device"),
            complete: () =>
              new Promise((done) => {
                addEventListener("test:github-approved", () => done({ ok: true, login: "you" }), { once: true })
              }),
            cancel: async () => undefined,
            logout: async () => void (auth.authenticated = false),
          },
        },
      }
    },
    { ...options, state: options.state ?? "repos", repos: options.state === "empty" ? [] : REPOS },
  )
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario({ ...options, header: true })
  const holder = options.own ? WARN_ID : RECHECK_ID
  const messages = inner.mock.pageMessages
  // On the row itself: the session lists the sidebar scenario answers with hold the same one.
  if (options.undone)
    Object.assign(inner.mock.sessions.find((row) => row.id === WARN_ID)!, { revert: { messageID: options.undone } })
  // Engine events, each said once: a reconnecting stream does not repeat them.
  const failed = (directory: string, message: string) => ({
    directory,
    payload: {
      id: `evt_plugin_${directory}`,
      type: "session.error",
      properties: { error: { name: "UnknownError", data: { message } } },
    },
  })
  const events: unknown[] = options.pluginError ? [failed(open.directory, options.pluginError)] : []
  if (options.live) options.live.fail = (directory, message) => events.push(failed(directory, message))
  let last: Item | undefined
  if (options.live)
    options.live.undo = (id) => {
      const row = inner.mock.sessions.find((item) => item.id === WARN_ID)
      events.push({
        directory: open.directory,
        payload: {
          id: `evt_undo_${id}`,
          type: "session.updated",
          properties: { sessionID: WARN_ID, info: { ...row, revert: { messageID: id } } },
        },
      })
    }
  if (options.live)
    options.live.say = (text, id = "msg_1099_assistant") => {
      const event = (type: string, properties: Record<string, unknown>) => ({
        directory: open.directory,
        payload: {
          id: `evt_live_${type}_${id}_${text.length}`,
          type,
          properties: { sessionID: WARN_ID, ...properties },
        },
      })
      events.push(
        event("message.updated", { info: { ...last?.info, id, time: { created: NOW } } }),
        event("message.part.updated", {
          time: NOW,
          part: { id: `prt_${id}`, sessionID: WARN_ID, messageID: id, type: "text", text },
        }),
      )
    }
  let agreed = !!options.automatic
  let share = options.shared
    ? {
        id: "7f3c9a2e5b1d4f60a8c2e9b7d1f4a6c3",
        url: SHARE_URL,
        expiresAt: NOW + 7 * 86_400_000,
        updatedAt: NOW,
        revision: 1,
        updates: false,
      }
    : undefined
  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessionStatus:
        options.hands && options.hands !== "stopped"
          ? { ...(inner.mock.sessionStatus as object), [holder]: { type: "busy" } }
          : inner.mock.sessionStatus,
      mcpStatus: options.mcp ?? { filesystem: { status: "connected" }, docs: { status: "needs_auth" } },
      ...(options.pluginError || options.live ? { events: () => events.splice(0), eventRetry: 50 } : {}),
      ...(options.plugins ? { directoryConfig: { plugin: options.plugins } } : {}),
      pageMessages: (id, limit, before) => {
        if (options.hands && id === holder) return { items: hands(holder, options.hands) }
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== WARN_ID) return page
        const items = transcript(page.items, options.long)
        last = items.at(-1)
        if (options.older && !before) return { items: items.slice(-2), cursor: String(items.at(-2)?.info.id) }
        if (options.older) return { items: items.slice(0, -2) }
        return { ...page, items }
      },
    },
    storage: {
      ...inner.storage,
      // Vector's own server is the default, as after "Set as default".
      "vector.settings.dat:defaultServerUrl": "http://127.0.0.1:4096",
      // A second server the user added, which does not answer.
      "vector.global.dat:server": JSON.stringify({
        ...JSON.parse(inner.storage["vector.global.dat:server"] ?? "{}"),
        list: [{ type: "http", displayName: "build-box", http: { url: "https://build-box.example" } }],
      }),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.addInitScript(() => {
        const target = window as unknown as { __sessionDialogs?: { pushed: unknown[]; opened: unknown[] } }
        target.__sessionDialogs ??= { pushed: [], opened: [] }
      })
      if (options.github) await github(page, options.github)
      if (options.gitlab) await gitlab(page, options.gitlab !== "signed-out")
      // The second server does not answer, and no request leaves for it.
      await page.route("https://build-box.example/**", (route) => route.abort())
      if (options.hands)
        await page.addInitScript(
          (computer) => {
            const target = window as Window & { __vectorE2E?: Record<string, unknown> }
            target.__vectorE2E = { ...target.__vectorE2E, computer }
          },
          computer(
            options.hands,
            holder,
            options.own ? "Warn on review model evidence" : RECHECK_TITLE,
            options.checkInput,
          ),
        )
      await page.route(/\/lsp(?:\?|$)/, (route) =>
        reads(route)
          ? json(
              route,
              ["typescript", "json"].map((id) => ({ id, name: id, root: open.directory, status: "connected" })),
            )
          : route.fallback(),
      )
      await page.route(new RegExp(`/session/${WARN_ID}/share/preview(?:\\?|$)`), (route) => {
        if (!data(route)) return route.fallback()
        const until = new URL(route.request().url()).searchParams.get("untilMessageID")
        const copy = until && !options.wholeOnly ? archiveUntil(until) : archive
        const step = { type: "tool", name: "computer", callID: "call_1", status: "completed", input: "{}", output: "" }
        return json(route, {
          ...copy,
          messages: copy.messages.map((message, index) =>
            options.screenshots && index === 1 ? { ...message, parts: [...message.parts, step] } : message,
          ),
        })
      })
      await page.route(new RegExp(`/session/${WARN_ID}/share/automatic(?:\\?|$)`), (route) => {
        if (!data(route)) return route.fallback()
        if (route.request().method() === "DELETE") agreed = false
        return json(route, { agreed })
      })
      const session = inner.mock.sessions.find((row) => row.id === WARN_ID)
      await page.route(new RegExp(`/session/${WARN_ID}/share(?:\\?|$)`), (route) => {
        if (!data(route)) return route.fallback()
        const method = route.request().method()
        if (method === "DELETE") share = undefined
        if (method === "POST") {
          const sent = route.request().postDataJSON() as {
            expiresAt: number
            consent: { updates: boolean }
            remember: boolean
          }
          if (sent.remember) agreed = true
          share = {
            id: "7f3c9a2e5b1d4f60a8c2e9b7d1f4a6c3",
            url: SHARE_URL,
            expiresAt: sent.expiresAt,
            updatedAt: NOW,
            revision: 1,
            updates: sent.consent.updates,
          }
          return json(route, share)
        }
        return json(route, method === "DELETE" ? { ...session, share: undefined } : session)
      })
      await page.route(new RegExp(`/session/${WARN_ID}(?:\\?|$)`), (route) => {
        if (!data(route)) return route.fallback()
        const method = route.request().method()
        if (method === "GET") return json(route, { ...session, ...(share ? { share } : {}) })
        if (method !== "DELETE") return route.fallback()
        const acknowledged = new URL(route.request().url()).searchParams.get("acknowledgePublicShares") === "true"
        if (options.oldLinks && !acknowledged)
          return json(
            route,
            { _tag: "PublicShareRemovalError", links: options.oldLinks, message: "Shared with an earlier release." },
            409,
          )
        return json(route, true)
      })
      await page.route(/\/memory\/posting-check(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        if (options.repeats === "fails") return json(route, { message: "Not now" }, 500)
        const text = (route.request().postDataJSON() as { parts: string[] }).parts.join("\n")
        const dropped = (options.repeats ?? []).filter((sentence) => text.includes(sentence))
        return json(route, {
          status: dropped.length ? "dropped" : "clean",
          parts: [text],
          dropped: dropped.map((sentence) => ({ part: 0, text: sentence })),
        })
      })
    },
  }
}
