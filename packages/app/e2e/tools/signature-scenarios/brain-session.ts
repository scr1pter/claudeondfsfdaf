// Memory inside a session, as the Brain board draws it (tab=chat and tab=consent, U29B): what a reply used from memory
// and learned, the learned default it ran with, the ask before a file that shapes Vector's instructions, a document
// and a long pasted text in the message box, and the Codium helpers question. It wraps the docks scenario. The memory
// routes answer from here and are written down (`requests`), so a spec can see what a button asked of the engine.

import type { Page, Route } from "@playwright/test"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import type { MemoryEntry, MemorySettings } from "@vectordevai/sdk/v2/client"
import { NOW, projects, WARN_ID, type Scenario } from "./base"
import docks from "./session-docks"

const DAY = 86_400_000
const directory = projects[0]!.directory
const USER = "msg_1000_user"
const REPLY = "msg_1001_assistant"

export type LearnedKind = "both" | "typed" | "plan" | "kept" | "skill" | "personal"

type Options = NonNullable<Parameters<typeof docks>[0]> & {
  /** What the turn learned. Default: a suggested preference and a drafted skill, as on the board. */
  learned?: LearnedKind | false
  /** The turn used nothing from memory. */
  recall?: false
  /** No learned default shaped the reply. */
  workflow?: false
  /** The files Vector asks to change. */
  files?: string[]
  /** Someone else's session, opened from an invitation. */
  guest?: boolean
  /** The engine takes a while to answer a change. */
  slow?: boolean
  /** The turn was stopped before it said anything. */
  stopped?: boolean
  /** The engine refuses every change to memory. */
  refuse?: boolean
  /** The Codium account and the engine's helpers setting: the question opens by itself. */
  consent?: boolean
  /** Hold the question back until F10, so a state can set the page up first. */
  held?: boolean
  /** The message box starts with a PDF the engine counted, which a web build cannot ask for. */
  draft?: boolean
  /** The consent answer cannot be saved. */
  unsaved?: boolean
}

export type Request = { method: string; path: string; body?: unknown }

const entry = (input: Pick<MemoryEntry, "id" | "kind" | "text"> & Partial<MemoryEntry>): MemoryEntry => ({
  scope: "repository",
  origin: "agent",
  status: "active",
  pinned: false,
  paths: [],
  confidence: 0.8,
  uses: 1,
  stale: false,
  related: [],
  createdAt: NOW - DAY,
  updatedAt: NOW - DAY,
  ...input,
})

const skill = {
  name: "learned-typecheck-app",
  description: "Run the app typecheck after changing a shared type",
}

const entries = () => [
  entry({
    id: "m7k2qd",
    kind: "lesson",
    text: "Vectorscope findings carry an evidence state: checked, missing or stale",
  }),
  entry({ id: "m3x8wn", kind: "preference", text: "Keep the Changes panel layout as it is", pinned: true }),
  entry({
    id: "m9s4te",
    kind: "preference",
    text: "Use the words ‘Evidence may be stale’ for a finding checked against an older commit.",
    status: "proposed",
    hold: "suggested",
  }),
  entry({ id: "m4b6cz", kind: "decision", text: "Keep the note inside the review card" }),
  entry({ id: "m8r5yh", kind: "preference", text: "Keep explanations short", scope: "personal" }),
  entry({
    id: "s7n4qxd",
    kind: "skill",
    text: skill.description,
    status: "proposed",
    skill: {
      ...skill,
      triggers: ["typecheck"],
      steps: ["Run bun typecheck in packages/app"],
      commands: ["bun typecheck"],
      verified: { command: "bun typecheck", passes: 1 },
    } as unknown as NonNullable<MemoryEntry["skill"]>,
  }),
]

// Which entries came from which message: what the person typed is filed under the request, a plan card's answers under
// the reply that showed it.
const LEARNED: Record<LearnedKind, { messageID: string; entryIDs: string[] }[]> = {
  both: [{ messageID: USER, entryIDs: ["m9s4te", "s7n4qxd"] }],
  typed: [{ messageID: USER, entryIDs: ["m9s4te"] }],
  kept: [{ messageID: USER, entryIDs: ["m4b6cz"] }],
  plan: [{ messageID: REPLY, entryIDs: ["m4b6cz"] }],
  skill: [{ messageID: USER, entryIDs: ["s7n4qxd"] }],
  personal: [{ messageID: USER, entryIDs: ["m8r5yh"] }],
}

const plan = {
  id: "vector-100",
  name: "Max",
  left: 0.64,
  renewsAt: Date.parse("2027-12-01T12:00:00Z"),
  state: "active",
}

/** A document and a long pasted text, as a person brings them in: `window.__brainSession.file()` and `.paste()`. */
export const PASTED = [
  "# Plan card notes",
  ...Array.from(
    { length: 37 },
    (_, index) =>
      `Note ${index + 1} says how the card names the plan, what it includes and where the button leads the person who opened it next.`,
  ),
].join("\n")

const BEFORE = [
  "I’ll find where Vectorscope builds findings, then compare the commit each one was checked against with the head commit. The panel already gets both, so nothing new has to be read. A finding without a commit counts as missing evidence, and one checked against an older commit as stale.",
  "The findings are built in ai-review.ts and drawn in pull-requests.tsx.",
]

type Message = { info: Record<string, unknown> & { id: string }; parts: unknown[] }

export default function scenario(options: Options = {}): Scenario & { requests: Request[] } {
  const inner = docks({
    header: true,
    ...(options.files
      ? { ask: { permission: "prompt_source", patterns: options.files, always: ["*"], metadata: {} } }
      : {}),
    ...options,
  })
  const requests: Request[] = []
  let memory = entries()
  const settings: MemorySettings = {
    learning: true,
    repositoryDocs: true,
    keepOriginals: true,
    facets: { format: true, workflow: true, vocabulary: true, tooling: true, sources: true, style: true },
    modelLearner: "local-only",
    skills: "review",
    skillDrafter: "local-only",
    codiumHelpers: "ask",
    distillation: true,
    workflow: "apply",
    workflowExplore: false,
  }
  const messages = inner.mock.pageMessages
  const learned = options.learned === undefined ? LEARNED.both : options.learned ? LEARNED[options.learned] : []

  const reply = async (route: Route) => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    }
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    if (!["fetch", "xhr"].includes(request.resourceType())) return route.fallback()
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) })
    const path = url.pathname
    const body = request.postData() ? (request.postDataJSON() as Record<string, unknown>) : undefined
    // Memory is the owner's: a guest may not read it.
    if (options.guest) return send({ name: "ForbiddenError", data: { message: "No." } }, 403)
    if (request.method() !== "GET") {
      requests.push({ method: request.method(), path, ...(body ? { body } : {}) })
      if (options.refuse) return send({ name: "UnknownError", data: { message: "No." } }, 500)
    }
    if (path === "/memory/settings") {
      if (request.method() !== "GET" && !options.unsaved) Object.assign(settings, body)
      return send(settings)
    }
    if (path === "/memory/documents/text") return send({ document: { id: "d1", name: body?.name }, status: "queued" })
    if (path.startsWith("/memory/sessions/")) {
      const taught = new Set(learned.flatMap((item) => item.entryIDs))
      const kept = memory.filter((item) => !taught.has(item.id))
      const erased = memory.length - kept.length
      memory = kept
      return send(erased)
    }
    const found = memory.find((item) => path === `/memory/${item.id}` || path === `/memory/skills/${item.id}`)
    if (found && request.method() === "PATCH") {
      // As the engine does: a rejected entry is gone, and a second answer finds nothing.
      if (body?.action === "reject") memory = memory.filter((item) => item !== found)
      const status = body?.action === "undo" ? "archived" : "active"
      if (body?.action !== "reject") memory = memory.map((item) => (item === found ? { ...item, status } : item))
      if (options.slow) await new Promise((done) => setTimeout(done, 600))
    }
    if (found) return send({ entry: found, evidence: [] })
    // The Memory page has its own engine (brain.ts); here it only has to open.
    return send({ name: "NotFoundError", data: { message: "Not found" } }, 404)
  }

  // The address the app moves a session's old address to. That move draws the page a second time, which would close
  // what the first steps opened.
  const server = base64Encode(`http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`)
  return {
    ...inner,
    requests,
    paths: { ...inner.paths, session: `/server/${server}/session/${WARN_ID}` },
    storage: {
      ...inner.storage,
      ...(options.draft
        ? {
            // utils/persist.ts: the open session's draft.
            [`vector.workspace.${base64Encode(directory).slice(0, 12)}.${checksum(base64Encode(directory))}.dat:session:${WARN_ID}:prompt`]:
              JSON.stringify({
                prompt: [
                  { type: "text", content: "", start: 0, end: 0 },
                  {
                    type: "image",
                    id: "att_tiers",
                    filename: "Codium tiers v3.pdf",
                    mime: "application/pdf",
                    dataUrl: "data:application/pdf;base64,JVBERg==",
                    bytes: 2_048,
                    probe: { pages: 14, tokens: 6_000, suggest: "none" },
                  },
                ],
                cursor: 0,
              }),
          }
        : {}),
    },
    mock: {
      ...inner.mock,
      events: () => [
        ...(inner.mock.events?.() ?? []),
        ...learned.map((properties) => ({
          directory,
          payload: { type: "memory.learned", properties: { sessionID: WARN_ID, ...properties } },
        })),
      ],
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Message[]; cursor?: string }
        if (id !== WARN_ID) return page
        const items = page.items.map((item) => {
          if (item.info.id === USER)
            return {
              ...item,
              info: {
                ...item.info,
                summary: {
                  diffs: [
                    { file: "packages/app/src/features/pull-requests/ai-review.ts", additions: 84, deletions: 12 },
                    { file: "packages/app/src/features/pull-requests/pull-requests.tsx", additions: 41, deletions: 6 },
                  ],
                },
              },
              parts: [
                ...item.parts,
                ...(options.recall === false
                  ? []
                  : [
                      {
                        id: "prt_recall",
                        sessionID: WARN_ID,
                        messageID: USER,
                        type: "text",
                        synthetic: true,
                        text: "- [m7k2qd] lesson: evidence\n- [m3x8wn] preference: layout",
                        metadata: {
                          "vector.memory.recall": {
                            ids: ["m7k2qd", "m3x8wn"],
                            cards: [],
                            personal: [],
                            tokens: 214,
                            why: { m7k2qd: "meaning", m3x8wn: "pinned" },
                          },
                        },
                      },
                    ]),
              ],
            }
          if (item.info.id !== REPLY) return item
          return {
            info: {
              ...item.info,
              ...(options.workflow === false
                ? {}
                : {
                    workflow: {
                      effort: "default",
                      split: "solo",
                      source: "learned",
                      reason: "Passed as often in the last 20 runs, for less of your Codium.",
                    },
                  }),
            },
            parts: options.stopped
              ? []
              : [
                  // As high as the card of edited files on the board, which is the transcript's own (U13).
                  ...BEFORE.map((text, index) => ({
                    id: `prt_a_${index}`,
                    sessionID: WARN_ID,
                    messageID: REPLY,
                    type: "text",
                    text,
                  })),
                  {
                    id: "prt_reply",
                    sessionID: WARN_ID,
                    messageID: REPLY,
                    type: "text",
                    text: "Fixed: evidence older than the head commit now reads ‘Evidence may be stale’. Ready for your review: 6 files, +318 −32.",
                  },
                ],
          }
        })
        return { ...page, items }
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route((url) => /^\/memory(\/|$)/.test(url.pathname), reply)
      await bringIn(page)
      if (options.consent) await account(page, options.held === true)
    },
  }
}

/** Puts a file or a long text into the message box the way a paste does, on a call of the page's own. */
async function bringIn(page: Page) {
  await page.addInitScript((text) => {
    const paste = (fill: (data: DataTransfer) => void) => {
      const data = new DataTransfer()
      fill(data)
      const box = document.querySelector<HTMLElement>('[data-component="prompt-input"]')
      box?.focus()
      box?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
    }
    const file = (name = "Codium tiers v3.pdf", type = "application/pdf", bytes = 2_048) =>
      paste((data) => data.items.add(new File([new Uint8Array(bytes).fill(37)], name, { type })))
    const long = () => paste((data) => data.setData("text/plain", text))
    Object.assign(window, { __brainSession: { file, paste: long } })
    // The gate's steps are clicks and keys (signature-states/types.ts), so F8 and F9 do the two.
    window.addEventListener("keydown", (event) => {
      if (event.key === "F8") file()
      if (event.key === "F9") long()
    })
  }, PASTED)
}

/** A stand-in for the desktop's account bridge, which a web build does not have (as in account.ts). */
async function account(page: Page, held: boolean) {
  await page.addInitScript(
    ({ status, held }) => {
      const signedIn = { authenticated: true, pending: false, name: "You", email: "you@example.com" }
      const state = { held }
      const listeners = new Set<(status: unknown) => void>()
      window.addEventListener("keydown", (event) => {
        if (event.key !== "F10") return
        state.held = false
        listeners.forEach((listener) => listener(signedIn))
      })
      const bridge = {
        status: async () => signedIn,
        // The service is not on offer yet, so nothing is asked.
        codium: async () => (state.held ? { ...status, listed: [] } : status),
        onChange: (listener: (status: unknown) => void) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
      Object.defineProperty(Object.prototype, "vectorAccount", {
        configurable: true,
        get() {
          return this && this.platform === "web" && typeof this.openLink === "function" ? bridge : undefined
        },
        set(value) {
          Object.defineProperty(this, "vectorAccount", { configurable: true, enumerable: true, writable: true, value })
        },
      })
    },
    {
      held,
      status: {
        signedIn: true,
        enabled: true,
        access: true,
        purchased: { bought: false },
        empty: false,
        low: false,
        plan,
        listed: ["brain"],
      },
    },
  )
}
