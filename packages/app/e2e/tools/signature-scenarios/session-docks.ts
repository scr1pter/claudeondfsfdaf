// The docks above the message box (U34C), as the SessionTools board draws them in view=docks and view=docks2: the two
// questions, the follow-up queue, the two rolled back messages, the subagent a restart stopped and the run that hit its
// step limit. The todo list and the tool ask have no board, so their data follows the sample. It wraps the sidebar
// scenario; the other files stay as they are.

import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import { minutes, NOW, projects, WARN_ID, type Scenario } from "./base"
import sidebarScenario from "./sidebar"

type Ask = {
  id?: string
  sessionID?: string
  permission: string
  patterns: string[]
  always: string[]
  metadata: Record<string, unknown>
}

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & {
  /** The two questions the board pages through. */
  question?: boolean
  /** A permission ask, by what it asks for. */
  ask?: Ask
  /** The follow-up queue: waiting, or paused after a Stop. */
  queue?: "waiting" | "paused"
  /** The two messages a rewind took back. */
  revert?: boolean
  /** A subagent that stopped when Vector restarted. */
  interrupted?: boolean
  /** The run before stopped at its step limit; `continued`, and the person had it go on. */
  budget?: boolean | "continued"
  /** The agent's todo list, the first `done` of its five finished. */
  todos?: { done: number }
  /** Three finished bug fixes with one model: what the model suggestion over the box rests on. */
  tried?: boolean | "may-train"
}

type Message = { info: { id: string; role?: string } & Record<string, unknown>; parts: unknown[] }

const directory = projects[0]!.directory
const MODEL = { providerID: "vector-plan", modelID: "vector/codium-auto", variant: "medium" }

/** A model of a provider the person connected themselves: the app never suggests a Codium one. */
export const TRIED = { providerID: "openrouter", modelID: "glm-5-air", name: "GLM 5 Air" }

export const QUESTION_ID = "que_warn"
export const questions = [
  {
    header: "Branch",
    question: "Which branch should the fix go on?",
    options: [
      { label: "`scope-evidence` (current)", description: "" },
      { label: "A new branch from main", description: "" },
    ],
  },
  {
    header: "Checks",
    question: "Which checks should run before I commit?",
    multiple: true,
    options: [
      { label: "Typecheck", description: "" },
      { label: "App tests", description: "" },
      { label: "Windows packaging dry-run", description: "" },
    ],
  },
]

const QUEUED = ["Also check the Settings search box", "Run the Windows tests after"]
const ROLLED = ["Rename evidenceState to findingEvidence everywhere.", "Then update the tests to match."]
const TODOS = [
  "Find where Vectorscope builds findings",
  "Add the evidence check",
  "Show the note in the review card",
  "Cover missing and stale evidence with tests",
  "Run the app typecheck",
]

const text = (messageID: string, value: string) => ({
  id: `prt_${messageID}_text`,
  sessionID: WARN_ID,
  messageID,
  type: "text",
  text: value,
})

const prompt = (id: string, created: number, value: string): Message => ({
  info: {
    id,
    sessionID: WARN_ID,
    role: "user",
    time: { created },
    summary: { diffs: [] },
    agent: "build",
    // On the board the run that stopped was an Extra one.
    model: { ...MODEL, variant: "high" },
  },
  parts: [text(id, value)],
})

/** The run that stopped at its step limit, and what the person sent after it and rolled back. */
function later(reply: Message, options: Options): Message[] {
  return [
    ...(options.budget
      ? [
          prompt("msg_1010_user", minutes(20), "Run the full app test suite and fix what fails."),
          {
            info: {
              ...reply.info,
              id: "msg_1011_assistant",
              parentID: "msg_1010_user",
              time: { created: minutes(20) + 500, completed: minutes(12) },
              error: {
                name: "BudgetStopError",
                data: {
                  reason: "steps",
                  message: "Step limit reached: 60 of 60 steps used for this run.",
                  steps: 60,
                  maxSteps: 60,
                },
              },
            },
            parts: [text("msg_1011_assistant", "Three app tests fail. I’ll take them one at a time.")],
          },
          ...(options.budget === "continued"
            ? [prompt("msg_1012_user", minutes(8), "Continue from where you stopped.")]
            : []),
        ]
      : []),
    ...(options.revert ? ROLLED.map((value, index) => prompt(`msg_102${index}_user`, minutes(10 - index), value)) : []),
  ]
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario(options)
  const messages = inner.mock.pageMessages
  const tasks = inner.mock.taskList
  const sessions = inner.mock.sessions.map((row) =>
    row.id === WARN_ID && options.revert ? { ...row, revert: { messageID: "msg_1020_user" } } : row,
  )
  const asks = inner.mock.permissions
  const provider = inner.mock.provider as { all: unknown[]; connected: string[] }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessions,
      ...(options.tried
        ? {
            provider: {
              ...provider,
              all: [
                ...provider.all,
                {
                  id: TRIED.providerID,
                  name: "OpenRouter",
                  source: "api",
                  models: {
                    [TRIED.modelID]: {
                      id: TRIED.modelID,
                      name: TRIED.name,
                      providerID: TRIED.providerID,
                      limit: { context: 200_000 },
                      cost: { input: 1, output: 2 },
                      variants: { low: {}, medium: {}, high: {} },
                      ...(options.tried === "may-train"
                        ? { freeModel: { source: "openrouter", dataPolicy: "may-train" } }
                        : {}),
                    },
                  },
                },
              ],
              connected: [...provider.connected, TRIED.providerID],
            },
          }
        : {}),
      ...(options.question ? { questions: [{ id: QUESTION_ID, sessionID: WARN_ID, questions }] } : {}),
      permissions: [
        ...(typeof asks === "function" ? asks() : (asks ?? [])),
        ...(options.ask ? [{ id: "per_tool", sessionID: WARN_ID, ...options.ask }] : []),
      ],
      todos: (sessionID) =>
        options.todos && sessionID === WARN_ID
          ? TODOS.map((content, index) => ({
              content,
              priority: "medium",
              status:
                index < options.todos!.done ? "completed" : index === options.todos!.done ? "in_progress" : "pending",
            }))
          : [],
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Message[]; cursor?: string }
        const reply = page.items.findLast((item) => item.info.role === "assistant")
        if (id !== WARN_ID || !reply) return page
        return { ...page, items: [...page.items, ...later(reply, options)] }
      },
      ...(options.interrupted
        ? {
            capabilities: { backgroundSubagents: true, taskResume: true },
            taskList: (input) =>
              input.sessionID === WARN_ID
                ? {
                    tasks: [
                      {
                        id: "ses_stopped",
                        sessionID: "ses_stopped",
                        parentSessionID: WARN_ID,
                        source: "subagent",
                        agent: "general",
                        title: "Check the Windows packaging",
                        status: "cancelled",
                        startedAt: minutes(18),
                        elapsedMs: 60_000,
                        ownedPaths: [],
                        dependsOn: [],
                        resultAvailable: false,
                        attempt: 1,
                        background: true,
                        interrupted: { at: minutes(9), cause: "restart" },
                        controls: { inspect: true, message: true, stop: false, resume: true },
                      },
                    ],
                    truncated: false,
                  }
                : tasks?.(input),
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (options.revert)
        await page.route(/\/session(?:\?|$)/, (route) => {
          const request = route.request()
          if (request.method() !== "GET" || !["fetch", "xhr"].includes(request.resourceType())) return route.fallback()
          const asked = new URL(request.url()).searchParams.get("directory")
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify(asked ? sessions.filter((row) => row.directory === asked) : sessions),
          })
        })
      if (options.tried)
        await page.addInitScript((input) => localStorage.setItem(input.key, input.value), {
          // features/economics/economics-repository.ts
          key: `vector.model-economics.v1.dat:outcomes:${checksum(directory)}`,
          value: JSON.stringify(
            [1, 2, 3].map((index) => ({
              id: `out_${index}`,
              projectId: directory,
              provider: TRIED.providerID,
              model: TRIED.modelID,
              variant: { kind: "named", name: "medium" },
              category: "bug-fix",
              createdAt: minutes(index * 60),
              hadChecks: true,
              checksPassed: true,
              execution: "completed",
              changedFiles: 2,
              costUsd: 0.04,
              costPriced: true,
            })),
          ),
        })
      if (!options.queue) return
      // The queue is kept per server address (features/followup/followup-store.ts), which only the page knows.
      const server = `http://127.0.0.1:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`
      await page.addInitScript(
        (input) => {
          if (localStorage.getItem("vector.followup.dat:index")) return
          const key = `queue:${encodeURIComponent(input.server)}:${encodeURIComponent(input.session)}`
          localStorage.setItem(
            "vector.followup.dat:index",
            JSON.stringify({ [input.server]: { [input.session]: input.queue.items.length } }),
          )
          localStorage.setItem(`vector.followup.dat:${key}`, JSON.stringify(input.queue))
        },
        {
          server,
          session: WARN_ID,
          queue: {
            items: QUEUED.map((content, index) => ({
              id: `fol_${index}`,
              sessionID: WARN_ID,
              sessionDirectory: directory,
              prompt: [{ type: "text", content, start: 0, end: content.length }],
              context: [],
              agent: "build",
              model: { providerID: MODEL.providerID, modelID: MODEL.modelID },
              variant: MODEL.variant,
            })),
            ...(options.queue === "paused" ? { paused: { reason: "aborted", at: NOW } } : {}),
          },
        },
      )
    },
    paths: { ...inner.paths, session: `/${base64Encode(directory)}/session/${WARN_ID}` },
  }
}
