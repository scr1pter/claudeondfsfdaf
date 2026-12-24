// A session whose context can be read (U34A), as the SessionTools board draws it in view=context: 14 messages, 76,000
// of the model's 200,000 tokens in use, and parts whose sizes give the board's shares (system and tools 9%, memory 4%,
// conversation 15%, files read 7%, tool output 3%). It wraps the sidebar scenario; the other files stay as they are.
// The long texts are parts the transcript does not print, so the chat beside the pane stays short.

import type { Route } from "@playwright/test"
import type { SessionContext } from "@vectordevai/sdk/v2/client"
import { base64Encode } from "@vectordevai/core/util/encode"
import { RECALL } from "@vectordevai/session-ui/knowledge-citations"
import { minutes, projects, WARN_ID, type Scenario } from "./base"
import sidebarScenario from "./sidebar"

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & {
  /** How many of the 14 messages the session has. 0: nothing was said yet. */
  messages?: number
  /**
   * Only the newest two messages come first, as from a real server, and the rest when the chat asks for them. The last
   * reply is long, so the chat is full and does not ask on its own.
   */
  paged?: boolean
  /**
   * The model is one the person connected themselves, with a price; `unlimited` lists no context size, `large` has
   * 1,000,000 tokens, `wide` and `tiered` have 400,000, `tiered` with a higher price past 200,000, and `removed` is no
   * longer in the list of models.
   */
  own?: "limited" | "unlimited" | "large" | "wide" | "tiered" | "removed"
  /** The conversation was compacted this many minutes ago and nothing was sent since; with `status: "busy"` it still is. */
  compacted?: number
  /** With `compacted`: what came after it. A prompt no reply has answered yet, with a reply of 30,000 tokens or none
   * said, or a command the person ran themselves. */
  after?: "prompt" | "reply" | "unsized" | "shell"
  /** The configuration's own word on auto-compact. */
  compaction?: { auto?: boolean; max_context?: number; reserved?: number }
  /** The session's title. */
  title?: string
  /** The latest request's own system prompt. */
  system?: string
  /** The latest reply's tokens, in place of the 76,000. 0: no reply says its size. */
  tokens?: number
  /**
   * The engine measures the context itself, as today's does; without this it is an older one. The numbers are not those
   * the messages give, so that it shows which of the two is on screen.
   */
  measured?: Partial<SessionContext>
  /** The person went back to this message, by its place: it and what follows are undone. */
  undone?: number
}

const directory = projects[0]!.directory
const TOKENS = 76_000
export const OWN = { providerID: "openrouter", modelID: "glm-5-air", name: "GLM 5 Air" }

export const CHILD_ROUTE = `/${base64Encode(directory)}/session/ses_swarm2`
export const GONE_ID = "ses_2f91c4a07ffeK8mTq3VbXwR6nD"
export const goneRoute = (id = GONE_ID) => `/server/${base64Encode("http://127.0.0.1:4096")}/session/${id}`

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

/** Four characters are one token to the app's estimate. */
const words = (tokens: number) => "word".repeat(tokens)

/** What an engine that measures says: half of the window is in use, and auto-compact runs at 168,000 tokens. */
export const MEASURED = {
  state: "measured",
  tokens: 100_000,
  input: 99_000,
  window: 200_000,
  free: 68_000,
  compact: { auto: true, at: 168_000, reserved: 32_000 },
  groups: [
    { key: "system", tokens: 4_000 },
    { key: "rules", tokens: 3_000 },
    { key: "tools", tokens: 10_000, tools: 18 },
    { key: "mcp", tokens: 5_000, tools: 4, items: [{ name: "linear", tokens: 5_000, tools: 4 }] },
    { key: "memory", tokens: 6_000 },
    { key: "prompts", tokens: 9_000 },
    { key: "replies", tokens: 22_000 },
    { key: "reply", tokens: 1_000 },
    { key: "results", tokens: 40_000 },
  ],
  last: {
    messageID: "msg_1013",
    providerID: "vector-plan",
    modelID: "vector/codium-auto",
    agent: "build",
    time: minutes(17),
  },
  codium: true,
} satisfies SessionContext

function conversation(options: Options) {
  const model = options.own ? OWN : { providerID: "vector-plan", modelID: "vector/codium-auto" }
  const count = options.messages ?? 14
  const total = options.tokens ?? TOKENS
  const id = (index: number) => `msg_${1000 + index}`
  const part = (index: number, name: string, body: Record<string, unknown>) => ({
    id: `prt_${1000 + index}_${name}`,
    sessionID: WARN_ID,
    messageID: id(index),
    ...body,
  })
  const tool = (index: number, name: string, output: string) =>
    part(index, name, {
      type: "tool",
      callID: `call_${index}_${name}`,
      tool: name,
      state: {
        status: "completed",
        // One argument counts as 16 characters, 4 tokens.
        input:
          name === "read" ? { filePath: "packages/app/src/vectorscope/ai-review.ts" } : { command: "bun typecheck" },
        output,
        title: name,
        metadata: {},
        time: { start: minutes(20), end: minutes(20) + 1000 },
      },
    })
  const user = (index: number, parts: unknown[]) => ({
    info: {
      id: id(index),
      sessionID: WARN_ID,
      role: "user",
      time: { created: minutes(30 - index) },
      summary: { diffs: [] },
      agent: "build",
      model: { ...model, variant: "medium" },
      ...(index === count - 2 && options.system ? { system: options.system } : {}),
    },
    parts,
  })
  const assistant = (index: number, parts: unknown[], rest: Record<string, unknown> = {}) => ({
    info: {
      id: id(index),
      sessionID: WARN_ID,
      role: "assistant",
      time: { created: minutes(30 - index), completed: minutes(30 - index) + 20_000 },
      parentID: id(index - 1),
      modelID: model.modelID,
      providerID: model.providerID,
      mode: "build",
      agent: "build",
      path: { cwd: directory, root: directory },
      cost: options.own ? 0.03 : 0,
      tokens:
        total === 0
          ? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
          : { input: total - 2_000, output: 200, reasoning: 0, cache: { read: 1_800, write: 0 } },
      finish: "stop",
      ...rest,
    },
    parts,
  })
  const said = Array.from({ length: count }, (_, index) => {
    const text = part(index, "text", {
      type: "text",
      text:
        index % 2
          ? `Step ${(index + 1) / 2} is done.${options.paged && index === count - 1 ? "\n\nNothing else changed.".repeat(60) : ""}`
          : `Do step ${index / 2 + 1} of the plan.`,
    })
    if (index % 2 === 0)
      return user(index, [
        text,
        ...(index === 0
          ? [
              part(index, "memory", {
                type: "text",
                synthetic: true,
                text: words(8_000),
                metadata: { [RECALL]: { ids: [], cards: [], personal: [], tokens: 8_000 } },
              }),
              part(index, "notes", { type: "text", synthetic: true, text: words(29_900) }),
            ]
          : []),
      ])
    return assistant(index, [
      ...(index === 1 ? [tool(index, "read", words(13_996)), tool(index, "bash", words(5_996))] : []),
      text,
    ])
  })
  if (options.compacted === undefined) return said
  const at = minutes(options.compacted)
  const running = options.status === "busy" && !options.after
  return [
    ...said,
    {
      ...user(count, [part(count, "compaction", { type: "compaction", auto: false })]),
      info: { ...user(count, []).info, time: { created: at - 9_000 } },
    },
    assistant(
      count + 1,
      [
        part(count + 1, "text", {
          type: "text",
          text: `The evidence check is in place.${options.paged ? "\n\nNothing else changed.".repeat(60) : ""}`,
        }),
      ],
      {
        summary: true,
        mode: "compaction",
        agent: "compaction",
        time: { created: at - 8_000, ...(running ? {} : { completed: at }) },
        // The engine writes the size of the request that made the summary on it once it is done.
        tokens: {
          input: running ? 0 : 21_000,
          output: running ? 0 : 900,
          reasoning: 0,
          cache: { read: 0, write: 0 },
        },
      },
    ),
    ...(options.after
      ? [user(count + 2, [part(count + 2, "text", { type: "text", text: "Go on with the next step." })])]
      : []),
    ...(options.after && options.after !== "prompt"
      ? [
          assistant(count + 3, [part(count + 3, "text", { type: "text", text: "The next step is done." })], {
            tokens:
              options.after === "reply"
                ? { input: 29_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } }
                : { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            // The engine writes a command's output into a reply that no model finished.
            ...(options.after === "shell" ? { finish: undefined } : {}),
          }),
        ]
      : []),
  ]
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario(options)
  const said = conversation(options)
  const provider = inner.mock.provider as { all: unknown[]; connected: string[] }
  const sessions = inner.mock.sessions.map((row) =>
    row.id === WARN_ID
      ? {
          ...row,
          ...(options.title ? { title: options.title } : {}),
          ...(options.undone === undefined ? {} : { revert: { messageID: `msg_${1000 + options.undone}` } }),
          ...(options.own
            ? {
                codiumSteps: 0,
                unpricedSteps: 0,
                cost: 0.21,
                tokensOwnOnly: true,
                subagentTokensOwnOnly: true,
                tokens: { input: 60_000, output: 10_000, reasoning: 10_000, cache: { read: 15_000, write: 5_000 } },
              }
            : {}),
        }
      : // The engine ends a subagent's title with its kind.
        { ...row, ...(row.id === "ses_swarm2" ? { title: `${row.title} (@explore subagent)` } : {}) },
  )
  return {
    ...inner,
    mock: {
      ...inner.mock,
      ...(options.measured ? { capabilities: { sessionContext: true } } : {}),
      ...(options.own
        ? {
            provider: {
              ...provider,
              all: [
                ...provider.all,
                {
                  id: OWN.providerID,
                  name: "OpenRouter",
                  source: "api",
                  models:
                    options.own === "removed"
                      ? {}
                      : {
                          [OWN.modelID]: {
                            id: OWN.modelID,
                            name: OWN.name,
                            providerID: OWN.providerID,
                            limit: {
                              context: {
                                limited: 200_000,
                                large: 1_000_000,
                                wide: 400_000,
                                tiered: 400_000,
                                unlimited: 0,
                              }[options.own],
                            },
                            cost: {
                              input: 1,
                              output: 2,
                              cache: { read: 0.1, write: 0 },
                              ...(options.own === "tiered"
                                ? { experimentalOver200K: { input: 2, output: 4, cache: { read: 0.2, write: 0 } } }
                                : {}),
                            },
                            variants: { low: {}, medium: {}, high: {} },
                          },
                        },
                },
              ],
              connected: [...provider.connected, OWN.providerID],
            },
          }
        : {}),
      sessions,
      // The sidebar announces the subagents' sessions as it knows them.
      events: () => [
        ...(inner.mock.events?.() ?? []),
        ...sessions
          .filter((row) => row.id === "ses_swarm2")
          .map((info) => ({ directory, payload: { type: "session.updated", properties: { info } } })),
      ],
      pageMessages: (sessionID, limit, before) => {
        if (sessionID !== WARN_ID) return inner.mock.pageMessages(sessionID, limit, before)
        if (!options.paged) return { items: said }
        const end = before ? said.findIndex((message) => message.info.id === before) : said.length
        const items = said.slice(Math.max(0, end - limit), end)
        return { items, cursor: end > limit ? items[0]?.info.id : undefined }
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      // The sidebar's own answer has the sessions as it knows them.
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const wanted = new URL(route.request().url()).searchParams.get("directory")
        return json(
          route,
          sessions.filter(
            (row) => !("parentID" in row) && (!wanted || ("directory" in row && row.directory === wanted)),
          ),
        )
      })
      if (options.measured)
        await page.route(new RegExp(`/session/${WARN_ID}/context(?:\\?|$)`), (route) =>
          data(route) ? json(route, { ...MEASURED, ...options.measured }) : route.fallback(),
        )
      if (!options.compaction) return
      await page.route(/\/config(?:\?|$)/, (route) =>
        data(route) ? json(route, { compaction: options.compaction }) : route.fallback(),
      )
    },
  }
}
