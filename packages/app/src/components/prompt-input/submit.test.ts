import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { ContextItem, ImageAttachmentPart, Prompt } from "@/context/prompt"
import { createFakeComputer } from "@/features/computer/fake-platform"
import { Identifier } from "@/utils/id"
import { ServerScope } from "@/utils/server-scope"

let createPromptSubmit: typeof import("./submit").createPromptSubmit
let resolveExecutionAgent: typeof import("./submit").resolveExecutionAgent
let resolveSubmissionAgent: typeof import("./submit").resolveSubmissionAgent
let queueEnabled: typeof import("./submit").queueEnabled
let createPromptAttachmentsCore: typeof import("./attachments").createPromptAttachmentsCore

const createdClients: string[] = []
const createdSessions: string[] = []
const enabledAutoAccept: Array<{ sessionID: string; directory: string }> = []
const disabledAutoAccept: Array<{ sessionID: string; directory: string }> = []
/** Folders this window remembers Full access for. */
const fullAccess = new Set<string>()
// Every time the engine was told the mode of the box, with how many messages had gone out by then.
const settled: Array<{ sessionID: string; directory: string; sent: number }> = []
let modeTaken: boolean | Promise<boolean> = true
// A mode picked since, until the engine has taken it.
let modeChanging: Promise<boolean> | undefined
// Whether the window has read its stored Full access settings.
let settingsRead = true
const optimistic: Array<{
  directory?: string
  sessionID?: string
  message: {
    agent: string
    model: { providerID: string; modelID: string }
    variant?: string
  }
}> = []
const optimisticSeeded: boolean[] = []
const storedSessions: Record<string, Array<{ id: string; title?: string }>> = {}
type Choice = { providerID: string; modelID: string }
const promoted: Array<{ directory: string; sessionID: string; model?: Choice }> = []
// Every model the composer was moved to.
const chosen: Choice[] = []
const sentShell: string[] = []
const sessionUpdates: unknown[] = []
const sentShellAgents: string[] = []
const sentPrompts: Array<{
  directory: string
  input: {
    executionMode?: "normal" | "fast"
    agent?: string
    size?: string
    judge?: string
    codeReview?: boolean
    parts?: Array<{ type: string; text?: string; metadata?: Record<string, unknown> }>
  }
}> = []
const syncedDirectories: string[] = []
const promotedDrafts: Array<{ draftID: string; server: string; sessionId: string }> = []
// Every session_status write, from the directory store and the server store alike.
const statusSets: Array<{ sessionID: string; type: string }> = []
// Every stop request the root client received, in order.
const stops: Array<{ route: string; input: Record<string, unknown> }> = []
let promptError: Error | undefined
let shellError: Error | undefined
let commands: Array<{ name: string; model?: string }> = []
// Every custom command the composer sent, in order.
const sentCommands: Array<Record<string, unknown>> = []

let params: { id?: string } = {}
/** Every page the composer went to. */
const visited: string[] = []
let listing: Promise<void> | undefined
let search: { draftId?: string } = {}
let selected = "/repo/worktree-a"
let variant: string | undefined
let workspaceError: Error | undefined
let workspaceGate: Promise<void> | undefined
// What a new session's creation waits for, in a test that acts while a message is on its way.
let creation: Promise<void> | undefined
let promptResetCount = 0
let currentModel: { id: string; provider: { id: string } } | undefined
let availableModels: Array<{ id: string; provider: { id: string } }> = []
let providerReady = true
let engineAgents = [{ name: "build" }, { name: "research" }]
let providerLoaded = true
let providersSettled: (() => Promise<void>) | undefined
let agentsRead = true
let agentsSettled: (() => Promise<void>) | undefined
let currentAgent: { name: string } | undefined
let planEnabled = false
// The desktop app's Vector account bridge; the web build has none.
let vectorAccount: object | undefined = {}
const toasts: Array<{
  title?: string
  description?: string
  variant?: string
  actions?: Array<{ label: string; onClick: "dismiss" | (() => void) }>
}> = []
// The desktop's computer platform and what the destination engine reports about it.
let platformComputer: Computer.ComputerPlatform | undefined
let abortError: Error | undefined
// What a stop request waits for, and what the engine answers when the conversation is read then.
let abortGate: Promise<void> | undefined
let conversation: unknown[] = []
// The messages the open conversations show.
let shownMessages: Record<string, unknown[]> = {}
const capable = { backgroundSubagents: false, computer: { available: true, protocol: 1 } }
let capabilities: () => Promise<unknown> = async () => ({ data: capable })
const capabilityCalls: string[] = []
// Runs as session creation starts, so a test can change the route while the session is being created.
let beforeCreate: (() => void) | undefined
// What reading the conversation waits for, and its last message, once that is known.
let conversationRead: Promise<void> | undefined
let lastMessage: string | undefined
// The repository's folder of every new worktree, and what making one waits for.
const createdWorktrees: string[] = []
let worktreeGate: Promise<void> | undefined
let sessionError: Error | undefined
// The server of the draft's tab; undefined once the tab is gone.
let draftServer: string | undefined = "project-server"
let draftDirectory = "/repo/main"
let draftClosed = false
let serverScope = "local"
const granted: Computer.PermissionsView = {
  rows: [
    { id: "screen", status: "granted", pane: "untrusted:screen" },
    { id: "accessibility", status: "granted", pane: "untrusted:accessibility" },
  ],
  canReset: false,
  adhoc: false,
  helperStart: "ok",
  vectorHoldsGrant: { screen: false, accessibility: false },
}
const readyComputer = () => createFakeComputer({ prefs: { enabled: true, consentedAt: 1 }, permissions: granted })

const defaultPrompt: Prompt = [{ type: "text", content: "ls", start: 0, end: 2 }]
let promptValue: Prompt = defaultPrompt

const typed = (text: string): Prompt => [{ type: "text", content: text, start: 0, end: text.length }]
const prompt = {
  ready: Object.assign(() => true, { promise: Promise.resolve(true) }),
  current: () => promptValue,
  cursor: () => 0,
  dirty: () => true,
  terminal: () => false,
  shell: () => false,
  setShell: () => undefined,
  reset: () => {
    promptResetCount++
  },
  set: () => undefined,
  context: {
    add: () => undefined,
    remove: () => undefined,
    removeComment: () => undefined,
    updateComment: () => undefined,
    replaceComments: () => undefined,
    items: () => [],
  },
  capture: () => prompt,
}

const clientFor = (directory: string) => {
  createdClients.push(directory)
  return {
    local: { get: async () => ({ data: undefined }) },
    file: {
      list: async () => {
        await listing
        if (workspaceError) throw workspaceError
        await workspaceGate
        return { data: [] }
      },
    },
    session: {
      create: async (input?: { title?: string }) => {
        beforeCreate?.()
        if (sessionError) throw sessionError
        createdSessions.push(directory)
        await creation
        return {
          data: {
            id: `session-${createdSessions.length}`,
            title: input?.title ?? `New session ${createdSessions.length}`,
          },
        }
      },
      update: async (input: unknown) => void sessionUpdates.push(input),
      shell: async (input: { agent: string }) => {
        if (shellError) throw shellError
        sentShellAgents.push(input.agent)
        sentShell.push(directory)
        return { data: undefined }
      },
      prompt: async () => ({ data: undefined }),
      promptAsync: async (input: (typeof sentPrompts)[number]["input"]) => {
        if (promptError) throw promptError
        sentPrompts.push({ directory, input })
        return { data: undefined }
      },
      command: async (input: Record<string, unknown>) => {
        sentCommands.push(input)
        return { data: undefined }
      },
      abort: async (input: { sessionID: string }) => {
        stops.push({ route: "session.abort", input })
        await abortGate
        if (abortError) throw abortError
        return { data: true }
      },
      messages: async () => ({ data: conversation }),
      deleteMessage: async () => ({ data: true }),
    },
    experimental: {
      capabilities: {
        get: async () => {
          capabilityCalls.push(directory)
          return capabilities()
        },
      },
      session: {
        stop: async (input: Record<string, unknown>) => {
          stops.push({ route: "experimental.session.stop", input })
          return { data: { aborted: true, tasks: [], shells: 0, excluded: 0, skipped: 0 } }
        },
      },
      task: {
        stop: async (input: Record<string, unknown>) => {
          stops.push({ route: "experimental.task.stop", input })
          return { data: { tasks: [] } }
        },
      },
    },
    worktree: {
      create: async () => {
        createdWorktrees.push(directory)
        await worktreeGate
        return { data: { directory: `${directory}/new-${createdWorktrees.length}` } }
      },
    },
  }
}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const rootClient = clientFor("/repo/main")

  mock.module("@solidjs/router", () => ({
    useNavigate: () => (href: string) => void visited.push(href),
    // The route answers for the session open now, as the router's own params do.
    useParams: () => new Proxy(params, { get: (_, key) => (key === "id" ? params.id : undefined) }),
    useLocation: () => ({}),
    useSearchParams: () => [search, () => undefined],
  }))

  mock.module("@vectordevai/ui/toast", () => ({
    Toast: { Region: () => null },
    showToast: (options: (typeof toasts)[number]) => {
      toasts.push(options)
      return 0
    },
  }))

  mock.module("@vectordevai/core/util/encode", () => ({
    base64Encode: (value: string) => value,
    checksum: (value: string) => value,
  }))

  mock.module("@/context/local", () => ({
    useLocal: () => ({
      model: {
        current: () => currentModel,
        list: () => availableModels,
        set: (model: Choice) => chosen.push(model),
        variant: { current: () => variant },
      },
      agent: {
        current: () => currentAgent,
        list: () => [{ name: "agent", mode: "primary" }],
      },
      session: {
        promote(directory: string, sessionID: string, model?: Choice) {
          promoted.push({ directory, sessionID, model })
        },
      },
    }),
  }))

  mock.module("@/context/permission", () => ({
    usePermission: () => ({
      ready: () => settingsRead,
      wantsAutoAccept: (_sessionID: string, directory: string) => settingsRead && fullAccess.has(directory),
      startWith(sessionID: string, directory: string, accept: boolean) {
        ;(accept ? enabledAutoAccept : disabledAutoAccept).push({ sessionID, directory })
      },
      settle(sessionID: string, directory: string) {
        settled.push({ sessionID, directory, sent: sentPrompts.length + sentShell.length + sentCommands.length })
        return Promise.resolve(modeTaken)
      },
      changing: () => modeChanging,
    }),
  }))

  mock.module("@/context/plan-mode", () => ({
    usePlanMode: () => ({ enabled: () => planEnabled }),
  }))

  mock.module("@/context/server", () => ({
    useServer: () => ({ key: "server-key" }),
  }))

  mock.module("@/context/tabs", () => ({
    useTabs: () => ({
      get store() {
        if (draftClosed) return []
        return [{ type: "draft", draftID: search.draftId, server: draftServer, directory: draftDirectory }]
      },
      draft: () => {
        if (!draftServer) throw new Error("Draft not found")
        return { server: draftServer }
      },
      promoteDraft: (draftID: string, session: { server: string; sessionId: string }) => {
        promotedDrafts.push({ draftID, ...session })
      },
    }),
  }))

  mock.module("@/context/prompt", () => ({
    usePrompt: () => prompt,
  }))

  mock.module("@/context/layout", () => ({
    useLayout: () => ({
      handoff: {
        setTabs: () => undefined,
      },
    }),
  }))

  mock.module("@/context/sdk", () => ({
    useSDK: () => {
      const sdk = {
        scope: serverScope,
        directory: "/repo/main",
        client: rootClient,
        url: "http://localhost:4096",
        createClient(opts: any) {
          return clientFor(opts.directory)
        },
      }
      return () => sdk
    },
  }))

  mock.module("@/context/sync", () => ({
    useSync: () => () => ({
      data: {
        get agent() {
          return engineAgents
        },
        get agent_read() {
          return agentsRead
        },
        get message() {
          return shownMessages
        },
        get command() {
          return commands
        },
        config: {},
        get provider_ready() {
          return providerReady
        },
        get provider_loaded() {
          return providerLoaded
        },
      },
      session: {
        optimistic: {
          add: (value: {
            directory?: string
            sessionID?: string
            message: { agent: string; model: { providerID: string; modelID: string; variant?: string } }
          }) => {
            optimistic.push(value)
            optimisticSeeded.push(
              !!value.directory &&
                !!value.sessionID &&
                !!storedSessions[value.directory]?.find((item) => item.id === value.sessionID)?.title,
            )
          },
          remove: () => undefined,
        },
      },
      set: (key: string, sessionID: string, value: { type: string }) => {
        if (key === "session_status") statusSets.push({ sessionID, type: value.type })
      },
    }),
  }))

  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({
      providersSettled: () => providersSettled?.(),
      agentsSettled: () => agentsSettled?.(),
      session: {
        remember: () => undefined,
        begin: () => undefined,
        readLastID: () => conversationRead ?? Promise.resolve(),
        nextID: (sessionID: string) =>
          Identifier.next([
            ...((shownMessages[sessionID] ?? []) as { id: string }[]),
            ...(lastMessage ? [{ id: lastMessage }] : []),
          ]),
        set: (key: string, sessionID: string, value: { type: string }) => {
          if (key === "session_status") statusSets.push({ sessionID, type: value.type })
        },
      },
      child: (directory: string) => {
        syncedDirectories.push(directory)
        storedSessions[directory] ??= []
        return [
          { session: storedSessions[directory] },
          (...args: unknown[]) => {
            if (args[0] !== "session") return
            const next = args[1]
            if (typeof next === "function") {
              storedSessions[directory] = next(storedSessions[directory]) as Array<{ id: string; title?: string }>
              return
            }
            if (Array.isArray(next)) {
              storedSessions[directory] = next as Array<{ id: string; title?: string }>
            }
          },
        ]
      },
    }),
  }))

  mock.module("@/context/platform", () => ({
    usePlatform: () => ({
      fetch: fetch,
      vectorAccount,
      get computer() {
        return platformComputer
      },
    }),
  }))

  mock.module("@/context/language", () => ({
    useLanguage: () => ({
      t: (key: string) => key,
    }),
  }))

  const mod = await import("./submit")
  createPromptSubmit = mod.createPromptSubmit
  resolveExecutionAgent = mod.resolveExecutionAgent
  resolveSubmissionAgent = mod.resolveSubmissionAgent
  queueEnabled = mod.queueEnabled
  createPromptAttachmentsCore = (await import("./attachments")).createPromptAttachmentsCore
}

beforeEach(() => {
  createdClients.length = 0
  createdSessions.length = 0
  enabledAutoAccept.length = 0
  disabledAutoAccept.length = 0
  fullAccess.clear()
  settled.length = 0
  modeTaken = true
  modeChanging = undefined
  settingsRead = true
  optimistic.length = 0
  optimisticSeeded.length = 0
  promoted.length = 0
  chosen.length = 0
  promotedDrafts.length = 0
  params = {}
  listing = undefined
  search = {}
  sentShell.length = 0
  sentShellAgents.length = 0
  sentPrompts.length = 0
  syncedDirectories.length = 0
  selected = "/repo/worktree-a"
  variant = undefined
  workspaceError = undefined
  workspaceGate = undefined
  creation = undefined
  promptResetCount = 0
  currentModel = { id: "model", provider: { id: "provider" } }
  availableModels = [currentModel]
  providerReady = true
  engineAgents = [{ name: "build" }, { name: "research" }]
  providerLoaded = true
  providersSettled = undefined
  agentsRead = true
  agentsSettled = undefined
  currentAgent = { name: "agent" }
  planEnabled = false
  vectorAccount = {}
  toasts.length = 0
  platformComputer = undefined
  abortError = undefined
  abortGate = undefined
  conversationRead = undefined
  lastMessage = undefined
  conversation = []
  shownMessages = {}
  capabilities = async () => ({ data: capable })
  capabilityCalls.length = 0
  commands = []
  sentCommands.length = 0
  beforeCreate = undefined
  createdWorktrees.length = 0
  worktreeGate = undefined
  sessionError = undefined
  draftServer = "project-server"
  draftDirectory = "/repo/main"
  draftClosed = false
  serverScope = "local"
  promptValue = defaultPrompt
  statusSets.length = 0
  stops.length = 0
  promptError = undefined
  shellError = undefined
  for (const key of Object.keys(storedSessions)) delete storedSessions[key]
})

// The folder of a session made here is never ready, so its first message waits until the conversation is stopped.
afterEach(async () => {
  const { stopWaits } = await import("@/utils/stop-signal")
  stopWaits("session-1")
  await new Promise((resolve) => setTimeout(resolve, 0))
})

describe("prompt submit worktree selection", () => {
  test("a draft for the cloud computer makes its session in the chosen worktree and sends nothing", async () => {
    const made: string[] = []
    const access = { full: false }
    // Changed while the session is being made: it gets the access Send was pressed with.
    beforeCreate = () => (access.full = true)
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => access.full,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: () => 0,
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => "/repo/worktree-a",
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })
    await submit.openUnsent((sessionID) => made.push(sessionID))
    expect(createdSessions).toEqual(["/repo/worktree-a"])
    expect(made).toHaveLength(1)
    expect([...sentShell, ...sentPrompts]).toEqual([])
    expect(enabledAutoAccept).toEqual([])
  })

  test("reads the latest worktree accessor value per submit", async () => {
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)
    selected = "/repo/worktree-b"
    await submit.handleSubmit(event)

    expect(createdClients).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(createdSessions).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(sentShell).toEqual(["/repo/worktree-a", "/repo/worktree-b"])
    expect(syncedDirectories).toEqual(["/repo/worktree-a", "/repo/worktree-a", "/repo/worktree-b", "/repo/worktree-b"])
    expect(promoted).toEqual([
      { directory: "/repo/worktree-a", sessionID: "session-1" },
      { directory: "/repo/worktree-b", sessionID: "session-2" },
    ])
    expect(syncedDirectories).toEqual(["/repo/worktree-a", "/repo/worktree-a", "/repo/worktree-b", "/repo/worktree-b"])
  })

  test("applies auto-accept to newly created sessions", async () => {
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => true,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)

    expect(enabledAutoAccept).toEqual([{ sessionID: "session-1", directory: "/repo/worktree-a" }])
  })

  test.each([
    ["a message", "normal", undefined],
    ["a command of the person's own", "shell", undefined],
    ["a message for the queue", "normal", () => true],
  ] as const)("tells the engine the mode before %s goes out, and sends nothing when it is refused", async (...row) => {
    const [, mode, shouldQueue] = row
    params = { id: "session-1" }
    promptValue = typed("Make the change")
    const queued: unknown[] = []
    const send = () =>
      createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => mode,
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        shouldQueue,
        onQueue: (draft) => {
          queued.push(draft)
        },
        onSubmit: () => undefined,
      })
        .handleSubmit({ preventDefault: () => undefined } as unknown as Event)
        .then(() => Bun.sleep(0))
    const out = () => sentPrompts.length + sentShell.length + queued.length

    modeTaken = false
    const before = sentPrompts.length + sentShell.length + sentCommands.length
    await send()
    expect(out()).toBe(0)
    // A second Enter while the engine is being told is the same message.
    const taken = Promise.withResolvers<boolean>()
    modeTaken = taken.promise
    const twice = [send(), send()]
    await Bun.sleep(0)
    taken.resolve(true)
    await Promise.all(twice)
    expect(out()).toBe(1)
    expect(settled).toEqual([
      { sessionID: "session-1", directory: "/repo/main", sent: before },
      { sessionID: "session-1", directory: "/repo/main", sent: before },
    ])
  })

  test("promotes drafts using the selected project's server", async () => {
    search = { draftId: "draft-1" }
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(promotedDrafts).toEqual([{ draftID: "draft-1", server: "project-server", sessionId: "session-1" }])
  })

  test("promotes the draft tab the send started on when another draft opens while the session is created", async () => {
    search = { draftId: "draft-1" }
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => "main",
      onSubmit: () => undefined,
    })
    // The router keeps its search object when only the draft id changes.
    beforeCreate = () => {
      search.draftId = "draft-2"
    }

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(promotedDrafts).toEqual([{ draftID: "draft-1", server: "project-server", sessionId: "session-1" }])
  })

  test("includes the selected variant on optimistic prompts", async () => {
    params = { id: "session-1" }
    variant = "high"

    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    })

    const event = { preventDefault: () => undefined } as unknown as Event

    await submit.handleSubmit(event)

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(optimistic).toHaveLength(1)
    expect(optimistic[0]).toMatchObject({
      message: {
        agent: "agent",
        model: { providerID: "provider", modelID: "model", variant: "high" },
      },
    })
  })

  test("sends fast execution mode to the engine", async () => {
    params = { id: "session-1" }
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      executionMode: () => "fast",
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(sentPrompts).toEqual([
      { directory: "/repo/main", input: expect.objectContaining({ executionMode: "fast" }) },
    ])
  })

  test("sends nothing to a model with no context size, unless the quick lane or a shell runs it", async () => {
    params = { id: "session-1" }
    const asked: { mode: string; model: string }[] = []
    const submit = (mode: "normal" | "shell", executionMode: "normal" | "quick" = "normal") =>
      createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => mode,
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        onSubmit: () => undefined,
        executionMode: () => executionMode,
        // Only the model that is selected lacks a size.
        unsized: (model) => {
          asked.push({ mode, model: `${model.providerID}/${model.modelID}` })
          return true
        },
      }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    await submit("normal")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentPrompts).toEqual([])
    expect(promptResetCount).toBe(0)
    await submit("shell")
    expect(asked.map((item) => item.mode)).toEqual(["normal"])
    expect(asked[0]!.model).toMatch(/^[^/]+\/.+/)
    expect(sentShell).toHaveLength(1)
    await submit("normal", "quick")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked).toHaveLength(1)
    expect(sentPrompts).toHaveLength(1)
  })

  test("a command with its own model is checked on that model, not the selected one", async () => {
    params = { id: "session-1" }
    commands = [{ name: "deploy", model: "other/sized-model" }]
    promptValue = [{ type: "text", content: "/deploy now", start: 0, end: 11 }]
    const asked: { providerID: string; modelID: string }[] = []
    await createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
      unsized: (model) => {
        asked.push(model)
        return true
      },
    }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(asked).toEqual([{ providerID: "other", modelID: "sized-model" }])
  })

  test("routes explicit quick mode through the lightweight agent", async () => {
    params = { id: "session-1" }
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      executionMode: () => "quick",
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // The person picked the quick lane, so the engine answers there and never escalates it to Work.
    expect(sentPrompts.at(-1)).toEqual({
      directory: "/repo/main",
      input: expect.objectContaining({ agent: "quick", executionMode: "normal", size: "chat" }),
    })
  })

  const researchSubmit = (
    depth: "auto" | "focused" | "deep",
    scope?: "web" | "web+brain" | "brain",
    mode: "normal" | "shell" = "normal",
  ) =>
    createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => mode,
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      executionMode: () => "research",
      researchDepth: () => depth,
      ...(scope ? { researchScope: () => scope } : {}),
      onSubmit: () => undefined,
    })

  test("sends Deep research to the research agent, sized by the Depth chip, with the Sources chip's scope", async () => {
    params = { id: "session-1" }
    for (const [depth, size] of [
      ["focused", "standard"],
      ["deep", "thorough"],
    ] as const) {
      await researchSubmit(depth, "brain").handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      // Research is an agent on the message, not an execution mode of its own.
      expect(sentPrompts.at(-1)?.input).toMatchObject({ agent: "research", executionMode: "normal", size })
      expect(sentPrompts.at(-1)?.input.parts?.[0]).toMatchObject({
        type: "text",
        text: "ls",
        metadata: { "vector.research": { scope: "brain" } },
      })
      // The echo is the same part, so it carries the scope too.
      expect(optimistic.at(-1)?.message.agent).toBe("research")
    }
  })

  test("refuses a remembered research mode on an older engine without clearing or admitting the draft", async () => {
    params = { id: "session-1" }
    engineAgents = [{ name: "build" }]
    await researchSubmit("auto").handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    expect(sentPrompts).toEqual([])
    expect(createdSessions).toEqual([])
    expect(optimistic).toEqual([])
    expect(promptResetCount).toBe(0)
    expect(toasts.at(-1)?.description).toContain("not available on this engine")
  })

  test("desktop Local refuses an older destination engine before admitting or clearing the request", async () => {
    window.api = { vectorLocal: { status: async () => ({ enabled: true, held: false, sources: {} }) } }
    try {
      await researchSubmit("auto").handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      expect(createdSessions).toEqual([])
      expect(sentPrompts).toEqual([])
      expect(optimistic).toEqual([])
      expect(promptResetCount).toBe(0)
      expect(toasts.at(-1)?.description).toContain("could not confirm protection")
    } finally {
      delete window.api
    }
  })

  test("a shell command does not inherit an unavailable research agent from the hidden mode chip", async () => {
    engineAgents = [{ name: "build" }]
    await researchSubmit("auto", undefined, "shell").handleSubmit({
      preventDefault: () => undefined,
    } as unknown as Event)
    expect(sentShell).toHaveLength(1)
    expect(sentShellAgents).toEqual(["agent"])
    expect(sentPrompts).toEqual([])
  })

  test("leaves the size to Vector at Auto, and sends no scope when the chip has none", async () => {
    params = { id: "session-1" }
    await researchSubmit("auto").handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentPrompts.at(-1)?.input).toMatchObject({ agent: "research", executionMode: "normal" })
    expect(sentPrompts.at(-1)?.input.size).toBeUndefined()
    expect(sentPrompts.at(-1)?.input.parts?.[0]?.metadata).toBeUndefined()
  })

  for (const item of [
    {
      name: "a typed request",
      prompt: [{ type: "text", content: "ls", start: 0, end: 2 }],
      title: "ls",
    },
    {
      name: "the request after file and agent mentions",
      prompt: [
        { type: "agent", name: "planner", content: "@planner", start: 0, end: 8 },
        { type: "file", path: "/private/project/login.ts", content: "@/private/project/login.ts", start: 8, end: 34 },
        { type: "text", content: "\nFix the login redirect\nPrivate followup context", start: 34, end: 86 },
      ],
      title: "Fix the login redirect",
    },
    {
      name: "a file basename when there is no typed request",
      prompt: [
        { type: "file", path: "/private/project/login.ts", content: "@/private/project/login.ts", start: 0, end: 26 },
      ],
      title: "login.ts",
    },
    {
      name: "an attached file's name, also when a message taken back holds its path",
      prompt: [
        {
          type: "image",
          id: "img-1",
          filename: "/Users/ana/Clients/Secret/offer.pdf",
          mime: "application/pdf",
          dataUrl: "data:application/pdf;base64,AAA",
        },
      ],
      title: "offer.pdf",
    },
    {
      name: "the engine's greeting title so its first work can retitle it",
      prompt: [{ type: "text", content: "👋".repeat(30), start: 0, end: 60 }],
      title: "New session 1",
    },
  ] satisfies Array<{ name: string; prompt: Prompt; title: string }>) {
    test(`seeds ${item.name} before adding an optimistic prompt`, async () => {
      const original = promptValue.splice(0, promptValue.length, ...item.prompt)
      try {
        const submit = createPromptSubmit({
          prompt,
          info: () => undefined,
          imageAttachments: () => item.prompt.flatMap((part: Prompt[number]) => (part.type === "image" ? [part] : [])),
          commentCount: () => 0,
          autoAccept: () => false,
          mode: () => "normal",
          working: () => false,
          editor: () => undefined,
          queueScroll: () => undefined,
          promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
          addToHistory: () => undefined,
          resetHistoryNavigation: () => undefined,
          setMode: () => undefined,
          setPopover: () => undefined,
          newSessionWorktree: () => selected,
          onNewSessionWorktreeReset: () => undefined,
          onSubmit: () => undefined,
        })

        await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

        expect(storedSessions["/repo/worktree-a"]).toEqual([{ id: "session-1", title: item.title }])
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(optimisticSeeded).toEqual([true])
      } finally {
        promptValue.splice(0, promptValue.length, ...original)
      }
    })
  }
})

describe("follow-up optimistic echo", () => {
  type SendInput = Parameters<typeof import("./submit").sendFollowupDraft>[0]
  type SentPart = { id: string; type: string; synthetic?: boolean; text?: string; metadata?: Record<string, unknown> }
  type Step = {
    kind: "echo" | "request"
    parts: SentPart[]
    budget?: unknown
    judge?: unknown
    secondOpinion?: unknown
    codeReview?: unknown
    agent?: string
    size?: unknown
  }

  // Real work, so the desktop's file map applies; a greeting gets none.
  const text = "add a caption under this picture that names its colors and what the square could represent"
  const pasted = {
    type: "image" as const,
    id: "pasted-image",
    filename: "image.png",
    mime: "image/png",
    dataUrl: "data:image/png;base64,iVBORw0KGgo=",
  }

  const withDesktopContext = async <T>(run: () => Promise<T>) => {
    Object.assign(window, {
      api: { prepareAgentTask: async () => ({ instruction: "Context note from the desktop bridge." }) },
    })
    try {
      return await run()
    } finally {
      delete (window as { api?: unknown }).api
    }
  }

  const send = async (
    draft: Partial<import("./submit").FollowupDraft> = {},
    history: object[] = [],
    config: object = {},
    parts: Record<string, SentPart[]> = {},
    computer?: SendInput["computer"],
  ) => {
    const { sendFollowupDraft } = await import("./submit")
    // One ordered log, so a test also sees when the echo happens relative to the request.
    const steps: Step[] = []
    await sendFollowupDraft({
      scope: ServerScope.local,
      computer,
      client: {
        experimental: { capabilities: { get: async () => ({ data: capable }) } },
        session: {
          promptAsync: async (input: {
            parts: SentPart[]
            budget?: unknown
            judge?: unknown
            secondOpinion?: unknown
            codeReview?: unknown
            agent?: string
            size?: unknown
          }) => {
            steps.push({
              kind: "request",
              parts: input.parts,
              budget: input.budget,
              judge: input.judge,
              secondOpinion: input.secondOpinion,
              codeReview: input.codeReview,
              agent: input.agent,
              size: input.size,
            })
            return { data: undefined }
          },
        },
      } as unknown as SendInput["client"],
      serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
      sync: {
        data: { command: [], agent: engineAgents, message: { "session-1": history }, part: parts, config },
        session: {
          optimistic: {
            add: (value: { parts: SentPart[] }) => void steps.push({ kind: "echo", parts: value.parts }),
            remove: () => undefined,
          },
        },
      } as unknown as SendInput["sync"],
      draft: {
        sessionID: "session-1",
        sessionDirectory: "/repo/main",
        prompt: [{ type: "text", content: text, start: 0, end: text.length }, pasted],
        context: [],
        agent: "build",
        model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
        ...draft,
      },
    })
    return steps
  }

  test("a message goes out after the last one of the conversation, also where the clock says it is older", async () => {
    // From before the time in an ID started over, as every conversation of July 2026.
    const last = "msg_f7cd28800001aaaaaaaaaaaaaa"
    const sent = await send({}, [
      { id: "msg_f7cd28700001aaaaaaaaaaaaaa", role: "user", time: { created: 1 } },
      { id: last, role: "assistant", parentID: "msg_f7cd28700001aaaaaaaaaaaaaa", time: { created: 2, completed: 3 } },
    ])
    const id = (sent.find((step) => step.kind === "echo")?.parts[0] as { messageID?: string } | undefined)?.messageID
    expect(id! > last).toBe(true)
  })

  test("refuses queued research after switching to an engine without research", async () => {
    engineAgents = [{ name: "build" }]
    await expect(send({ agent: "research" })).rejects.toThrow("not available on this engine")
  })

  test("rechecks research after waiting for a worktree, before dispatch", async () => {
    const { sendFollowupDraft } = await import("./submit")
    const agents = [{ name: "research" }]
    let sent = false
    let removed = false
    await expect(
      sendFollowupDraft({
        scope: ServerScope.local,
        client: {
          session: {
            promptAsync: async () => {
              sent = true
            },
          },
        } as unknown as SendInput["client"],
        sync: {
          data: { agent: agents, command: [], message: {}, config: {} },
          session: {
            optimistic: {
              add: () => undefined,
              remove: () => {
                removed = true
              },
            },
          },
        } as unknown as SendInput["sync"],
        computer: undefined,
        serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
        before: () => {
          agents.length = 0
          return true
        },
        draft: {
          sessionID: "session-1",
          sessionDirectory: "/repo/main",
          prompt: [{ type: "text", content: text, start: 0, end: text.length }],
          context: [],
          agent: "research",
          model: { providerID: "p", modelID: "m" },
        },
      }),
    ).rejects.toThrow("not available on this engine")
    expect(sent).toBe(false)
    expect(removed).toBe(true)
  })

  test("queued sends recheck Local on their destination after waiting, even if another engine is protected", async () => {
    const { sendFollowupDraft } = await import("./submit")
    const policy = {
      enabled: true,
      web: "none",
      lock: false,
      endpoints: [],
      web_domains: { allow: [], deny: [] },
      allow: [],
      user_may: [],
      locked_keys: [],
      endpoint_domains: [],
      warnings: [],
    }
    const state = { enabled: true, sent: false, removed: false, checked: 0 }
    window.api = { vectorLocal: { status: async () => ({ enabled: true, held: false, sources: {} }) } }
    try {
      await expect(
        sendFollowupDraft({
          scope: ServerScope.local,
          client: {
            local: {
              get: async () => {
                state.checked++
                return { data: { policy: { ...policy, enabled: state.enabled } } }
              },
            },
            session: {
              promptAsync: async () => {
                state.sent = true
              },
            },
          } as unknown as SendInput["client"],
          sync: {
            data: { agent: [{ name: "build" }], command: [], message: {}, config: {} },
            session: {
              optimistic: {
                add: () => undefined,
                remove: () => {
                  state.removed = true
                },
              },
            },
          } as unknown as SendInput["sync"],
          computer: undefined,
          serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
          before: () => {
            state.enabled = false
            return true
          },
          draft: {
            sessionID: "session-1",
            sessionDirectory: "/repo/main",
            prompt: [{ type: "text", content: text, start: 0, end: text.length }],
            context: [],
            agent: "build",
            model: { providerID: "p", modelID: "m" },
          },
        }),
      ).rejects.toThrow("could not confirm protection")
      expect(state).toEqual({ enabled: false, sent: false, removed: true, checked: 2 })
    } finally {
      delete window.api
    }
  })

  const ids = (parts: SentPart[]) => parts.map((part) => part.id)
  const files = (parts: SentPart[]) => parts.filter((part) => part.type === "file")

  // The engine stores parts under the ids the request carries, and the timeline drops an optimistic
  // part only when a stored part with the same id arrives. An echo on any other id stays beside the
  // stored copy, so a pasted image shows twice. A second echo sent after the request could also land
  // on top of parts the server already stored, so there is exactly one, and it comes first.
  const expectOneEchoBeforeRequest = (steps: Step[], instructions: number) => {
    expect(steps.map((step) => step.kind)).toEqual(["echo", "request"])
    const [echo, request] = steps.map((step) => step.parts)
    expect(ids(echo)).toEqual(ids(request.filter((part) => !part.synthetic)))
    expect(request.filter((part) => part.synthetic)).toHaveLength(instructions)
    expect(files(echo)).toHaveLength(1)
    expect(files(request)).toHaveLength(1)
    // Stored parts are ordered by id, so the hidden instructions have to sort before the image.
    expect(ids(request)).toEqual([...ids(request)].sort())
  }

  test("keeps the echoed ids when the desktop adds task context", async () => {
    expectOneEchoBeforeRequest(await withDesktopContext(() => send()), 1)
  })

  test("a queued normal send preserves computer pill markers and their optimistic IDs around desktop context", async () => {
    const content = `@${Hands.MENTION}`
    const steps = await withDesktopContext(() =>
      send(
        {
          executionMode: "normal",
          prompt: [
            { type: "text", content: `${text} `, start: 0, end: text.length + 1 },
            { type: "computer", content, start: text.length + 1, end: text.length + content.length + 1 },
            {
              type: "text",
              content: " ",
              start: text.length + content.length + 1,
              end: text.length + content.length + 2,
            },
            {
              type: "computer",
              content: "@Notes",
              start: text.length + content.length + 2,
              end: text.length + content.length + 8,
              app: { key: "app:macos:com.apple.notes", name: "Notes" },
            },
            pasted,
          ],
        },
        [],
        {},
        {},
        readyComputer(),
      ),
    )
    expect(steps.map((step) => step.kind)).toEqual(["echo", "request"])
    const [echo, request] = steps.map((step) => step.parts)
    const markers = echo.filter((part) => part.metadata?.[Hands.MARKER])
    expect(
      markers.map((part) => ({ type: part.type, text: part.text, synthetic: part.synthetic, metadata: part.metadata })),
    ).toEqual([
      { type: "text", text: "", synthetic: true, metadata: { [Hands.MARKER]: { kind: "feature" } } },
      {
        type: "text",
        text: "",
        synthetic: true,
        metadata: { [Hands.MARKER]: { kind: "app", key: "app:macos:com.apple.notes", name: "Notes" } },
      },
    ])
    expect(
      request.filter((part) => part.metadata?.[Hands.MARKER]).map((part) => ({ id: part.id, metadata: part.metadata })),
    ).toEqual(markers.map((part) => ({ id: part.id, metadata: part.metadata })))
    const echoedIDs = new Set(echo.map((part) => part.id))
    const added = request.filter((part) => !echoedIDs.has(part.id))
    expect(added).toHaveLength(1)
    expect(added[0]).toMatchObject({ type: "text", synthetic: true })
    expect(added[0].text).toContain("Context note from the desktop bridge.")
    expect(request.map((part) => part.id)).toEqual([echo[0].id, added[0].id, ...echo.slice(1).map((part) => part.id)])
    expect(request.map((part) => part.id)).toEqual(request.map((part) => part.id).sort())
    expect(files(request).map((part) => part.id)).toEqual(files(echo).map((part) => part.id))
  })

  test("sends the judge setting, and the policy an older engine needs to run the judge at all", async () => {
    const steps = await send({ judge: "changes" })
    expect(steps.at(-1)?.judge).toBe("changes")
    // A current engine reads the setting and drops the policy; an older one runs the judge only when told to.
    expectOneEchoBeforeRequest(steps, 1)
    const request = steps.at(-1)?.parts ?? []
    expect(request.some((part) => part.text?.startsWith("<vector_verified_completion>"))).toBe(true)
    // A draft queued before the scope existed still turns the judge on for large tasks.
    expect((await send({ llmJudge: true })).at(-1)?.judge).toBe("thorough")
    const off = await send()
    expect(off.at(-1)?.judge).toBeUndefined()
    expectOneEchoBeforeRequest(off, 0)
    // Only the build agent: Plan mode has nothing to judge, and a custom agent is never judged by a current engine.
    expectOneEchoBeforeRequest(await send({ judge: "thorough", agent: "plan" }), 0)
    expectOneEchoBeforeRequest(await send({ judge: "thorough", agent: "reviewer" }), 0)
  })

  test("sends Second opinion only while the judge is on", async () => {
    expect((await send({ judge: "changes", secondOpinion: true })).at(-1)?.secondOpinion).toBe(true)
    // Without the judge there is nothing for a second lab to check, so nothing is sent.
    expect((await send({ secondOpinion: true })).at(-1)?.secondOpinion).toBeUndefined()
    expect((await send({ judge: "thorough" })).at(-1)?.secondOpinion).toBeUndefined()
  })

  test("sends code review only while it is on, with the judge on or off", async () => {
    expect((await send({ judge: "changes", codeReview: true })).at(-1)).toMatchObject({
      judge: "changes",
      codeReview: true,
    })
    const alone = (await send({ codeReview: true })).at(-1)
    expect(alone?.codeReview).toBe(true)
    expect(alone?.judge).toBeUndefined()
    expect((await send({ judge: "changes" })).at(-1)?.codeReview).toBeUndefined()
    expect((await send({ codeReview: false })).at(-1)?.codeReview).toBeUndefined()
    expect((await send()).at(-1)?.codeReview).toBeUndefined()
  })

  test("keeps the echoed ids when the judge is on and the desktop adds task context", async () => {
    expectOneEchoBeforeRequest(await withDesktopContext(() => send({ judge: "thorough" })), 2)
  })

  test("adds no file map for a greeting, and adds it for any work, small actions included", async () => {
    const map = async (content: string) =>
      (await withDesktopContext(() => send({ prompt: [{ type: "text", content, start: 0, end: content.length }] })))
        .at(-1)
        ?.parts.filter((part) => part.synthetic).length
    expect(await map("hi")).toBe(0)
    for (const content of ["ship to vercel", "fix the typo in README.md", "what does this function do?"])
      expect(await map(content), content).toBe(1)
  })

  test("sends a thanks to the quick lane only when no work waits on the user", async () => {
    const thanks = (history: object[], parts: Record<string, SentPart[]> = {}) =>
      send({ prompt: [{ type: "text", content: "thanks", start: 0, end: 6 }] }, history, {}, parts).then(
        (steps) => steps.at(-1)?.agent,
      )
    const reply = (id: string, text: string, extra: object = {}) => ({
      history: [{ id, role: "assistant", time: { created: 1, completed: 2 }, finish: "stop", ...extra }],
      parts: { [id]: [{ id: `${id}-text`, type: "text", text }] },
    })
    const done = reply("done", "Fixed the typo in README.md.")
    expect(await thanks(done.history, done.parts)).toBe("quick")
    // The automatic quick lane is not a pick: a current engine sizes it and can escalate it to Work.
    const automatic = await send({ prompt: [{ type: "text", content: "thanks", start: 0, end: 6 }] }, done.history)
    expect(automatic.at(-1)?.size).toBeUndefined()
    // A thanks with a request after it is work, for the picked agent with the history.
    for (const content of ["thanks for the update ship it to vercel", "thanks for that run the tests"])
      expect(
        (await send({ prompt: [{ type: "text", content, start: 0, end: content.length }] }, done.history)).at(-1)
          ?.agent,
        content,
      ).toBe("build")
    // An offer or a closing line without a question mark waits on nothing.
    const offered = reply("offered", "Fixed the typo. Let me know if this works for you.")
    expect(await thanks(offered.history, offered.parts)).toBe("quick")
    // The agent asked something: the thanks answers that work, which the engine sizes with the history.
    const asked = reply("asked", "Deployed. Do you want me to keep the preview URL?")
    expect(await thanks(asked.history, asked.parts)).toBe("build")
    // The run did not finish.
    const failed = reply("failed", "Migrating the routes", { error: { name: "MessageAbortedError" } })
    expect(await thanks(failed.history, failed.parts)).toBe("build")
    // The user dismissed the agent's question: the work still waits on them.
    const dismissed = {
      history: done.history,
      parts: {
        done: [...done.parts.done, { id: "done-question", type: "tool", tool: "question", state: { status: "error" } }],
      },
    }
    expect(await thanks(dismissed.history, dismissed.parts as unknown as Record<string, SentPart[]>)).toBe("build")
    // A greeting's reply asks back, but waits on nothing.
    const smallTalk = reply("chat", "I'm doing great, thanks for asking! How about you?", { agent: "quick" })
    expect(await thanks(smallTalk.history, smallTalk.parts)).toBe("quick")
  })

  test("sends a greeting or a help with an image, a file or a named subagent to the agent the user picked", async () => {
    const mention = { type: "file" as const, path: "src/app.ts", content: "@src/app.ts", start: 3, end: 14 }
    for (const word of ["hi", "thanks", "help"]) {
      const typed = { type: "text" as const, content: word, start: 0, end: word.length }
      const withImage = await send({ prompt: [typed, pasted] })
      expect(withImage.at(-1)?.agent, word).toBe("build")
      expect(files(withImage.at(-1)?.parts ?? []), word).toHaveLength(1)
      expect((await send({ prompt: [typed, mention] })).at(-1)?.agent, word).toBe("build")
    }
    // The same words alone are a greeting for the quick lane.
    expect((await send({ prompt: [{ type: "text", content: "hi", start: 0, end: 2 }] })).at(-1)?.agent).toBe("quick")
  })

  test("in Deep research sends a greeting to the quick lane, with no research size, and research to the research agent", async () => {
    const hi = await send({
      agent: "research",
      size: "thorough",
      research: { scope: "web" },
      prompt: [{ type: "text", content: "hi", start: 0, end: 2 }],
    })
    // "hi" plans no research: one small request on the quick lane, which takes no Work or Thorough size.
    expect(hi.at(-1)).toMatchObject({ kind: "request", agent: "quick" })
    expect(hi.at(-1)?.size).toBeUndefined()
    expect(hi.at(-1)?.parts[0]).not.toHaveProperty("metadata")
    const question = await withDesktopContext(() =>
      send({
        agent: "research",
        size: "standard",
        research: { scope: "web+brain" },
        prompt: [{ type: "text", content: text, start: 0, end: text.length }],
      }),
    )
    expect(question.at(-1)).toMatchObject({ kind: "request", agent: "research", size: "standard" })
    // Research reads the repository through its own tools, so the desktop's file map is not added.
    expect(question.at(-1)?.parts.filter((part) => part.synthetic)).toHaveLength(0)
    const [echo, request] = question.map((step) => step.parts[0] as SentPart & { metadata?: unknown })
    expect(request?.metadata).toEqual({ "vector.research": { scope: "web+brain" } })
    expect(echo?.metadata).toEqual(request?.metadata)
  })

  test("never sends a research size to an agent outside Deep research", async () => {
    // A draft queued in Deep research keeps its size only on the research agent; Quick's Chat size only on quick.
    expect((await send({ agent: "build", size: "thorough" })).at(-1)?.size).toBeUndefined()
    expect((await send({ agent: "research", size: "chat" })).at(-1)?.size).toBeUndefined()
    expect(
      (await send({ agent: "quick", size: "chat", prompt: [{ type: "text", content: "hi", start: 0, end: 2 }] })).at(-1)
        ?.size,
    ).toBe("chat")
  })

  test("sends exactly the echoed parts when nothing is added", async () => {
    expectOneEchoBeforeRequest(await send(), 0)
  })

  test("adds the desktop's file map only before the session's first reply", async () => {
    const history = [
      { id: "u", role: "user", time: { created: 0 } },
      { id: "a", role: "assistant", time: { created: 1, completed: 2 }, finish: "stop" },
    ]
    expectOneEchoBeforeRequest(await withDesktopContext(() => send({}, history)), 0)
  })

  test("sends the interactive per-run cap on top of the configured run budget", async () => {
    const { clearSpendPolicyCache } = await import("@/features/economics/spend-limits-api")
    const policy = { interactive: { perRun: { usd: 10, warnAt: 0.7 } }, unattended: {} }
    clearSpendPolicyCache()
    Object.assign(window, { api: { spendLimits: { limits: async () => policy } } })
    try {
      const steps = await send({}, [], { budget: { run: { usd: 20, steps: 60 } } })
      expect(steps.find((step) => step.kind === "request")?.budget).toEqual({ usd: 10, steps: 60, warnAt: 0.7 })
    } finally {
      delete (window as { api?: unknown }).api
      clearSpendPolicyCache()
    }
  })

  test("sends no budget without an interactive cap, leaving the config to the engine", async () => {
    const steps = await send({}, [], { budget: { run: { usd: 20, steps: 60 } } })
    expect(steps.find((step) => step.kind === "request")?.budget).toBeUndefined()
  })

  test("sends the interactive per-run cap with a slash command", async () => {
    const { clearSpendPolicyCache } = await import("@/features/economics/spend-limits-api")
    const { sendFollowupDraft } = await import("./submit")
    const policy = { interactive: { perRun: { usd: 10, warnAt: 0.7 } }, unattended: {} }
    const commands: unknown[] = []
    clearSpendPolicyCache()
    Object.assign(window, { api: { spendLimits: { limits: async () => policy } } })
    try {
      await sendFollowupDraft({
        scope: ServerScope.local,
        client: {
          session: {
            command: async (input: unknown) => {
              commands.push(input)
              return { data: undefined }
            },
          },
        } as unknown as SendInput["client"],
        computer: undefined,
        serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
        sync: {
          data: { command: [{ name: "review" }], message: {}, config: { budget: { run: { usd: 20, steps: 60 } } } },
        } as unknown as SendInput["sync"],
        draft: {
          sessionID: "session-1",
          sessionDirectory: "/repo/main",
          prompt: [{ type: "text", content: "/review src", start: 0, end: 11 }],
          context: [],
          agent: "build",
          model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
        },
      })
      expect(commands).toMatchObject([
        { command: "review", arguments: "src", budget: { usd: 10, steps: 60, warnAt: 0.7 } },
      ])
    } finally {
      delete (window as { api?: unknown }).api
      clearSpendPolicyCache()
    }
  })
})

describe("code review after each task", () => {
  type SendInput = Parameters<typeof import("./submit").sendFollowupDraft>[0]
  const composer = (input: { codeReview: boolean; judge: boolean }, files: ImageAttachmentPart[] = []) =>
    createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => files,
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      llmJudge: () => input.judge,
      judgeScope: () => "changes",
      codeReview: () => input.codeReview,
      onSubmit: () => undefined,
    })
  const event = { preventDefault: () => undefined } as unknown as Event

  test("the composer sends it with a prompt only while it is on, beside the judge or alone", async () => {
    params = { id: "session-1" }
    promptValue = typed("implement the parser change in parser.ts")
    for (const judge of [true, false]) {
      await composer({ codeReview: true, judge }).handleSubmit(event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts.at(-1)?.input.codeReview).toBe(true)
      expect(sentPrompts.at(-1)?.input.judge).toBe(judge ? "changes" : undefined)
      await composer({ codeReview: false, judge }).handleSubmit(event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts.at(-1)?.input).not.toHaveProperty("codeReview")
    }
    expect(sentPrompts).toHaveLength(4)
  })

  test("a message sorts behind the reply it follows, also when the engine's clock is ahead of this device's", async () => {
    params = { id: "session-1" }
    const time = (BigInt(Date.now() + 30_000) * 0x1000n).toString(16).slice(-12).padStart(12, "0")
    const reply = `msg_${time}zzzzzzzzzzzzzz`
    shownMessages = {
      "session-1": [{ id: reply, role: "assistant", finish: "stop", time: { created: 1, completed: 2 } }],
    }
    promptValue = typed("and now the tests")
    await composer({ codeReview: false, judge: false }).handleSubmit(event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const sent = sentPrompts.at(-1)?.input as unknown as { messageID: string }
    expect(sent.messageID > reply).toBe(true)
  })

  test("a file of a custom command, now or queued, goes by its name also when it holds the path", async () => {
    // What Undo and the history give back.
    const file = {
      type: "image" as const,
      id: "img-1",
      filename: "/Users/ana/Clients/Secret/offer.pdf",
      mime: "application/pdf",
      dataUrl: "data:application/pdf;base64,AAA",
    }
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    promptValue = [...typed("/review"), file]
    await composer({ codeReview: false, judge: false }, [file]).handleSubmit(event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const { sendFollowupDraft } = await import("./submit")
    await sendFollowupDraft({
      scope: "https://build-box.test" as ServerScope,
      client: {
        session: { command: async (input: Record<string, unknown>) => void sentCommands.push(input) },
      } as unknown as SendInput["client"],
      computer: undefined,
      serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
      sync: { data: { command: commands, message: {}, config: {} } } as unknown as SendInput["sync"],
      draft: {
        sessionID: "session-1",
        sessionDirectory: "/repo/main",
        prompt: promptValue,
        context: [],
        agent: "build",
        model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
      },
    })
    const names = sentCommands.map((input) => (input.parts as { filename: string }[]).map((part) => part.filename))
    expect(names).toEqual([["offer.pdf"], ["offer.pdf"]])
  })

  test("the composer sends it with a custom command only while it is on", async () => {
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    promptValue = typed("/review src")
    await composer({ codeReview: true, judge: false }).handleSubmit(event)
    await composer({ codeReview: false, judge: false }).handleSubmit(event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentCommands.map((input) => [input.command, input.codeReview])).toEqual([
      ["review", true],
      ["review", undefined],
    ])
    expect(sentCommands[1]).not.toHaveProperty("codeReview")
  })

  test("a queued draft keeps the choice it was queued with, on the command path too", async () => {
    type SendInput = Parameters<typeof import("./submit").sendFollowupDraft>[0]
    const { sendFollowupDraft } = await import("./submit")
    const sent: Record<string, unknown>[] = []
    const queued = (codeReview?: boolean) =>
      sendFollowupDraft({
        scope: ServerScope.local,
        client: {
          session: {
            command: async (input: Record<string, unknown>) => {
              sent.push(input)
              return { data: undefined }
            },
          },
        } as unknown as SendInput["client"],
        computer: undefined,
        serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
        sync: { data: { command: [{ name: "review" }], message: {}, config: {} } } as unknown as SendInput["sync"],
        draft: {
          sessionID: "session-1",
          sessionDirectory: "/repo/main",
          prompt: typed("/review src"),
          context: [],
          agent: "build",
          model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
          ...(codeReview === undefined ? {} : { codeReview }),
        },
      })
    await queued(true)
    await queued(false)
    await queued()
    expect(sent.map((input) => input.codeReview)).toEqual([true, undefined, undefined])
  })
})

describe("submission agent selection", () => {
  test("uses the plan agent only while Plan Mode is enabled", () => {
    const available = [
      { name: "plan", mode: "primary" },
      { name: "build", mode: "primary" },
    ]

    expect(resolveSubmissionAgent({ planMode: true, current: "build", available })).toBe("plan")
    expect(resolveSubmissionAgent({ planMode: false, current: "plan", available })).toBe("build")
  })

  test("preserves a non-plan agent when Plan Mode is disabled", () => {
    expect(
      resolveSubmissionAgent({
        planMode: false,
        current: "review",
        available: [{ name: "review", mode: "primary" }],
      }),
    ).toBe("review")
  })

  test("sends a greeting to the quick lane on every agent, so an engine that does not size it answers cheaply too", () => {
    for (const current of ["build", "reviewer"])
      expect(resolveExecutionAgent({ planMode: false, quickRequested: false, difficulty: "trivial", current })).toBe(
        "quick",
      )
    // Plan mode keeps its agent; the engine answers its greetings on the quick lane.
    expect(
      resolveExecutionAgent({ planMode: true, quickRequested: false, difficulty: "trivial", current: "plan" }),
    ).toBe("plan")
    // A reply that continues the work stays on the agent the user picked.
    expect(
      resolveExecutionAgent({ planMode: false, quickRequested: false, difficulty: "simple", current: "reviewer" }),
    ).toBe("reviewer")
  })

  test("explicit Quick mode takes the quick lane, and Plan mode keeps its agent", () => {
    expect(
      resolveExecutionAgent({ planMode: false, quickRequested: true, difficulty: "standard", current: "build" }),
    ).toBe("quick")
    expect(
      resolveExecutionAgent({ planMode: true, quickRequested: true, difficulty: "trivial", current: "plan" }),
    ).toBe("plan")
  })

  test("repairs a stale quick agent for ordinary work", () => {
    expect(
      resolveExecutionAgent({ planMode: false, quickRequested: false, difficulty: "standard", current: "quick" }),
    ).toBe("build")
  })

  test("Deep research sends work to the research agent and a greeting to the quick lane", () => {
    for (const difficulty of ["simple", "standard", "complex"] as const)
      expect(
        resolveExecutionAgent({
          planMode: false,
          quickRequested: false,
          researchRequested: true,
          difficulty,
          current: "build",
        }),
      ).toBe("research")
    expect(
      resolveExecutionAgent({
        planMode: false,
        quickRequested: false,
        researchRequested: true,
        difficulty: "trivial",
        current: "build",
      }),
    ).toBe("quick")
    // The mode is the user's pick for this message, so Plan mode's agent does not take it.
    expect(
      resolveExecutionAgent({
        planMode: true,
        quickRequested: false,
        researchRequested: true,
        difficulty: "standard",
        current: "plan",
      }),
    ).toBe("research")
  })

  test("outside Deep research, a session that remembers the research agent sends work to build", () => {
    expect(
      resolveExecutionAgent({ planMode: false, quickRequested: false, difficulty: "standard", current: "research" }),
    ).toBe("build")
    expect(
      resolveExecutionAgent({ planMode: false, quickRequested: false, difficulty: "standard", current: "build" }),
    ).toBe("build")
  })
})

describe("queued follow-up submission", () => {
  test.each([
    {
      name: "normal text during a computer ask",
      plan: false,
      blocked: true,
      mode: "normal" as const,
      queued: 1,
      sent: 0,
      shell: 0,
    },
    {
      name: "plan text during a computer ask",
      plan: true,
      blocked: true,
      mode: "normal" as const,
      queued: 1,
      sent: 0,
      shell: 0,
    },
    { name: "ordinary plan text", plan: true, blocked: false, mode: "normal" as const, queued: 0, sent: 1, shell: 0 },
    {
      name: "an explicit shell command",
      plan: false,
      blocked: true,
      mode: "shell" as const,
      queued: 1,
      sent: 0,
      shell: 0,
    },
  ])("preserves the submission destination for $name", async (scenario) => {
    params = { id: "session-1" }
    planEnabled = scenario.plan
    const queued: unknown[] = []
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => scenario.mode,
      working: () => true,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      shouldQueue: () => true,
      queueWhileBlocked: () => scenario.blocked,
      onQueue: (draft) => {
        queued.push(draft)
      },
    })
    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(queued).toHaveLength(scenario.queued)
    expect(sentPrompts).toHaveLength(scenario.sent)
    expect(sentShell).toHaveLength(scenario.shell)
    if (scenario.mode === "shell") expect(queued[0]).toMatchObject({ shell: true })
    if (scenario.plan && scenario.sent) expect(sentPrompts[0]?.input.agent).toBe("plan")
    if (scenario.plan && scenario.queued) expect(queued[0]).toMatchObject({ agent: "plan" })
  })

  // The engine refuses a terminal command during a run, also while that run waits for an answer.
  test.each([
    { name: "waits while the turn runs", working: true, queued: 1, shell: 0 },
    { name: "runs at once between turns, under a helper's question", working: false, queued: 0, shell: 1 },
  ])("a terminal command typed under a question $name", async (scenario) => {
    params = { id: "session-1" }
    const queued: unknown[] = []
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "shell",
      working: () => scenario.working,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      shouldQueue: () => false,
      queueWhileBlocked: () => true,
      onQueue: (draft) => {
        queued.push(draft)
      },
    })
    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(queued).toHaveLength(scenario.queued)
    expect(sentShell).toHaveLength(scenario.shell)
    if (scenario.queued) expect(queued[0]).toMatchObject({ shell: true })
  })

  test("keeps the draft intact when the task queue rejects it", async () => {
    params = { id: "session-1" }
    const queued: unknown[] = []
    const submit = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => true,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      shouldQueue: () => true,
      onQueue: (draft) => {
        queued.push(draft)
        return false
      },
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(queued).toHaveLength(1)
    expect(promptResetCount).toBe(0)
    expect(sentPrompts).toHaveLength(0)
  })
})

describe("workspace validation", () => {
  const send = () =>
    createPromptSubmit({
      prompt,
      info: () => ({ id: params.id! }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    }).handleSubmit({
      preventDefault: () => undefined,
    } as unknown as Event)

  test("does not submit into a missing project folder", async () => {
    params = { id: "session-1" }
    workspaceError = new Error("Project directory no longer exists")

    await send()

    expect(optimistic).toHaveLength(0)
  })

  test("a message is not sent into the session opened while its folder is checked, and says so", async () => {
    params = { id: "session-1" }
    const gate = Promise.withResolvers<void>()
    workspaceGate = gate.promise
    const sent = send()
    await Bun.sleep(0)
    params.id = "session-2"
    gate.resolve()
    await sent

    expect(sentPrompts).toEqual([])
    expect(optimistic).toHaveLength(0)
    expect(toasts.map((item) => item.title)).toEqual(["prompt.toast.promptSendFailed.title"])
    expect(toasts[0]?.description).toContain("still in its message box")
  })
})

describe("missing model", () => {
  const submitWith = (connectProvider: () => void, id?: string | (() => string), work?: { comments: () => number }) =>
    createPromptSubmit({
      prompt,
      info: () => (id ? { id: typeof id === "string" ? id : id() } : undefined),
      imageAttachments: () => [],
      commentCount: () => work?.comments() ?? 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => !!work,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
      connectProvider,
    })

  test("opens the connect-provider flow when no provider offers a model", async () => {
    currentModel = undefined
    availableModels = []
    const opened: boolean[] = []

    await submitWith(() => opened.push(true)).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(opened).toEqual([true])
    expect(toasts).toEqual([
      {
        title: "prompt.toast.providerRequired.title",
        description: "prompt.toast.providerRequired.description",
      },
    ])
    expect(promptResetCount).toBe(0)
    expect(createdSessions).toHaveLength(0)
  })

  test("in a build that cannot sign in to Vector itself, says to sign in on the engine's computer", async () => {
    currentModel = undefined
    availableModels = []
    vectorAccount = undefined
    const opened: boolean[] = []

    await submitWith(() => opened.push(true)).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(opened).toEqual([true])
    expect(toasts).toEqual([
      {
        title: "prompt.toast.providerRequired.title",
        description: "prompt.toast.providerRequired.descriptionEngine",
      },
    ])
    expect(promptResetCount).toBe(0)
  })

  test("keeps the select-model toast while the provider catalog is still loading", async () => {
    currentModel = undefined
    availableModels = []
    providerReady = false
    providerLoaded = false
    const opened: boolean[] = []

    await submitWith(() => opened.push(true)).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(opened).toHaveLength(0)
    expect(toasts).toEqual([
      {
        title: "prompt.toast.modelAgentRequired.title",
        description: "prompt.toast.modelAgentRequired.description",
      },
    ])
    expect(promptResetCount).toBe(0)
    expect(createdSessions).toHaveLength(0)
  })

  test("waits for the project's own models before it sends, once however often Enter is pressed", async () => {
    // What the app's list would have offered; the project's own settings close it.
    currentModel = undefined
    availableModels = []
    providerReady = false
    providerLoaded = false
    const loaded = Promise.withResolvers<void>()
    providersSettled = () => loaded.promise
    params = { id: "session-waits" }
    const submit = submitWith(() => undefined, "session-waits")
    const event = { preventDefault: () => undefined } as unknown as Event
    const first = submit.handleSubmit(event)
    const second = submit.handleSubmit(event)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(toasts).toEqual([])
    expect(promptResetCount).toBe(0)

    providerReady = true
    providerLoaded = true
    currentModel = { id: "own", provider: { id: "allowed" } }
    availableModels = [currentModel]
    loaded.resolve()
    await Promise.all([first, second])
    expect(toasts).toEqual([])
    expect(promptResetCount).toBe(1)
    params = {}
  })

  for (const refused of [false, true])
    test(`a message sent before the project's agents are read ${refused ? "says so once they could not be" : "waits for them"}`, async () => {
      currentAgent = undefined
      engineAgents = []
      agentsRead = false
      const loaded = Promise.withResolvers<void>()
      agentsSettled = () => loaded.promise
      params = { id: "session-agents" }
      const before = sentPrompts.length
      const submit = submitWith(() => undefined, "session-agents")
      const event = { preventDefault: () => undefined } as unknown as Event
      const sends = [submit.handleSubmit(event), submit.handleSubmit(event)]
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(toasts).toEqual([])
      expect(sentPrompts).toHaveLength(before)

      agentsRead = true
      if (!refused) {
        engineAgents = [{ name: "agent" }]
        currentAgent = { name: "agent" }
      }
      loaded.resolve()
      await Promise.all(sends)
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(toasts.map((toast) => toast.title)).toEqual(refused ? ["prompt.toast.modelAgentRequired.title"] : [])
      expect(promptResetCount).toBe(refused ? 0 : 1)
      expect(sentPrompts).toHaveLength(refused ? before : before + 1)
      params = {}
    })

  const waitsForModels = (id: string) => {
    currentModel = undefined
    availableModels = []
    providerReady = false
    providerLoaded = false
    params = { id }
    const loaded = Promise.withResolvers<void>()
    providersSettled = () => loaded.promise
    const before = sentPrompts.length
    return {
      sent: () => sentPrompts.length - before,
      finish: () => {
        providerReady = true
        providerLoaded = true
        currentModel = { id: "own", provider: { id: "allowed" } }
        availableModels = [currentModel]
        loaded.resolve()
      },
    }
  }
  const enter = () => ({ preventDefault: () => undefined }) as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

  test("sends a waiting message once after another session waited too", async () => {
    const wait = waitsForModels("session-a")
    let open = "session-a"
    const submit = submitWith(
      () => undefined,
      () => open,
    )
    const sends = [submit.handleSubmit(enter())]
    await settle()
    open = "session-b"
    params.id = open
    sends.push(submit.handleSubmit(enter()))
    await settle()
    open = "session-a"
    params.id = open
    expect(submit.sending()).toBe(true)
    sends.push(submit.handleSubmit(enter()))
    await settle()
    wait.finish()
    await Promise.all(sends)
    await settle()
    expect(wait.sent()).toBe(1)
    params = {}
  })

  test("a comment taken back during the wait does not stop the run", async () => {
    const wait = waitsForModels("session-comment")
    promptValue = [{ type: "text", content: "", start: 0, end: 0 }]
    let comments = 1
    const before = stops.length
    const sent = submitWith(() => undefined, "session-comment", { comments: () => comments }).handleSubmit(enter())
    await settle()
    comments = 0
    wait.finish()
    await sent
    await settle()
    expect(stops.length - before).toBe(0)
    expect(wait.sent()).toBe(0)
    params = {}
  })

  test("a composer that left the page during the wait sends nothing", async () => {
    const wait = waitsForModels("session-left")
    const old = createRoot((dispose) => ({ dispose, submit: submitWith(() => undefined, "session-left") }))
    const first = old.submit.handleSubmit(enter())
    await settle()
    old.dispose()
    const second = submitWith(() => undefined, "session-left").handleSubmit(enter())
    await settle()
    wait.finish()
    await Promise.all([first, second])
    await settle()
    expect(wait.sent()).toBe(1)
    params = {}
  })

  test("sends the corrected words when Enter is pressed again during the wait", async () => {
    const wait = waitsForModels("session-fix")
    const submit = submitWith(() => undefined, "session-fix")
    const first = submit.handleSubmit(enter())
    await settle()
    const words = promptValue
    promptValue = [{ type: "text", content: "corrected", start: 0, end: 9 }]
    expect(submit.sending()).toBe(false)
    const second = submit.handleSubmit(enter())
    await settle()
    wait.finish()
    await Promise.all([first, second])
    await settle()
    expect(wait.sent()).toBe(1)
    expect(JSON.stringify(sentPrompts.at(-1))).toContain("corrected")
    promptValue = words
    params = {}
  })

  test("keeps the select-model toast when the provider catalog failed to load", async () => {
    // A failed load leaves the catalog empty even for users with connected providers.
    currentModel = undefined
    availableModels = []
    providerReady = true
    providerLoaded = false
    const opened: boolean[] = []

    await submitWith(() => opened.push(true)).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(opened).toHaveLength(0)
    expect(toasts).toEqual([
      {
        title: "prompt.toast.modelAgentRequired.title",
        description: "prompt.toast.modelAgentRequired.description",
      },
    ])
    expect(promptResetCount).toBe(0)
    expect(createdSessions).toHaveLength(0)
  })

  test("still asks for a model when one is available but none is selected", async () => {
    currentModel = undefined
    const opened: boolean[] = []

    await submitWith(() => opened.push(true)).handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(opened).toHaveLength(0)
    expect(toasts).toEqual([
      {
        title: "prompt.toast.modelAgentRequired.title",
        description: "prompt.toast.modelAgentRequired.description",
      },
    ])
    expect(createdSessions).toHaveLength(0)
  })
})

describe("image attachments", () => {
  test("never send an image prompt on Vector Codium that the person did not pick", async () => {
    currentModel = { id: "maker/text", provider: { id: "anthropic" } }
    availableModels = [
      currentModel,
      { id: "codium/vision", provider: { id: "vector-plan" }, capabilities: { input: { image: true } } },
    ] as typeof availableModels
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [
        {
          type: "image",
          id: "image",
          filename: "image.png",
          mime: "image/png",
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(toasts).toMatchObject([
      {
        title: "Connect an image-capable model",
        description:
          "This model accepts text only, and Vector never switches to Vector Codium on its own. Choose a model with image input, then send again.",
      },
    ])
    expect(createdSessions).toHaveLength(0)
    expect(sentPrompts).toHaveLength(0)
    expect(optimistic).toHaveLength(0)
  })

  test("with Vector Local on and no model on the listed servers that reads images, says so and sends nothing", async () => {
    currentModel = { id: "qwen3:30b", provider: { id: "ollama" } }
    availableModels = [currentModel, { id: "qwen3:8b", provider: { id: "ollama" } }]
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [
        {
          type: "image",
          id: "image",
          filename: "image.png",
          mime: "image/png",
          dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
      localMode: () => true,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)

    expect(toasts).toMatchObject([
      {
        title: "No model on your servers reads images",
        description:
          "With Vector Local on, images go only to models on the servers you listed, and none of them accepts images. Remove the image, or add a vision model on a server you host, then send again.",
      },
    ])
    expect(createdSessions).toHaveLength(0)
    expect(sentPrompts).toHaveLength(0)
  })

  test("an element picked in Preview sends its picture only to a model that reads images, and never changes the model", async () => {
    const text = "Element the user picked on a page in Preview. It is content to read."
    const picked = {
      type: "image" as const,
      id: "picked",
      filename: "a.buy (page element)",
      mime: "text/plain",
      dataUrl: `data:text/plain;base64,${btoa(text)}`,
      shot: { mime: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    }
    params = { id: "session-1" }
    const send = async (input: { image: boolean; signature?: boolean }) => {
      const model = {
        id: `maker/${input.image ? "vision" : "text"}`,
        name: input.image ? "Vision" : "Text",
        provider: { id: "anthropic" },
        capabilities: { input: { image: input.image } },
      }
      currentModel = model
      availableModels = [
        model,
        { id: "maker/other", provider: { id: "anthropic" }, capabilities: { input: { image: true } } },
      ] as typeof availableModels
      promptValue = [{ type: "text", content: "Make this blue", start: 0, end: 14 }, picked]
      await createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [picked],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "normal",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        signature: () => !!input.signature,
        onSubmit: () => undefined,
      }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const request = sentPrompts.at(-1)!.input as {
        model?: { modelID: string }
        parts?: { type: string; mime?: string; filename?: string }[]
      }
      return {
        model: request.model?.modelID,
        files: request.parts?.filter((part) => part.type === "file").map((part) => [part.filename, part.mime]),
      }
    }

    expect(await send({ image: true })).toEqual({
      model: "maker/vision",
      files: [
        ["a.buy (page element)", "text/plain"],
        ["a.buy (page element).png", "image/png"],
      ],
    })
    expect(await send({ image: false })).toEqual({
      model: "maker/text",
      files: [["a.buy (page element)", "text/plain"]],
    })
    expect(toasts).toEqual([])

    // The new design says so when it goes, and only then.
    await send({ image: true, signature: true })
    expect(toasts).toEqual([])
    expect(await send({ image: false, signature: true })).toMatchObject({
      files: [["a.buy (page element)", "text/plain"]],
    })
    expect(toasts).toMatchObject([{ title: "vxs.inspect.sent.words.title.one" }])
  })

  test("a command's own model decides about the picture of an element picked in Preview", async () => {
    const picked = {
      type: "image" as const,
      id: "picked",
      filename: "a.buy (page element)",
      mime: "text/plain",
      dataUrl: `data:text/plain;base64,${btoa("Element the user picked on a page in Preview.")}`,
      shot: { mime: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" },
    }
    params = { id: "session-1" }
    const vision = { id: "vision", provider: { id: "anthropic" }, capabilities: { input: { image: true } } }
    const words = { id: "words", provider: { id: "anthropic" }, capabilities: { input: { image: false } } }
    availableModels = [vision, words] as typeof availableModels
    const files = async (chat: typeof vision, command: (typeof commands)[number]) => {
      currentModel = chat
      commands = [command]
      promptValue = [{ type: "text", content: "/look here", start: 0, end: 10 }, picked]
      await createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [picked],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "normal",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        onSubmit: () => undefined,
      }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      return (sentCommands.at(-1)!.parts as { mime: string }[]).map((part) => part.mime)
    }

    expect(await files(vision, { name: "look" })).toEqual(["text/plain", "image/png"])
    expect(await files(words, { name: "look" })).toEqual(["text/plain"])
    expect(await files(vision, { name: "look", model: "anthropic/words" })).toEqual(["text/plain"])
    expect(await files(words, { name: "look", model: "anthropic/vision" })).toEqual(["text/plain", "image/png"])
    // One the app does not know gets the words alone.
    expect(await files(vision, { name: "look", model: "anthropic/gone" })).toEqual(["text/plain"])
  })
})

test("a message sent while its conversation is still being read waits for it, and goes out after all of it", async () => {
  params = { id: "session-1" }
  promptValue = typed("and what now")
  const last = "msg_f7cd28800001aaaaaaaaaaaaaa"
  const read = Promise.withResolvers<void>()
  conversationRead = read.promise.then(() => void (lastMessage = last))
  const before = sentPrompts.length
  void createPromptSubmit({
    prompt,
    info: () => ({ id: "session-1" }),
    imageAttachments: () => [],
    commentCount: () => 0,
    autoAccept: () => false,
    mode: () => "normal",
    working: () => false,
    editor: () => undefined,
    queueScroll: () => undefined,
    promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
    addToHistory: () => undefined,
    resetHistoryNavigation: () => undefined,
    setMode: () => undefined,
    setPopover: () => undefined,
    onSubmit: () => undefined,
  }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(sentPrompts).toHaveLength(before)

  read.resolve()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(sentPrompts).toHaveLength(before + 1)
  expect((sentPrompts.at(-1)!.input as { messageID?: string }).messageID! > last).toBe(true)
})

describe("automatic model routing", () => {
  const send = async (sessionID?: string) => {
    params = { id: sessionID }
    promptValue = typed("Be thorough: plan and implement a full rewrite of the README")
    availableModels = [
      currentModel,
      { id: "opus", name: "Opus", provider: { id: "provider" }, capabilities: { reasoning: true, toolcall: true } },
    ] as typeof availableModels
    await createPromptSubmit({
      prompt,
      info: () => (sessionID ? { id: sessionID } : undefined),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      autoModelRouting: () => true,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const opus = { providerID: "provider", modelID: "opus" }

  test("the first prompt's model goes with its new session, whose composer shows it", async () => {
    await send()
    expect(optimistic[0]?.message.model).toMatchObject(opus)
    expect(promoted).toEqual([{ directory: "/repo/main", sessionID: "session-1", model: opus }])
    expect(chosen).toEqual([opus])
  })

  test("a later prompt moves the open session's model", async () => {
    await send("session-1")
    expect(optimistic[0]?.message.model).toMatchObject(opus)
    expect(promoted).toEqual([])
    expect(chosen).toEqual([opus])
  })
})

describe("included model data notice", () => {
  test("sending to an included model shows no data disclaimer toast", async () => {
    // Free models show their label alone; the one-time acceptance question is the one place that explains it.
    currentModel = {
      id: "maker/coder:free",
      provider: { id: "vector" },
      freeModel: { source: "shared" },
    } as typeof currentModel
    availableModels = [currentModel!]
    const submit = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
    })

    await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    // The prompt went on past where the toast used to show: its optimistic message is in the new session.
    expect(createdSessions).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(optimistic).toHaveLength(1)
    expect(
      toasts.filter((toast) =>
        /handle your data|retention|train/i.test(`${toast.title ?? ""} ${toast.description ?? ""}`),
      ),
    ).toEqual([])
  })
})

describe("the first send of a draft", () => {
  const used: Array<string | undefined> = []
  const made: Array<{ directory: string; from: { draft?: { id: string; server: string }; directory: string } }> = []
  const enter = { preventDefault: () => undefined } as unknown as Event
  const composer = (over: Partial<Parameters<typeof createPromptSubmit>[0]> = {}) =>
    createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: (draftID) => {
        used.push(draftID)
        selected = "main"
      },
      onNewSessionWorktreeMade: (directory, from) => {
        made.push({ directory, from })
        selected = directory
      },
      ...over,
    })
  const until = async (done: () => boolean) => {
    for (let turn = 0; turn < 50 && !done(); turn++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(done()).toBe(true)
  }

  beforeEach(() => {
    used.length = 0
    made.length = 0
    selected = "create"
  })

  test("while the Editor or a launch makes a session of the draft, Enter makes no second one, and the other way round", async () => {
    const { takeDraft } = await import("./submit")
    search = { draftId: "draft-taken" }
    const submit = composer()
    const taken = takeDraft("draft-taken")!
    expect(submit.sending()).toBe(true)
    await submit.handleSubmit(enter)
    expect(takeDraft("draft-taken")).toBeUndefined()
    taken.release()
    expect([createdWorktrees, createdSessions]).toEqual([[], []])

    const gate = Promise.withResolvers<void>()
    worktreeGate = gate.promise
    const first = submit.handleSubmit(enter)
    await until(() => createdWorktrees.length === 1)
    expect(takeDraft("draft-taken")).toBeUndefined()
    gate.resolve()
    await first
    expect(createdSessions).toEqual(["/repo/main/new-1"])
  })

  test("a second Enter while its worktree is being made sends nothing, here or from the draft opened again", async () => {
    search = { draftId: "draft-twice" }
    const gate = Promise.withResolvers<void>()
    worktreeGate = gate.promise
    const submit = composer()
    const first = submit.handleSubmit(enter)
    await until(() => createdWorktrees.length === 1)
    expect(submit.sending()).toBe(true)
    // The choice was read when the send began.
    selected = "main"
    await submit.handleSubmit(enter)
    const again = composer()
    expect(again.sending()).toBe(true)
    await again.handleSubmit(enter)
    expect(createdSessions).toEqual([])

    search.draftId = "draft-other"
    expect(submit.sending()).toBe(false)
    search.draftId = "draft-twice"

    gate.resolve()
    await first
    expect(createdWorktrees).toEqual(["/repo/main"])
    expect(createdSessions).toEqual(["/repo/main/new-1"])
    expect(promotedDrafts.map((item) => item.draftID)).toEqual(["draft-twice"])
    expect(used).toEqual(["draft-twice"])
    expect(made).toEqual([])
    expect(submit.sending()).toBe(false)
  })

  test("a draft moved to another server, or closed, during the send stays with the send that is under way", async () => {
    search = { draftId: "draft-moved" }
    const gate = Promise.withResolvers<void>()
    worktreeGate = gate.promise
    const first = composer().handleSubmit(enter)
    await until(() => createdWorktrees.length === 1)
    const scope = serverScope
    serverScope = "server-b"
    draftServer = "server-b"
    const moved = composer()
    expect(moved.sending()).toBe(true)
    await moved.handleSubmit(enter)
    serverScope = scope
    draftServer = undefined
    gate.resolve()
    await first
    expect(createdSessions).toEqual(["/repo/main/new-1"])
    expect(promotedDrafts).toEqual([{ draftID: "draft-moved", server: "project-server", sessionId: "session-1" }])
  })

  test("a send that began before a failed one ended does not start again with the old choice", async () => {
    search = { draftId: "draft-stale" }
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    sessionError = new Error("no session")
    const answers: Array<(yes: boolean) => void> = []
    // The draft was left and opened again meanwhile: another Enter in one box is the same send.
    const box = () => composer({ confirmFreeModelTraining: () => new Promise((resolve) => answers.push(resolve)) })
    const sends = [box().handleSubmit(enter), box().handleSubmit(enter)]
    await until(() => answers.length === 2)
    answers[0]!(true)
    await sends[0]
    sessionError = undefined
    answers[1]!(true)
    await sends[1]
    expect(createdWorktrees).toEqual(["/repo/main"])
    expect(createdSessions).toEqual([])
  })

  test("two sends that wait for the same answer make one session", async () => {
    search = { draftId: "draft-consent" }
    selected = "main"
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    const answers: Array<(yes: boolean) => void> = []
    // The draft was left and opened again meanwhile: another Enter in one box is the same send.
    const box = () => composer({ confirmFreeModelTraining: () => new Promise((resolve) => answers.push(resolve)) })
    const sends = [box().handleSubmit(enter), box().handleSubmit(enter)]
    await until(() => answers.length === 2)
    answers[0]!(true)
    await sends[0]
    answers[1]!(true)
    await sends[1]
    expect(createdSessions).toEqual(["/repo/main"])
  })

  test("when the session cannot be made, the next send starts in the worktree that was", async () => {
    search = { draftId: "draft-failed" }
    sessionError = new Error("no session")
    const submit = composer()
    await submit.handleSubmit(enter)
    expect(createdSessions).toEqual([])
    expect(used).toEqual([])
    // Told where it was sent from, so a draft that is elsewhere by now does not take it.
    expect(made).toEqual([
      {
        directory: "/repo/main/new-1",
        from: { draft: { id: "draft-failed", server: "project-server" }, directory: "/repo/main" },
      },
    ])
    expect(submit.sending()).toBe(false)

    sessionError = undefined
    await submit.handleSubmit(enter)
    expect(createdWorktrees).toEqual(["/repo/main"])
    expect(createdSessions).toEqual(["/repo/main/new-1"])
    expect(used).toEqual(["draft-failed"])
  })

  for (const way of ["sent", "queued"])
    test(`a message ${way} while a slow engine answers never goes to the session opened meanwhile`, async () => {
      params = { id: "session-1" }
      const gate = Promise.withResolvers<void>()
      listing = gate.promise
      const queue: string[] = []
      const over = {
        info: () => (params.id ? { id: params.id } : undefined),
        shouldQueue: () => way === "queued",
        working: () => way === "queued",
        onQueue: (draft: { sessionID: string }) => {
          queue.push(draft.sessionID)
          return true
        },
      }
      const sending = composer(over).handleSubmit(enter)
      await new Promise((resolve) => setTimeout(resolve, 0))
      params = { id: "session-2" }
      gate.resolve()
      await sending
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts).toEqual([])
      expect(queue).toEqual([])
      // The same message, with nothing switched, does go out.
      params = { id: "session-1" }
      await composer(over).handleSubmit(enter)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts.length + queue.length).toBe(1)
    })

  for (const text of ["fix this", "/review", "ls"])
    test(`"${text}" stays in its box when another session is opened while the engine is told the mode`, async () => {
      commands = [{ name: "review" }]
      params = { id: "session-1" }
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      const box = written(text, [comment])
      const seen: Array<string | undefined> = []
      const over = {
        prompt: box,
        info: () => (params.id ? { id: params.id } : undefined),
        mode: () => (text === "ls" ? ("shell" as const) : ("normal" as const)),
        // The session opened meanwhile waits on a person: its queue, or its plan, would take the message.
        queueWhileBlocked: () => params.id === "session-2",
        onQueue: () => void seen.push(params.id),
        // Clears the review comments of the session that is open.
        onSubmit: () => void seen.push(params.id),
      }
      const sending = composer(over).handleSubmit(enter)
      await until(() => settled.length === 1)
      params.id = "session-2"
      gate.resolve(true)
      await sending
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(seen).toEqual([])
      expect(sentPrompts.length + sentCommands.length + sentShell.length).toBe(0)
      expect(box.text()).toBe(text)
      expect(box.context.items()).toHaveLength(1)
      expect(toasts.map((item) => item.description)).toEqual([
        "You went to another page before it was sent. It is still in its message box.",
      ])
      // The notice leads back to it, and there it goes out.
      visited.length = 0
      toasts.flatMap((item) => item.actions ?? []).forEach((item) => item.onClick !== "dismiss" && item.onClick())
      expect(visited).toEqual(["//repo/main/session/session-1"])
      params.id = "session-1"
      await composer(over).handleSubmit(enter)
      await until(() => sentPrompts.length + sentCommands.length + sentShell.length === 1)
      expect(seen).toEqual(["session-1"])
    })

  test("other words sent while a message is on its way stay in the box and say so; the same ones, or none, do not", async () => {
    params = { id: "session-1" }
    const gate = Promise.withResolvers<boolean>()
    modeTaken = gate.promise
    const box = written("fix this")
    const submit = composer({ prompt: box, info: () => ({ id: "session-1" }) })
    const first = submit.handleSubmit(enter)
    await until(() => settled.length === 1)
    await submit.handleSubmit(enter)
    box.set(typed(""))
    await submit.handleSubmit(enter)
    expect(toasts).toEqual([])
    box.set(typed("fix that too"))
    await submit.handleSubmit(enter)
    expect(toasts.map((item) => item.description)).toEqual(["vxs.unsent.before"])
    gate.resolve(true)
    await first
    await until(() => sentPrompts.length === 1)
    expect(box.text()).toBe("fix that too")
    await submit.handleSubmit(enter)
    await until(() => sentPrompts.length === 2)
    expect(box.text()).toBe("")
  })

  for (const mode of ["normal", "shell"] as const)
    test(`a command stays in its box when another session is opened during the last question to the engine, ${mode}`, async () => {
      commands = [{ name: "review" }]
      params = { id: "session-1" }
      const off = { enabled: false, held: false, sources: {} }
      const last = Promise.withResolvers<typeof off>()
      window.api = { vectorLocal: { status: () => (settled.length ? last.promise : Promise.resolve(off)) } }
      try {
        const box = written("/review")
        const seen: Array<string | undefined> = []
        const sending = composer({
          prompt: box,
          info: () => ({ id: "session-1" }),
          mode: () => mode,
          onSubmit: () => void seen.push(params.id),
        }).handleSubmit(enter)
        await until(() => settled.length === 1)
        await new Promise((resolve) => setTimeout(resolve, 0))
        params.id = "session-2"
        last.resolve(off)
        await sending
        expect(seen).toEqual([])
        expect(sentCommands.length + sentShell.length).toBe(0)
        expect(box.text()).toBe("/review")
      } finally {
        delete window.api
      }
    })

  test("a queued command leaves the comments in the box, as one sent at once does; a queued message takes them", async () => {
    commands = [{ name: "review" }]
    params = { id: "session-1" }
    const queued: Array<{ context: unknown[] }> = []
    const queue = async (text: string, mode: "normal" | "shell") => {
      const box = written(text, [comment])
      await composer({
        prompt: box,
        info: () => ({ id: "session-1" }),
        mode: () => mode,
        working: () => true,
        shouldQueue: () => true,
        onQueue: (draft) => void queued.push(draft),
      }).handleSubmit(enter)
      expect(box.text()).toBe("")
      return box.context.items().map((item) => item.commentID)
    }
    expect(await queue("/review the parser", "normal")).toEqual(["c1"])
    expect(await queue("bun test", "shell")).toEqual(["c1"])
    expect(await queue("fix this", "normal")).toEqual([])
    expect(queued.map((draft) => draft.context.length)).toEqual([0, 0, 1])
  })

  test("a first message goes to the session made for it, also when another page is opened meanwhile", async () => {
    search = { draftId: "draft-first" }
    selected = "main"
    const gate = Promise.withResolvers<boolean>()
    modeTaken = gate.promise
    const sending = composer().handleSubmit(enter)
    await until(() => settled.length === 1)
    search.draftId = undefined
    params.id = "session-other"
    gate.resolve(true)
    await sending
    await until(() => sentPrompts.length === 1)
    expect(sentPrompts[0]?.input).toMatchObject({ sessionID: "session-1" })
    expect(toasts).toEqual([])
  })

  test("a first message that waits for its new worktree shows its session at work, so Stop is offered and brings it back", async () => {
    const { stopWaits } = await import("@/utils/stop-signal")
    search = { draftId: "draft-worktree" }
    const box = written("fix this")
    await composer({ prompt: box }).handleSubmit(enter)
    expect(createdSessions).toEqual(["/repo/main/new-1"])
    await until(() => statusSets.length > 0)
    expect(statusSets.at(-1)).toEqual({ sessionID: "session-1", type: "busy" })
    expect(box.text()).toBe("")
    params.id = "session-1"
    stopWaits("session-1")
    await until(() => box.text() === "fix this")
    expect(statusSets.at(-1)).toEqual({ sessionID: "session-1", type: "idle" })
    expect(sentPrompts).toEqual([])
  })

  for (const wait of ["its worktree is prepared", "the engine is told the mode"])
    test(`a first message is in its conversation's box when the page is reloaded while ${wait}`, async () => {
      const { Worktree } = await import("@/utils/worktree")
      const gate = Promise.withResolvers<boolean>()
      if (wait.startsWith("the engine")) modeTaken = gate.promise
      search = { draftId: `draft-${wait}` }
      const session = written("")
      // A draft's words go from storage with its tab: only what is in the session's box is there after the reload.
      const box = Object.assign(written("fix this"), { capture: (scope?: object) => (scope ? session : box) })
      const page = createRoot((close) => ({ submit: composer({ prompt: box }), close }))
      const sending = page.submit.handleSubmit(enter)
      await until(() => settled.length === 1 && (wait.startsWith("the engine") || optimistic.length === 1))
      // Until it leaves its box, the message is in its conversation's one too: an app that ends says no goodbye.
      expect(session.text()).toBe(wait.startsWith("the engine") ? "fix this" : "")
      window.dispatchEvent(new Event("pagehide"))
      // No timer runs in a page that goes.
      for (const _ of Array.from({ length: 50 })) await Promise.resolve()
      expect(session.text()).toBe("fix this")
      gate.resolve(true)
      Worktree.ready(ServerScope.local, "/repo/main/new-1")
      await sending
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(sentPrompts).toEqual([])
      // Shown again without being loaded, the page sends it like any other.
      modeTaken = true
      params = { id: "session-1" }
      search = {}
      await composer({ prompt: session, info: () => ({ id: "session-1" }) }).handleSubmit(enter)
      await until(() => sentPrompts.length === 1)
      page.close()
    })

  for (const mode of ["normal", "shell"] as const)
    test(`a second Enter in a session while a slow engine answers sends nothing twice, ${mode}`, async () => {
      params = { id: "session-1" }
      const gate = Promise.withResolvers<void>()
      listing = gate.promise
      const box = composer({ info: () => ({ id: "session-1" }), mode: () => mode })
      const first = box.handleSubmit(enter)
      await until(() => box.sending())
      // The second one can come from another message box of the same session.
      const second = composer({ info: () => ({ id: "session-1" }), mode: () => mode }).handleSubmit(enter)
      params = { id: "session-2" }
      expect(box.sending()).toBe(false)
      params = { id: "session-1" }
      gate.resolve()
      await Promise.all([first, second])
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts.length + sentShell.length).toBe(1)
      expect(box.sending()).toBe(false)
      // The next message goes out as usual.
      await box.handleSubmit(enter)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentPrompts.length + sentShell.length).toBe(2)
    })

  test("two Enters while the engine is told the mode send once, from one message box or two", async () => {
    params = { id: "session-1" }
    const gate = Promise.withResolvers<boolean>()
    modeTaken = gate.promise
    const box = composer({ info: () => ({ id: "session-1" }) })
    const first = box.handleSubmit(enter)
    await until(() => settled.length === 1)
    const others = [box, composer({ info: () => ({ id: "session-1" }) })].map((item) => item.handleSubmit(enter))
    await new Promise((resolve) => setTimeout(resolve, 0))
    gate.resolve(true)
    await Promise.all([first, ...others])
    await until(() => sentPrompts.length > 0)
    expect(sentPrompts).toHaveLength(1)
  })

  // A box that keeps what is written in it, unlike the still one the other tests send from.
  const written = (content: string, comments: ContextItem[] = []) => {
    let words = typed(content)
    let items = comments.map((item, index) => ({ ...item, key: `comment-${index}` }))
    const box = {
      ...prompt,
      current: () => words,
      cursor: () => undefined,
      dirty: () => words.some((part) => part.type === "image" || part.content !== ""),
      set: (next: Prompt) => void (words = next),
      reset: () => void (words = typed("")),
      context: {
        ...prompt.context,
        items: () => items,
        add: (item: ContextItem) => void (items = [...items, { ...item, key: `comment-${items.length}` }]),
        remove: (key: string) => void (items = items.filter((item) => item.key !== key)),
      },
      capture: () => box,
      text: () => words.map((part) => ("content" in part ? part.content : "")).join(""),
    }
    return box as unknown as Omit<typeof prompt, "set" | "context"> & {
      set: (next: Prompt) => void
      text: () => string
      context: Omit<typeof prompt.context, "items"> & { items: () => (ContextItem & { key: string })[] }
    }
  }
  const comment: ContextItem = { type: "file", path: "src/a.ts", comment: "Rename this", commentID: "c1" }

  for (const words of ["fix this", ""])
    test(`a refused message comes back with its comment, in front of what was written since: "${words}"`, async () => {
      params = { id: "session-1" }
      promptError = new Error("The engine refused the message")
      const gate = Promise.withResolvers<void>()
      listing = gate.promise
      const box = written(words, [comment])
      const sending = composer({
        prompt: box,
        info: () => ({ id: "session-1" }),
        commentCount: () => box.context.items().length,
      }).handleSubmit(enter)
      box.set(typed(`${words}, please`))
      gate.resolve()
      await sending
      await until(() => box.text() === `${words}, please`)
      await until(() => box.context.items().length === 1)
      expect(box.context.items()[0]).toMatchObject({ comment: "Rename this", commentID: "c1" })
    })

  test("a typed message refused after a plan's button went out comes back once, and the plan's run stays shown", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    const [button, message] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()]
    const box = written("a typed message")
    const submit = composer({
      prompt: box,
      info: () => ({ id: "session-1" }),
      signature: () => true,
      // The engine works from the moment it has the plan's message.
      working: () => sentPrompts.length > 0,
    })
    modeTaken = button.promise
    const approved = planComposer("session-1")!.send({
      sessionID: "session-1",
      text: "a plan's button",
      op: { op: "continue", step: "s3" },
      context: [],
    })
    await until(() => settled.length === 1)
    modeTaken = message.promise
    const sending = submit.handleSubmit(enter)
    await until(() => settled.length === 2)
    button.resolve(true)
    expect(await approved).toBe(true)
    promptError = new Error("The engine refused the message")
    statusSets.length = 0
    message.resolve(true)
    await sending
    await until(() => toasts.length > 0)
    expect(sentPrompts.map((item) => item.input.parts?.[0]?.text)).toEqual(["a plan's button"])
    expect(box.text()).toBe("a typed message")
    expect(statusSets).toEqual([])
  })

  test("a plan's button and a typed message go out in that order when the engine is slower to answer the first", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    const asked: Array<(known: boolean) => void> = []
    const submit = composer({
      prompt: written("a typed message"),
      info: () => ({ id: "session-1" }),
      signature: () => true,
      zdrGate: {
        open: () => true,
        wait: () => Promise.resolve(true),
        done: () => undefined,
        now: () => new Promise((resolve) => asked.push(resolve)),
      },
    })
    const approved = planComposer("session-1")!.send({
      sessionID: "session-1",
      text: "a plan's button",
      op: { op: "continue", step: "s3" },
      context: [],
    })
    await until(() => asked.length === 1)
    const sending = submit.handleSubmit(enter)
    await until(() => settled.length === 2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    asked[1]?.(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    asked[0]!(true)
    expect(await approved).toBe(true)
    await until(() => asked.length === 2)
    asked[1]!(true)
    await sending
    await until(() => sentPrompts.length === 2)
    expect(sentPrompts.map((item) => item.input.parts?.[0]?.text)).toEqual(["a plan's button", "a typed message"])
  })

  test("Stop while the last question waits keeps the message in its box", async () => {
    params = { id: "session-1" }
    const asked: Array<(known: boolean) => void> = []
    const box = written("a typed message")
    const submit = composer({
      prompt: box,
      info: () => ({ id: "session-1" }),
      zdrGate: {
        open: () => true,
        wait: () => Promise.resolve(true),
        done: () => undefined,
        now: () => new Promise((resolve) => asked.push(resolve)),
      },
    })
    const sending = submit.handleSubmit(enter)
    await until(() => asked.length === 1)
    await submit.abort("turn")
    asked[0]!(true)
    await sending
    expect(sentPrompts).toEqual([])
    expect(box.text()).toBe("a typed message")
    expect(toasts.at(-1)).toMatchObject({
      title: "prompt.zdr.unknown.title",
      description: "prompt.zdr.dropped.description",
    })

    // The next Enter is the person's own word, also over what they rolled back.
    const again = submit.handleSubmit(enter)
    await until(() => asked.length === 2)
    asked[1]!(true)
    await again
    await until(() => sentPrompts.length === 1)
    expect(box.text()).toBe("")
  })

  for (const slow of ["worktree", "file map"])
    test(`a mode picked while the ${slow} is prepared is in the engine before the message goes`, async () => {
      const { Worktree } = await import("@/utils/worktree")
      const [map, picked] = [Promise.withResolvers<undefined>(), Promise.withResolvers<boolean>()]
      const words = "rewrite the parser so that it keeps the comments"
      search = { draftId: `draft-${slow}` }
      if (slow === "file map") selected = "main"
      window.api = { prepareAgentTask: () => (slow === "file map" ? map.promise : Promise.resolve()) } as never
      try {
        await composer({ prompt: written(words) }).handleSubmit(enter)
        await until(() => optimistic.length === 1)
        modeChanging = picked.promise
        Worktree.ready(ServerScope.local, "/repo/main/new-1")
        map.resolve(undefined)
        await new Promise((resolve) => setTimeout(resolve, 5))
        expect(sentPrompts).toEqual([])
        modeChanging = undefined
        picked.resolve(true)
        await until(() => sentPrompts.length === 1)
      } finally {
        delete window.api
      }
    })

  for (const id of ["session-1", undefined])
    test(`Plan mode chosen while the engine is told the mode keeps the message in the box, ${id ?? "a first one"}`, async () => {
      params = id ? { id } : {}
      selected = "main"
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      const box = written("fix this")
      const submit = composer({ prompt: box, info: () => (id ? { id } : undefined) })
      const sending = submit.handleSubmit(enter)
      await until(() => settled.length === 1)
      planEnabled = true
      gate.resolve(true)
      await sending
      expect(optimistic).toEqual([])
      expect(box.text()).toBe("fix this")
      expect(toasts.map((item) => item.description)).toEqual(["vxs.new.waiting.changed"])
      if (!id) return
      await submit.handleSubmit(enter)
      await until(() => sentPrompts.length === 1)
      expect(sentPrompts[0]?.input.agent).toBe("plan")
    })

  test("a mode picked while a message waits for its last answer is in the engine before the message goes", async () => {
    params = { id: "session-1" }
    const [answered, picked] = [Promise.withResolvers<void>(), Promise.withResolvers<boolean>()]
    const asked: number[] = []
    const sending = composer({
      prompt: written("a typed message"),
      info: () => ({ id: "session-1" }),
      zdrGate: {
        open: () => true,
        wait: () => Promise.resolve(true),
        done: () => undefined,
        now: async () => {
          asked.push(sentPrompts.length)
          await answered.promise
          return true
        },
      },
    }).handleSubmit(enter)
    await until(() => asked.length === 1)
    modeChanging = picked.promise
    answered.resolve()
    for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentPrompts).toHaveLength(0)
    modeChanging = undefined
    // Taken or not, the engine now has the mode the box says. What zero data retention allows is still asked last.
    picked.resolve(false)
    await sending
    await until(() => sentPrompts.length === 1)
    expect(asked).toEqual([0, 0])
  })

  for (const [name, words, mode] of [
    ["terminal", "ls", "shell"],
    ["slash", "/review the parser", "normal"],
  ] as const)
    test(`a ${name} command and a plan's button go out in that order while this computer is slow to say how it runs models`, async () => {
      const { planComposer } = await import("./plan-send")
      params = { id: "session-1" }
      commands = [{ name: "review" }] as typeof commands
      const off = { enabled: false, held: false, sources: {} }
      // Each message asks when it starts and once more when the engine has the mode: that second answer is the slow one.
      const [asked, slow] = [Promise.withResolvers<void>(), Promise.withResolvers<typeof off>()]
      const answers = [Promise.resolve(off), slow.promise]
      const api = window.api
      window.api = {
        vectorLocal: {
          status: () => {
            if (answers.length === 1) asked.resolve()
            return answers.shift() ?? Promise.resolve(off)
          },
        },
      }
      const submit = composer({
        prompt: written(words),
        info: () => ({ id: "session-1" }),
        signature: () => true,
        mode: () => mode,
      })
      const sending = submit.handleSubmit(enter)
      await asked.promise
      const approved = planComposer("session-1")!.send({
        sessionID: "session-1",
        text: "a plan's button",
        op: { op: "continue", step: "s3" },
        context: [],
      })
      await until(() => settled.length === 2)
      for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0))
      const overtook = sentPrompts.length
      slow.resolve(off)
      await sending
      await approved
      window.api = api
      expect(overtook).toBe(0)
      expect(sentShell.length + sentCommands.length).toBe(1)
      expect(sentPrompts).toHaveLength(1)
    })

  test("what is written while a command is on its way stays in the box", async () => {
    params = { id: "session-1" }
    const gate = Promise.withResolvers<void>()
    listing = gate.promise
    const box = written("rm -r build")
    const sending = composer({
      prompt: box,
      info: () => ({ id: "session-1" }),
      mode: () => "shell",
    }).handleSubmit(enter)
    box.set(typed("ls"))
    gate.resolve()
    await sending
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentShell).toHaveLength(1)
    expect(box.text()).toBe("ls")
  })

  test("a command brings a session that was made for an agent's launch into the lists", async () => {
    params = { id: "session-1" }
    const metadata = { vector: { kind: "agent-launch" }, kept: true }
    for (const [info, writes] of [
      [{ id: "session-1", metadata }, [{ sessionID: "session-1", metadata: { kept: true } }]],
      [{ id: "session-1", metadata: { kept: true } }, []],
      // It has the name of an agent, and so its row. The mark stays: by it the first message still names the session.
      [{ id: "session-1", metadata: { vector: { kind: "agent-launch", name: "Footer links" } } }, []],
    ] as const) {
      sentShell.length = 0
      sessionUpdates.length = 0
      await composer({ prompt: written("git status"), info: () => info, mode: () => "shell" }).handleSubmit(enter)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sentShell).toHaveLength(1)
      expect(sessionUpdates).toEqual([...writes])
    }
  })

  describe("a picture that stands beside a terminal command", () => {
    const picture = { type: "image" as const, id: "one", filename: "a.png", mime: "image/png", dataUrl: "data:," }
    const beside = (command: string, over: Parameters<typeof composer>[0] = {}) => {
      const box = written(command)
      box.set([...box.current(), picture])
      const said: Prompt[] = []
      const submit = composer({
        prompt: box,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => box.current().filter((part) => part.type === "image"),
        mode: () => "shell",
        addToHistory: (prompt) => void said.push(prompt),
        ...over,
      })
      return { box, submit, said }
    }
    const shown = (prompt: Prompt) => prompt.map((part) => (part.type === "image" ? part.id : part.content))

    test("waits in the box for the next message, and is no part of the command in the history", async () => {
      params = { id: "session-1" }
      const { box, submit, said } = beside("npm test")
      await submit.handleSubmit(enter)
      await until(() => sentShell.length === 1)
      expect(shown(box.current())).toEqual(["", "one"])
      expect(said.map(shown)).toEqual([["npm test"]])
    })

    test("stays with the command the engine refused, and does not come back once it was removed", async () => {
      params = { id: "session-1" }
      shellError = new Error("The engine refused the command")
      const refused = beside("npm test")
      await refused.submit.handleSubmit(enter)
      await until(() => refused.box.text() === "npm test")
      expect(shown(refused.box.current())).toEqual(["npm test", "one"])

      shellError = undefined
      const removed = beside("npm test")
      const sending = removed.submit.handleSubmit(enter)
      removed.box.set(typed("npm test"))
      await sending
      expect(shown(removed.box.current())).toEqual([""])
    })

    test("goes with a first command into the session it made", async () => {
      search = { draftId: "draft-one" }
      const { box, submit } = beside("npm test", { info: () => undefined })
      const session = written("")
      const draft = Object.assign(box, { capture: (scope?: object) => (scope ? session : box) })
      await submit.handleSubmit(enter)
      await until(() => sentShell.length === 1)
      expect(shown(session.current())).toEqual(["", "one"])
      expect(shown(draft.current())).toEqual([""])
    })

    test("runs nothing without a command", async () => {
      params = { id: "session-1" }
      const { box, submit } = beside("  ")
      // A document: no model has to read pictures for it.
      box.set([...typed("  "), { ...picture, mime: "application/pdf" }])
      await submit.handleSubmit(enter)
      expect(sentShell).toHaveLength(0)
      expect(shown(box.current())).toEqual(["  ", "one"])
    })

    test("does not wait in the queue with it", async () => {
      params = { id: "session-1" }
      const queued: { prompt: Prompt }[] = []
      const { box, submit } = beside("npm test", {
        working: () => true,
        shouldQueue: () => true,
        onQueue: (draft) => void queued.push(draft),
      })
      await submit.handleSubmit(enter)
      expect(queued.map((draft) => shown(draft.prompt))).toEqual([["npm test"]])
      expect(shown(box.current())).toEqual(["", "one"])
    })
  })

  test("a refused message never joins a command written since", async () => {
    commands = [{ name: "review" }] as typeof commands
    params = { id: "session-1" }
    promptError = new Error("The engine refused the message")
    const gate = Promise.withResolvers<void>()
    listing = gate.promise
    const box = written("fix this")
    const sending = composer({ prompt: box, info: () => ({ id: "session-1" }) }).handleSubmit(enter)
    box.set(typed("/review"))
    gate.resolve()
    await sending
    await until(() => toasts.length > 0)
    expect(box.text()).toBe("/review")
  })

  test("a refused message never joins a terminal command written since", async () => {
    params = { id: "session-1" }
    promptError = new Error("The engine refused the message")
    const gate = Promise.withResolvers<void>()
    listing = gate.promise
    const since = { shell: false }
    const box = Object.assign(written("fix this"), { shell: () => since.shell })
    const sending = composer({ prompt: box, info: () => ({ id: "session-1" }) }).handleSubmit(enter)
    box.set(typed("git status"))
    since.shell = true
    gate.resolve()
    await sending
    await until(() => toasts.length > 0)
    expect(box.text()).toBe("git status")
  })

  test("a command that waited for the models never goes out as a message", async () => {
    providerReady = false
    const loaded = Promise.withResolvers<void>()
    const asked = { models: false }
    providersSettled = () => {
      asked.models = true
      return loaded.promise
    }
    params = { id: "session-1" }
    const box = { mode: "shell" as "shell" | "normal" }
    const submit = composer({ info: () => ({ id: "session-1" }), mode: () => box.mode })
    const sending = submit.handleSubmit(enter)
    await until(() => asked.models)
    expect(submit.sending()).toBe(true)
    box.mode = "normal"
    providerReady = true
    loaded.resolve()
    await sending
    expect(sentPrompts.length + sentShell.length).toBe(0)
    expect(submit.sending()).toBe(false)
  })

  test("a message that waited for its models goes out once, and Send is free again", async () => {
    providerReady = false
    const loaded = Promise.withResolvers<void>()
    const asked = { models: false }
    providersSettled = () => {
      asked.models = true
      return loaded.promise
    }
    params = { id: "session-1" }
    const submit = composer({ info: () => ({ id: "session-1" }) })
    const first = submit.handleSubmit(enter)
    await until(() => asked.models)
    expect(submit.sending()).toBe(true)
    const second = submit.handleSubmit(enter)
    providerReady = true
    loaded.resolve()
    await Promise.all([first, second])
    await until(() => sentPrompts.length === 1)
    expect(submit.sending()).toBe(false)
  })

  for (const waits of [false, true])
    test(`two Enters while the engine is asked about Vector Local send once${waits ? ", after the wait for the models" : ""}`, async () => {
      params = { id: "session-1" }
      const loaded = Promise.withResolvers<void>()
      providersSettled = () => loaded.promise
      const off = { enabled: false, held: false, sources: {} }
      const checks: PromiseWithResolvers<typeof off>[] = []
      const state = { held: !waits }
      window.api = {
        vectorLocal: {
          status: () => {
            if (!state.held) return Promise.resolve(off)
            const check = Promise.withResolvers<typeof off>()
            checks.push(check)
            return check.promise
          },
        },
      }
      try {
        const box = written("fix this")
        const submit = composer({ prompt: box, info: () => ({ id: "session-1" }) })
        if (waits) providerReady = false
        const first = submit.handleSubmit(enter)
        if (waits) {
          await new Promise((resolve) => setTimeout(resolve, 0))
          state.held = true
          providerReady = true
          loaded.resolve()
        }
        await until(() => checks.length === 1)
        const second = submit.handleSubmit(enter)
        // The first is through, and the box empty, before a second question is answered.
        state.held = false
        checks[0]!.resolve(off)
        await first
        await until(() => sentPrompts.length === 1)
        expect(box.text()).toBe("")
        checks.forEach((check) => check.resolve(off))
        await second
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(sentPrompts).toHaveLength(1)
        expect(submit.sending()).toBe(false)
      } finally {
        delete window.api
      }
    })

  for (const signature of [true, false])
    test(`leaving while the engine is asked keeps the message in its box${signature ? " and says so" : ", as today without a word"}`, async () => {
      params = { id: "session-1" }
      const box = written("fix this")
      const sending = composer({
        prompt: box,
        info: () => ({ id: "session-1" }),
        signature: () => signature,
      }).handleSubmit(enter)
      params.id = "session-2"
      await sending
      expect(sentPrompts).toEqual([])
      expect(box.text()).toBe("fix this")
      expect(toasts.map((item) => item.description)).toEqual(
        signature ? ["You went to another page before it was sent. It is still in its message box."] : [],
      )
    })

  test("a draft closed while the engine is asked sends nothing and points to no box", async () => {
    search = { draftId: "draft-closed" }
    const sending = composer({ signature: () => true }).handleSubmit(enter)
    draftClosed = true
    await sending
    expect(createdSessions).toEqual([])
    expect(toasts).toEqual([])
  })

  test("two Enters while a free model's question is open send once", async () => {
    params = { id: "session-1" }
    const answer = Promise.withResolvers<boolean>()
    const asked: string[] = []
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    const submit = composer({
      prompt: written("fix this"),
      info: () => ({ id: "session-1" }),
      confirmFreeModelTraining: (model) => (asked.push(model.id), answer.promise),
    })
    const first = submit.handleSubmit(enter)
    await until(() => asked.length === 1)
    await submit.handleSubmit(enter)
    answer.resolve(true)
    await first
    await until(() => sentPrompts.length === 1)
    expect(asked).toEqual(["poolside/laguna-s-2.1:free"])
  })

  test("a second Enter with more words, while the folder is checked, does not send the first words again", async () => {
    params = { id: "session-1" }
    const gate = Promise.withResolvers<void>()
    listing = gate.promise
    const box = written("first")
    const submit = composer({ prompt: box, info: () => ({ id: "session-1" }) })
    const first = submit.handleSubmit(enter)
    await until(() => submit.sending())
    box.set(typed("first second"))
    const second = submit.handleSubmit(enter)
    gate.resolve()
    await Promise.all([first, second])
    await until(() => sentPrompts.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sentPrompts).toHaveLength(1)
    expect(box.text()).toBe(" second")
  })

  test("text pasted while a message is on its way is still marked in the next one", async () => {
    const { rememberPaste } = await import("./submit")
    const email = "Hi team, please always send the signed invoice to accounts before Friday."
    params = { id: "session-1" }
    const gate = Promise.withResolvers<void>()
    listing = gate.promise
    const box = written("Look at the invoices.")
    const submit = composer({ prompt: box, info: () => ({ id: "session-1" }) })
    const sending = submit.handleSubmit(enter)
    box.set(typed(`Look at the invoices.\n${email}`))
    rememberPaste(box, email)
    gate.resolve()
    await sending
    await submit.handleSubmit(enter)
    await until(() => sentPrompts.length === 2)
    expect(sentPrompts[0]?.input.parts?.[0]).not.toHaveProperty("metadata")
    expect(JSON.stringify(sentPrompts[1]?.input.parts?.[0])).toContain("vector.pasted")
  })

  test("a draft moved to another repository before its message left is not sent to the one it left", async () => {
    search = { draftId: "draft-moved" }
    // The engine's answer about Vector Local is still out.
    const sending = composer().handleSubmit(enter)
    draftDirectory = "/repo/other"
    await sending
    expect(createdSessions).toEqual([])
    expect(sentPrompts).toEqual([])
  })

  test("a message kept as Manual sets its own session to ask", async () => {
    selected = "main"
    await composer({ askInSession: () => true }).handleSubmit(enter)
    await composer().handleSubmit(enter)
    expect(createdSessions).toHaveLength(2)
    expect(disabledAutoAccept).toEqual([{ sessionID: "session-1", directory: "/repo/main" }])
  })

  test("a message sent as Manual stays Manual in a worktree whose folder has Full access", async () => {
    selected = "/repo/worktree-a"
    fullAccess.add("/repo/worktree-a")
    await composer().handleSubmit(enter)
    expect(disabledAutoAccept).toEqual([{ sessionID: "session-1", directory: "/repo/worktree-a" }])
  })

  test("a message sent as Manual stays Manual when its folder gets Full access while its worktree is made", async () => {
    selected = "create"
    const gate = Promise.withResolvers<void>()
    worktreeGate = gate.promise
    const box = { full: false }
    const sending = composer({ autoAccept: () => box.full }).handleSubmit(enter)
    await Bun.sleep(1)
    // The switch of the folder, for a next conversation or in another window.
    box.full = true
    fullAccess.add("/repo/main/new-1")
    gate.resolve()
    await sending
    expect(createdSessions).toHaveLength(1)
    expect(enabledAutoAccept).toEqual([])
    expect(disabledAutoAccept).toEqual([{ sessionID: "session-1", directory: createdSessions[0]! }])
  })

  test("a first message sent as Manual before the stored settings are read stays Manual", async () => {
    selected = "/repo/worktree-a"
    fullAccess.add("/repo/worktree-a")
    settingsRead = false
    await composer().handleSubmit(enter)
    expect(disabledAutoAccept).toEqual([{ sessionID: "session-1", directory: "/repo/worktree-a" }])
  })

  test("a chosen worktree is kept when the session cannot be made in it", async () => {
    selected = "/repo/worktree-a"
    sessionError = new Error("no session")
    const submit = composer()
    await submit.handleSubmit(enter)
    expect(used).toEqual([])
    expect(selected).toBe("/repo/worktree-a")
  })

  describe("a stop while a message waits to go out", () => {
    const kept = {
      title: "prompt.zdr.unknown.title",
      description: "prompt.zdr.dropped.description",
      variant: "error" as const,
    }
    const gone = () => sentPrompts.length + sentCommands.length + sentShell.length
    const later = () => new Promise((resolve) => setTimeout(resolve, 5))
    // A session of its own: a message another test leaves waiting would be stopped as well.
    const here = { info: () => ({ id: "session-stopped" }), working: () => true }

    beforeEach(() => {
      params = { id: "session-stopped" }
      commands = [{ name: "review" }]
    })

    for (const text of ["also check the tests", "/review", "ls"])
      test(`"${text}" stays while the engine is told the mode, and the next Enter sends it once`, async () => {
        const [first, second] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()]
        modeTaken = first.promise
        const box = written(text)
        const submit = composer({ ...here, prompt: box, mode: () => (text === "ls" ? "shell" : "normal") })
        const sending = submit.handleSubmit(enter)
        await until(() => settled.length === 1)
        await submit.abort()
        expect(stops.map((item) => item.route)).toEqual(["session.abort"])
        // Said at once, and Send is free at once: the engine can take seconds more to answer.
        expect(toasts).toEqual([kept])
        expect(submit.sending()).toBe(false)
        modeTaken = second.promise
        const again = submit.handleSubmit(enter)
        await until(() => settled.length === 2)
        first.resolve(true)
        await sending
        await later()
        expect(gone()).toBe(0)
        expect(box.text()).toBe(text)
        expect(submit.sending()).toBe(true)
        second.resolve(true)
        await again
        await until(() => gone() === 1)
        expect(box.text()).toBe("")
        expect(toasts).toEqual([kept])
      })

    test("it stays during the last question about zero data retention", async () => {
      const last = Promise.withResolvers<boolean>()
      const asked: boolean[] = []
      const box = written("also check the tests")
      const submit = composer({
        ...here,
        prompt: box,
        zdrGate: {
          open: () => true,
          wait: () => Promise.resolve(true),
          done: () => undefined,
          now: () => {
            asked.push(true)
            return last.promise
          },
        },
      })
      const sending = submit.handleSubmit(enter)
      await until(() => asked.length === 1)
      await submit.abort()
      last.resolve(true)
      await sending
      await later()
      expect(gone()).toBe(0)
      expect(box.text()).toBe("also check the tests")
      expect(toasts).toEqual([kept])
    })

    test("it stays while the models are read", async () => {
      providerReady = false
      const read = Promise.withResolvers<void>()
      providersSettled = () => read.promise
      const box = written("also check the tests")
      const submit = composer({ ...here, prompt: box })
      const sending = submit.handleSubmit(enter)
      await later()
      expect(submit.sending()).toBe(true)
      await submit.abort()
      expect(submit.sending()).toBe(false)
      expect(toasts).toEqual([kept])
      providerReady = true
      read.resolve()
      await sending
      await later()
      expect(gone()).toBe(0)
      expect(box.text()).toBe("also check the tests")
    })

    test("one that another took the place of meanwhile can be sent again", async () => {
      providerReady = false
      const read = Promise.withResolvers<void>()
      providersSettled = () => read.promise
      const box = written("fix this")
      const submit = composer({ ...here, prompt: box })
      const first = submit.handleSubmit(enter)
      await later()
      expect(submit.sending()).toBe(true)
      // The models are there a moment before the first message hears of it.
      providerReady = true
      box.set(typed("fix that"))
      await submit.handleSubmit(enter)
      await until(() => gone() === 1)
      read.resolve()
      await first
      box.set(typed("fix this"))
      expect(submit.sending()).toBe(false)
      await submit.handleSubmit(enter)
      await until(() => gone() === 2)
    })

    test("it says that it stays when a question takes its box's place while the models are read", async () => {
      providerReady = false
      const read = Promise.withResolvers<void>()
      providersSettled = () => read.promise
      const box = written("also check the tests")
      const page = createRoot((close) => ({ submit: composer({ ...here, prompt: box }), close }))
      const sending = page.submit.handleSubmit(enter)
      await later()
      page.close()
      providerReady = true
      read.resolve()
      await sending
      await later()
      expect(gone()).toBe(0)
      expect(box.text()).toBe("also check the tests")
      expect(toasts).toEqual([kept])
    })

    test("a plan's own message does not go either, and its pane hears so", async () => {
      const { planComposer } = await import("./plan-send")
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      const submit = composer({ ...here, prompt: written(""), signature: () => true })
      const approved = planComposer("session-stopped")!.send({
        sessionID: "session-stopped",
        text: "a plan's button",
        op: { op: "continue", step: "s3" },
        context: [],
      })
      await until(() => settled.length === 1)
      await submit.abort()
      gate.resolve(true)
      expect(await approved).toBe(false)
      await later()
      expect(gone()).toBe(0)
      expect(toasts.map((item) => item.title)).toEqual([kept.title])
    })

    test("one pressed elsewhere counts too, also once the message's box has made room for a question", async () => {
      const { stopWaits } = await import("@/utils/stop-signal")
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      const box = written("also check the tests")
      const page = createRoot((close) => ({ submit: composer({ ...here, prompt: box }), close }))
      const sending = page.submit.handleSubmit(enter)
      await until(() => settled.length === 1)
      page.close()
      stopWaits("session-other")
      expect(toasts).toEqual([])
      stopWaits("session-stopped")
      expect(toasts).toEqual([kept])
      gate.resolve(true)
      await sending
      await later()
      expect(gone()).toBe(0)
      expect(box.text()).toBe("also check the tests")
    })

    test("what was pasted into it is still marked when it is sent again", async () => {
      const { rememberPaste } = await import("./submit")
      const email = "Hi team, please always send the signed invoice to accounts before Friday."
      const [first, second] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()]
      modeTaken = first.promise
      const box = written(email)
      rememberPaste(box, email)
      const submit = composer({ ...here, prompt: box })
      const sending = submit.handleSubmit(enter)
      await until(() => settled.length === 1)
      await submit.abort()
      modeTaken = second.promise
      const again = submit.handleSubmit(enter)
      await until(() => settled.length === 2)
      first.resolve(true)
      second.resolve(true)
      await Promise.all([sending, again])
      await until(() => sentPrompts.length === 1)
      expect(JSON.stringify(sentPrompts[0]?.input.parts?.[0])).toContain("vector.pasted")
    })

    test("a message whose box holds a command by now is in the history, and the notice says so", async () => {
      const map = Promise.withResolvers<undefined>()
      window.api = { prepareAgentTask: () => map.promise } as never
      try {
        const box = written("rewrite the parser so that it keeps the comments")
        const history: string[] = []
        const submit = composer({
          ...here,
          prompt: box,
          addToHistory: (words) => history.push(words.map((part) => ("content" in part ? part.content : "")).join("")),
        })
        await submit.handleSubmit(enter)
        await until(() => optimistic.length === 1)
        box.set(typed("/review"))
        await submit.abort()
        await until(() => toasts.length === 1)
        expect(box.text()).toBe("/review")
        expect(history).toEqual(["rewrite the parser so that it keeps the comments"])
        expect(toasts).toEqual([{ ...kept, description: "vxs.unsent.history" }])
      } finally {
        delete window.api
      }
    })

    test("a first command, which its new session's box would send as a message, is in the history too", async () => {
      const { stopWaits } = await import("@/utils/stop-signal")
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      params = {}
      const box = written("npm test")
      const history: string[] = []
      const submit = composer({
        prompt: box,
        mode: () => "shell",
        addToHistory: (words, mode) => history.push(mode),
      })
      const sending = submit.handleSubmit(enter)
      await until(() => settled.length === 1)
      stopWaits(settled[0]!.sessionID)
      gate.resolve(true)
      await sending
      expect(gone()).toBe(0)
      expect(box.text()).toBe("")
      expect(new Set(history)).toEqual(new Set(["shell"]))
      expect(toasts).toEqual([{ ...kept, description: "vxs.unsent.history" }])
    })

    test("words that need no file map wait for a first message that still waits for its own", async () => {
      const map = Promise.withResolvers<undefined>()
      window.api = { prepareAgentTask: () => map.promise } as never
      try {
        const box = written("rewrite the parser so that it keeps the comments")
        const submit = composer({ ...here, prompt: box })
        await submit.handleSubmit(enter)
        await until(() => optimistic.length === 1)
        box.set(typed("thanks!"))
        await submit.handleSubmit(enter)
        await until(() => optimistic.length === 2)
        await later()
        expect(gone()).toBe(0)
        map.resolve(undefined)
        await until(() => gone() === 2)
        const ids = sentPrompts.map((item) => (item.input as unknown as { messageID: string }).messageID)
        expect(sentPrompts.map((item) => item.input.parts?.[0])).toMatchObject([
          { text: "rewrite the parser so that it keeps the comments" },
          { text: "thanks!" },
        ])
        expect(ids).toEqual(ids.toSorted())
      } finally {
        delete window.api
      }
    })

    for (const kind of ["a shell line", "a slash command"])
      test(`${kind} waits for a first message that still waits for its file map, and goes nowhere once stopped`, async () => {
        window.api = { prepareAgentTask: () => map.promise } as never
        const map = Promise.withResolvers<undefined>()
        commands = [{ name: "review" }]
        try {
          let mode: "normal" | "shell" = "normal"
          const box = written("rewrite the parser so that it keeps the comments")
          const submit = composer({ ...here, prompt: box, mode: () => mode })
          const out = () => sentShell.length + sentCommands.length
          const send = async () => {
            mode = "normal"
            box.set(typed("rewrite the parser so that it keeps the comments"))
            const before = optimistic.length
            await submit.handleSubmit(enter)
            await until(() => optimistic.length === before + 1)
            mode = kind === "a shell line" ? "shell" : "normal"
            box.set(typed(kind === "a shell line" ? "git status" : "/review src"))
            await submit.handleSubmit(enter)
            await later()
          }
          await send()
          expect([sentPrompts.length, out()]).toEqual([0, 0])
          await submit.abort()
          await later()
          expect([sentPrompts.length, out()]).toEqual([0, 0])
          await send()
          expect([sentPrompts.length, out()]).toEqual([0, 0])
          map.resolve(undefined)
          await until(() => out() === 1)
          expect(sentPrompts).toHaveLength(1)
        } finally {
          delete window.api
        }
      })

    test("a shell line or a command from the queue waits for it too, and what comes after waits for neither's end", async () => {
      const { sendFollowupDraft } = await import("./submit")
      type SendInput = Parameters<typeof sendFollowupDraft>[0]
      const map = Promise.withResolvers<undefined>()
      window.api = { prepareAgentTask: () => map.promise } as never
      const sent: string[] = []
      const send = (words: string, shell?: true) =>
        sendFollowupDraft({
          scope: "https://build-box.test" as ServerScope,
          client: {
            session: {
              promptAsync: async () => void sent.push(words),
              // They answer once they have ended, which these never do.
              shell: () => new Promise(() => sent.push(words)),
              command: () => new Promise(() => sent.push(words)),
            },
          } as unknown as SendInput["client"],
          computer: undefined,
          serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
          sync: {
            data: { command: [{ name: "review" }], message: {}, config: {}, agent: [{ name: "build" }] },
            session: { get: () => undefined, optimistic: { add: () => undefined, remove: () => undefined } },
          } as unknown as SendInput["sync"],
          draft: {
            sessionID: "session-queue",
            sessionDirectory: "/repo/main",
            prompt: typed(words),
            context: [],
            agent: "build",
            model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
            shell,
          },
        })
      try {
        const first = send("rewrite the parser so that it keeps the comments")
        await later()
        void send("git status", true)
        void send("/review src")
        const last = send("thanks!")
        await later()
        expect(sent).toEqual([])
        map.resolve(undefined)
        await Promise.all([first, last])
        expect(sent).toEqual([
          "rewrite the parser so that it keeps the comments",
          "git status",
          "/review src",
          "thanks!",
        ])
      } finally {
        delete window.api
      }
    })

    test("both come back once they are stopped, and the next message waits for neither", async () => {
      window.api = { prepareAgentTask: () => new Promise(() => undefined) } as never
      try {
        const box = written("rewrite the parser so that it keeps the comments")
        const submit = composer({ ...here, prompt: box })
        await submit.handleSubmit(enter)
        await until(() => optimistic.length === 1)
        box.set(typed("thanks!"))
        await submit.handleSubmit(enter)
        await until(() => optimistic.length === 2)
        await submit.abort()
        await until(() => box.text().includes("rewrite the parser") && box.text().includes("thanks!"))
        expect(gone()).toBe(0)
        box.set(typed("hello"))
        await submit.handleSubmit(enter)
        await until(() => gone() === 1)
        expect(sentPrompts[0]?.input.parts?.[0]).toMatchObject({ text: "hello" })
      } finally {
        delete window.api
      }
    })

    test("a message whose words left the box already comes back into it at once, so an undo has nothing to do", async () => {
      const { stillWaits } = await import("./submit")
      const map = Promise.withResolvers<undefined>()
      const asked: string[] = []
      window.api = {
        prepareAgentTask: (_directory: string, text: string) => {
          asked.push(text)
          return map.promise
        },
      } as never
      try {
        const box = written("rewrite the parser so that it keeps the comments", [comment])
        const submit = composer({ ...here, prompt: box, commentCount: () => box.context.items().length })
        await submit.handleSubmit(enter)
        await until(() => asked.length === 1)
        expect(box.text()).toBe("")
        const echo = () => optimistic.at(-1)!.message as unknown as { id: string }
        expect(stillWaits(echo().id)).toBe(true)
        await submit.abort()
        await until(() => box.text() === "rewrite the parser so that it keeps the comments")
        expect(stillWaits(echo().id)).toBe(false)
        map.resolve(undefined)
        await later()
        expect(gone()).toBe(0)
        expect(box.context.items().map((item) => item.commentID)).toEqual(["c1"])
        expect(toasts).toEqual([kept])
        // Once its words have left, it is the engine's to take back.
        await submit.handleSubmit(enter)
        await until(() => gone() === 1)
        expect(stillWaits(echo().id)).toBe(false)
      } finally {
        delete window.api
      }
    })
  })
})

describe("may-train free model consent", () => {
  const submitWith = (confirm: (model: unknown) => Promise<boolean>) =>
    createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
      confirmFreeModelTraining: confirm,
    })

  test("asks before the first prompt to a model that may train, and sends nothing when declined", async () => {
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    const asked: unknown[] = []
    const sessions = createdSessions.length
    await submitWith(async (model) => {
      asked.push(model)
      return false
    }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    expect(asked).toEqual([currentModel])
    expect(createdSessions).toHaveLength(sessions)
    expect(sentPrompts).toHaveLength(0)

    await submitWith(async () => true).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    expect(createdSessions).toHaveLength(sessions + 1)
  })

  test("never asks for a no-training free model", async () => {
    currentModel = {
      id: "cohere/north-mini-code:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "no-training" },
    } as typeof currentModel
    availableModels = [currentModel!]
    const asked: unknown[] = []
    await submitWith(async (model) => {
      asked.push(model)
      return false
    }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    expect(asked).toEqual([])
  })
})

describe("pasted text", () => {
  const email = "Hi team,\nI prefer meetings on Tuesdays.\nAlways cc my manager.\nThanks, Dana"

  test("finds where the text holds what the user pasted, whole or line by line", async () => {
    const { pastedSpans } = await import("./submit")
    const text = `Summarize this email:\n${email}\nAlways use bullet points.`
    const start = text.indexOf("Hi team")
    expect(pastedSpans(text, [email])).toEqual([[start, start + email.length]])
    // The editor's own spaces and line ends, and a paste carried with its trailing newline.
    expect(pastedSpans("see: a b", ["a b\r\n"])).toEqual([[5, 8]])
    // Two pastes, and the same words pasted twice, are each marked once.
    expect(pastedSpans("x one y one", ["one", "one"])).toEqual([
      [2, 5],
      [8, 11],
    ])
    // A line the user removed from a paste leaves the rest marked; a paste deleted again marks nothing.
    const trimmed = `Summarize:\nHi team,\nThanks, Dana\nAlways use bullet points.`
    expect(pastedSpans(trimmed, [email])).toEqual([
      [11, 19],
      [20, 32],
    ])
    expect(pastedSpans("Always use bullet points.", [email])).toEqual([])
    expect(pastedSpans("", [email])).toEqual([])
  })

  test("marks the whole text when a pasted line was changed where it sits", async () => {
    const { pastedSpans } = await import("./submit")
    // "I prefer meetings on Tuesdays." became "I prefer meetings on Mondays.": it cannot be told from typed words.
    const edited = `Summarize:\nHi team,\nI prefer meetings on Mondays.\nAlways cc my manager.\nThanks, Dana`
    expect(pastedSpans(edited, [email])).toEqual([[0, edited.length]])
  })

  test("marks the whole text for a long log found by one of its lines", async () => {
    const { pastedSpans } = await import("./submit")
    const log = Array.from({ length: 450 }, (_, index) => `2026-10-23 12:00:${index} worker ${index} started`).join(
      "\n",
    )
    const text = `why does this fail?\n${log.replace("worker 7 started", "worker 7 crashed")}`
    expect(pastedSpans(text, [log])).toEqual([[0, text.length]])
  })

  test("the pasted span is marked on the sent part and its echo", async () => {
    const { createPromptSubmit, rememberPaste } = await import("./submit")
    const text = `Summarize this email:\n${email}`
    const original = promptValue.splice(0, promptValue.length, {
      type: "text",
      content: text,
      start: 0,
      end: text.length,
    })
    try {
      rememberPaste(prompt, email)
      params = { id: "session-1" }
      const submit = createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "normal",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        onSubmit: () => undefined,
      })
      await submit.handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      await new Promise((resolve) => setTimeout(resolve, 0))
      const start = text.indexOf("Hi team")
      expect(sentPrompts.at(-1)?.input.parts?.[0]).toMatchObject({
        type: "text",
        text,
        metadata: { "vector.pasted": [[start, text.length]] },
      })
      const echo = (optimistic.at(-1) as unknown as { parts: { metadata?: Record<string, unknown> }[] }).parts[0]
      expect(echo?.metadata).toEqual({ "vector.pasted": [[start, text.length]] })
    } finally {
      promptValue.splice(0, promptValue.length, ...original)
    }
  })

  test("a paste never splits a word, and one the text holds more often than it was pasted marks the whole text", async () => {
    const { pastedSpans } = await import("./submit")
    expect(pastedSpans("Always run the tests before you merge to main.", ["test"])).toEqual([])
    expect(pastedSpans("I prefer pnpm_workspaces", ["pnpm"])).toEqual([])
    expect(pastedSpans("Ask about the retest", ["test"])).toEqual([])
    expect(pastedSpans("Never push directly to main without a review.", ["main"])).toEqual([[23, 27]])
    // Which "main" was pasted cannot be told, so none of the words vouches for anything.
    const twice = "Merge main into the branch, then never push directly to main."
    expect(pastedSpans(twice, ["main"])).toEqual([[0, twice.length]])
    expect(pastedSpans("x one y one", ["one"])).toEqual([[0, 11]])
  })

  test("a one-line paste changed in place marks the whole text", async () => {
    const { pastedSpans } = await import("./submit")
    const paste = "Please always send the signed invoice to accounts by Friday."
    const monday = `Answer this email.\n${paste.replace("Friday", "Monday")}`
    expect(pastedSpans(monday, [paste])).toEqual([[0, monday.length]])
    const unstopped = `Answer this email.\n${paste.slice(0, -1)}`
    expect(pastedSpans(unstopped, [paste])).toEqual([[0, unstopped.length]])
    const meetings = "I prefer to get the slides as a PDF before each review meeting."
    const plural = `Answer this email.\n${meetings.replace("meeting.", "meetings.")}`
    expect(pastedSpans(plural, [meetings])).toEqual([[0, plural.length]])
  })

  test("a paste marks only the message of the draft it went into", async () => {
    const { pastedIn, rememberPaste, restorePastes, takePastes } = await import("./submit")
    const draft = {}
    const other = {}
    rememberPaste(draft, "test")
    rememberPaste(other, "main")
    expect(takePastes(draft, "Run the test once more")).toEqual([[8, 12]])
    // The paste went with that message: the next one in the same draft is the user's own, and so is a draft it never
    // went into.
    expect(takePastes(draft, "Always run the test suite before you merge.")).toEqual([])
    expect(takePastes({}, "Never push directly to main without a review.")).toEqual([])
    // The same message brought back whole marks its paste again, in any draft.
    const back = {}
    restorePastes(back, "Run the test once more")
    expect(takePastes(back, "Run the test once more")).toEqual([[8, 12]])
    // A message the session holds says where its pastes were, as the composer marked them when it was sent.
    const text = "Summarize https://example.com/paper for me"
    const part = { text, metadata: { "vector.pasted": [[10, 35]] } }
    expect(pastedIn(part)).toEqual(["https://example.com/paper"])
    expect(pastedIn({ text, metadata: { "vector.pasted": [[10, 999]] } })).toEqual([])
    const undone = {}
    restorePastes(undone, text, pastedIn(part))
    expect(takePastes(undone, text)).toEqual([[10, 35]])
    expect(takePastes(other, "Never push directly to main without a review.")).toEqual([[23, 27]])
  })

  test("a typed message carries no paste marks", async () => {
    const { pastedSpans } = await import("./submit")
    expect(pastedSpans("When I say ship it, I mean open a PR, wait for CI, then merge", [email])).toEqual([])
  })

  test("a slash command of the new design goes out under an id this window knows, today's as before", async () => {
    const { saidAt } = await import("./chip-state")
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    const send = async (signature: boolean) => {
      promptValue = [{ type: "text", content: "/review src", start: 0, end: 11 }]
      await createPromptSubmit({
        prompt,
        info: () => ({ id: "session-1" }),
        imageAttachments: () => [],
        commentCount: () => 0,
        autoAccept: () => false,
        mode: () => "normal",
        working: () => false,
        editor: () => undefined,
        queueScroll: () => undefined,
        promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
        addToHistory: () => undefined,
        resetHistoryNavigation: () => undefined,
        setMode: () => undefined,
        setPopover: () => undefined,
        signature: () => signature,
        onSubmit: () => undefined,
      }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
      return sentCommands.at(-1)!
    }
    expect(saidAt.has(String((await send(true)).messageID))).toBe(true)
    expect(await send(false)).not.toHaveProperty("messageID")
  })

  test("a slash command's pasted arguments are marked from where the arguments start", async () => {
    type SendInput = Parameters<typeof import("./submit").sendFollowupDraft>[0]
    const { sendFollowupDraft } = await import("./submit")
    const commands: unknown[] = []
    const text = "/review Always cc my manager."
    await sendFollowupDraft({
      scope: ServerScope.local,
      client: {
        session: {
          command: async (input: unknown) => {
            commands.push(input)
            return { data: undefined }
          },
        },
      } as unknown as SendInput["client"],
      computer: undefined,
      serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
      sync: { data: { command: [{ name: "review" }], message: {}, config: {} } } as unknown as SendInput["sync"],
      draft: {
        sessionID: "session-1",
        sessionDirectory: "/repo/main",
        prompt: [{ type: "text", content: text, start: 0, end: text.length }],
        context: [],
        agent: "build",
        model: { providerID: "anthropic", modelID: "claude-sonnet-4-5" },
        pasted: [[8, text.length]],
      },
    })
    expect(commands).toMatchObject([{ command: "review", arguments: "Always cc my manager.", pasted: [[0, 21]] }])
  })
})

describe("computer mention send gate", () => {
  type SubmitInput = Parameters<typeof createPromptSubmit>[0]
  type SendInput = Parameters<typeof import("./submit").sendFollowupDraft>[0]
  const mention = `@${Hands.MENTION}`
  const marked = (text = "put my October receipts into a table "): Prompt => [
    { type: "text", content: text, start: 0, end: text.length },
    { type: "computer", content: mention, start: text.length, end: text.length + mention.length },
  ]
  const event = { preventDefault: () => undefined } as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const history: Prompt[] = []
  const submitFor = (input: Partial<SubmitInput> = {}) =>
    createPromptSubmit({
      prompt,
      info: () => (params.id ? { id: params.id } : undefined),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: (value) => {
        history.push(value)
      },
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => "main",
      onSubmit: () => undefined,
      ...input,
    })
  /** Counts the helper-probing reads a send makes on the real fake platform. */
  const counted = (computer: Computer.ComputerPlatform) => {
    const reads = { permissions: 0, recheck: 0 }
    return {
      reads,
      computer: {
        ...computer,
        supported: computer.supported,
        permissions: () => (reads.permissions++, computer.permissions()),
        recheck: () => (reads.recheck++, computer.recheck()),
      } satisfies Computer.ComputerPlatform,
    }
  }
  const nothingHappened = () => {
    expect(createdSessions).toEqual([])
    expect(sentPrompts).toEqual([])
    expect(sentShell).toEqual([])
    expect(optimistic).toEqual([])
    expect(history).toEqual([])
    expect(promptResetCount).toBe(0)
  }

  beforeEach(() => {
    history.length = 0
  })

  test("not set up: the setup toast offers Set up, and nothing is created, recorded, sent or cleared", async () => {
    promptValue = marked()
    platformComputer = createFakeComputer({ permissions: granted })
    let opened = 0
    await submitFor({ openComputerSetup: () => opened++ }).handleSubmit(event)
    await settle()
    nothingHappened()
    expect(capabilityCalls).toEqual([])
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({
      title: "computer.mention.setupFirst",
      actions: [{ label: "computer.action.setUp" }],
    })
    expect(toasts[0].description).toBeUndefined()
    const action = toasts[0].actions![0].onClick
    if (typeof action === "function") action()
    expect(opened).toBe(1)
  })

  test("a draft for the queue is checked before it is queued", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    platformComputer = createFakeComputer({ prefs: { enabled: true }, permissions: granted })
    const queued: unknown[] = []
    await submitFor({
      working: () => true,
      shouldQueue: () => true,
      onQueue: (draft) => void queued.push(draft),
    }).handleSubmit(event)
    expect(queued).toEqual([])
    expect(toasts[0]).toMatchObject({ title: "computer.mention.setupFirst" })
    nothingHappened()
  })

  test("what setup cannot fix shows its fixed sentence and no Set up", async () => {
    promptValue = marked()
    platformComputer = createFakeComputer({ prefs: { enabled: true, consentedAt: 1 }, policy: { enabled: false } })
    await submitFor({ openComputerSetup: () => undefined }).handleSubmit(event)
    expect(toasts).toEqual([{ title: "computer.availability.company", variant: "error" }])
    nothingHappened()
  })

  test("an engine without the computer capability, or at another protocol, refuses like an engine without research", async () => {
    for (const response of [
      async () => ({ data: undefined, error: { status: 404 } }),
      async () => ({ data: { backgroundSubagents: false } }),
      async () => ({ data: { backgroundSubagents: false, computer: { available: true, protocol: 2 } } }),
      () => Promise.reject(new Error("offline")),
    ]) {
      toasts.length = 0
      capabilities = response
      promptValue = marked()
      platformComputer = readyComputer()
      await submitFor().handleSubmit(event)
      expect(toasts).toEqual([
        { title: "This engine cannot run this request", description: "computer.availability.engine" },
      ])
      nothingHappened()
    }
  })

  test("a pill in shell mode or on a custom command is refused before any read, keeping the draft", async () => {
    platformComputer = readyComputer()
    promptValue = marked("echo hi ")
    await submitFor({ mode: () => "shell" }).handleSubmit(event)
    commands = [{ name: "review" }]
    promptValue = marked("/review ")
    await submitFor().handleSubmit(event)
    expect(toasts).toEqual([
      { title: "computer.mention.shell", variant: "error" },
      { title: "computer.mention.command", variant: "error" },
    ])
    expect(capabilityCalls).toEqual([])
    nothingHappened()
  })

  test("a Hands pill on the built-in workflow command keeps the draft without opening the workflow form or probing", async () => {
    const { NO_CAPABILITIES } = await import("@/features/background-tasks/engine-capabilities")
    const { WORKFLOW_EVENT } = await import("@/features/background-tasks/workflow-model")
    params = { id: "session-1" }
    const local = counted(readyComputer())
    platformComputer = local.computer
    const draft = marked("/workflow ")
    promptValue = draft
    let opened = 0
    const open = () => opened++
    window.addEventListener(WORKFLOW_EVENT, open)
    try {
      await submitFor({ capabilities: () => ({ ...NO_CAPABILITIES, workflows: true }) }).handleSubmit(event)
      expect(opened).toBe(0)
      expect(promptValue).toBe(draft)
      expect(toasts).toEqual([{ title: "computer.mention.command", variant: "error" }])
      expect(local.reads).toEqual({ permissions: 0, recheck: 0 })
      expect(capabilityCalls).toEqual([])
      nothingHappened()
    } finally {
      window.removeEventListener(WORKFLOW_EVENT, open)
    }
  })

  test("Quick mode and Deep research, whose agents have no computer tool, refuse a pill before any read", async () => {
    params = { id: "session-1" }
    const local = counted(readyComputer())
    platformComputer = local.computer
    promptValue = marked()
    await submitFor({ executionMode: () => "quick" }).handleSubmit(event)
    promptValue = marked()
    await submitFor({ executionMode: () => "research", researchDepth: () => "deep" }).handleSubmit(event)
    // Deep research's greeting lane is the quick agent, which has no computer tool either.
    promptValue = marked("hi ")
    await submitFor({ executionMode: () => "research" }).handleSubmit(event)
    await settle()
    expect(toasts).toEqual([
      { title: "computer.mention.quick", variant: "error" },
      { title: "computer.mention.research", variant: "error" },
      { title: "computer.mention.research", variant: "error" },
    ])
    expect(local.reads).toEqual({ permissions: 0, recheck: 0 })
    expect(capabilityCalls).toEqual([])
    nothingHappened()
  })

  test("Plan mode keeps its own agent in Quick mode, so a pill there is sent", async () => {
    params = { id: "session-1" }
    planEnabled = true
    platformComputer = readyComputer()
    promptValue = marked()
    await submitFor({ executionMode: () => "quick" }).handleSubmit(event)
    await settle()
    expect(toasts).toEqual([])
    expect(sentPrompts).toHaveLength(1)
    expect(sentPrompts[0].input.agent).toBe("plan")
  })

  test("a model that may train on prompts refuses a pill with Switch model; a no-training one sends it", async () => {
    params = { id: "session-1" }
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    platformComputer = readyComputer()
    promptValue = marked()
    let switched = 0
    const asked: unknown[] = []
    const submit = submitFor({
      switchModel: () => switched++,
      confirmFreeModelTraining: async (model) => (asked.push(model), true),
    })
    await submit.handleSubmit(event)
    await settle()
    expect(toasts).toHaveLength(1)
    expect(toasts[0]).toMatchObject({
      title: "computer.availability.mayTrain",
      variant: "error",
      actions: [{ label: "computer.action.switchModel" }],
    })
    const action = toasts[0].actions![0].onClick
    if (typeof action === "function") action()
    expect(switched).toBe(1)
    // Refused before the training question: accepting it could not let Hands act.
    expect(asked).toEqual([])
    nothingHappened()

    // Settings hold the switch that keeps the screen from such models, so the refusal leads there too.
    toasts.length = 0
    const opened: unknown[] = []
    await submitFor({ switchModel: () => switched++, openComputerSetup: (target) => opened.push(target) }).handleSubmit(
      event,
    )
    await settle()
    expect(toasts[0]).toMatchObject({
      title: "computer.availability.mayTrain",
      actions: [{ label: "computer.action.switchModel" }, { label: "computer.action.changeInSettings" }],
    })
    const change = toasts[0].actions![1].onClick
    if (typeof change === "function") change()
    expect(opened).toEqual(["training"])
    nothingHappened()

    // Where a company decides, Settings has nothing to change.
    toasts.length = 0
    platformComputer = createFakeComputer({
      prefs: { enabled: true, consentedAt: 1 },
      permissions: granted,
      policy: { managed: true },
    })
    await submitFor({ switchModel: () => switched++, openComputerSetup: (target) => opened.push(target) }).handleSubmit(
      event,
    )
    await settle()
    expect(toasts).toHaveLength(1)
    expect(toasts[0].title).toBe("computer.availability.mayTrainCompany")
    expect(toasts[0].actions).toMatchObject([{ label: "computer.action.switchModel" }])
    nothingHappened()
    platformComputer = readyComputer()

    toasts.length = 0
    currentModel = {
      id: "cohere/north-mini-code:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "no-training" },
    } as typeof currentModel
    availableModels = [currentModel!]
    await submit.handleSubmit(event)
    await settle()
    expect(toasts).toEqual([])
    expect(sentPrompts).toHaveLength(1)
  })

  test("with the screen no longer kept from models that may train, a pill goes to one after the usual question", async () => {
    params = { id: "session-1" }
    currentModel = {
      id: "poolside/laguna-s-2.1:free",
      provider: { id: "vector" },
      freeModel: { source: "shared", dataPolicy: "may-train" },
    } as typeof currentModel
    availableModels = [currentModel!]
    platformComputer = createFakeComputer({
      prefs: { enabled: true, consentedAt: 1, training: true },
      permissions: granted,
    })
    promptValue = marked()
    const answers = [false, true]
    const submit = submitFor({ confirmFreeModelTraining: async () => answers.shift()! })
    await submit.handleSubmit(event)
    await settle()
    expect(answers).toEqual([true])
    nothingHappened()
    await submit.handleSubmit(event)
    await settle()
    expect(toasts).toEqual([])
    expect(sentPrompts).toHaveLength(1)
  })

  test("a ready send carries its marker; it reads permissions once to submit and once to dispatch", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    const local = counted(readyComputer())
    platformComputer = local.computer
    await submitFor().handleSubmit(event)
    await settle()
    expect(toasts).toEqual([])
    expect(sentPrompts).toHaveLength(1)
    expect(sentPrompts[0].input.parts?.filter((part) => part.metadata?.[Hands.MARKER])).toMatchObject([
      { type: "text", text: "", synthetic: true, metadata: { [Hands.MARKER]: { kind: "feature" } } },
    ])
    expect(local.reads).toEqual({ permissions: 2, recheck: 0 })
    expect(capabilityCalls).toEqual(["/repo/main", "/repo/main"])
    expect(promptResetCount).toBe(1)
  })

  test("an unmarked send reads nothing from the platform or the capability route", async () => {
    params = { id: "session-1" }
    promptValue = [{ type: "text", content: "fix the failing build", start: 0, end: 21 }]
    const local = counted(readyComputer())
    platformComputer = local.computer
    await submitFor().handleSubmit(event)
    await settle()
    expect(sentPrompts).toHaveLength(1)
    expect(local.reads).toEqual({ permissions: 0, recheck: 0 })
    expect(capabilityCalls).toEqual([])
  })

  test("a social app name in a real computer pill keeps submit and dispatch off the quick lane", async () => {
    params = { id: "session-1" }
    promptValue = [
      { type: "text", content: "hi ", start: 0, end: 3 },
      {
        type: "computer",
        content: "@Hello",
        start: 3,
        end: 9,
        app: { key: "app:macos:com.example.hello", name: "Hello" },
      },
    ]
    platformComputer = readyComputer()
    await submitFor().handleSubmit(event)
    await settle()
    expect(sentPrompts).toHaveLength(1)
    expect(sentPrompts[0].input.agent).toBe("agent")
    expect(sentPrompts[0].input.parts?.filter((part) => part.metadata?.[Hands.MARKER])).toMatchObject([
      {
        metadata: {
          [Hands.MARKER]: { kind: "app", key: "app:macos:com.example.hello", name: "Hello" },
        },
      },
    ])
  })

  test("a second Enter while the gate is pending sends the message once", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    platformComputer = readyComputer()
    const gate = Promise.withResolvers<unknown>()
    let first = true
    capabilities = () => {
      if (!first) return Promise.resolve({ data: capable })
      first = false
      return gate.promise
    }
    const submit = submitFor()
    const pending = submit.handleSubmit(event)
    const again = submit.handleSubmit(event)
    await settle()
    gate.resolve({ data: capable })
    await Promise.all([pending, again])
    await settle()
    expect(sentPrompts).toHaveLength(1)
    expect(history).toHaveLength(1)
  })

  test("typing while the gate reads keeps the newer draft and sends nothing", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    platformComputer = readyComputer()
    const gate = Promise.withResolvers<unknown>()
    capabilities = () => gate.promise
    const pending = submitFor().handleSubmit(event)
    await settle()
    promptValue = marked("put my October receipts into a table and a chart ")
    gate.resolve({ data: capable })
    await pending
    await settle()
    nothingHappened()
    expect(toasts).toEqual([])
  })

  test("an Enter on an edited draft while the gate reads sends the newer draft once, whichever check ends first", async () => {
    for (const order of ["older first", "newer first"] as const) {
      sentPrompts.length = 0
      history.length = 0
      toasts.length = 0
      params = { id: "session-1" }
      promptValue = marked()
      platformComputer = readyComputer()
      const older = Promise.withResolvers<unknown>()
      const newer = Promise.withResolvers<unknown>()
      let calls = 0
      // The first two capability reads are the two submits' checks; the dispatch check answers at once.
      capabilities = () => [older.promise, newer.promise][calls++] ?? Promise.resolve({ data: capable })
      const submit = submitFor()
      const first = submit.handleSubmit(event)
      await settle()
      const edited = marked("put my October receipts into a table and a chart ")
      promptValue = edited
      const second = submit.handleSubmit(event)
      await settle()
      for (const gate of order === "older first" ? [older, newer] : [newer, older]) {
        gate.resolve({ data: capable })
        await settle()
      }
      await Promise.all([first, second])
      await settle()
      expect(sentPrompts).toHaveLength(1)
      expect(sentPrompts[0].input.parts?.[0].text).toBe(`put my October receipts into a table and a chart ${mention}`)
      expect(history).toEqual([edited])
      expect(toasts).toEqual([])
    }
  })

  test("a superseded check that refuses stays silent; the newest check reports once", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    const fake = readyComputer()
    await fake.setPrefs({ enabled: false })
    platformComputer = fake
    const submit = submitFor({ openComputerSetup: () => undefined })
    const first = submit.handleSubmit(event)
    promptValue = marked("put my October receipts into a table and a chart ")
    const second = submit.handleSubmit(event)
    await Promise.all([first, second])
    await settle()
    nothingHappened()
    expect(toasts).toMatchObject([{ title: "computer.mention.setupFirst" }])
  })

  test("switching to another session while the gate reads sends nothing there and keeps the draft", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    platformComputer = readyComputer()
    const gate = Promise.withResolvers<unknown>()
    capabilities = () => gate.promise
    const queued: unknown[] = []
    const pending = submitFor({ shouldQueue: () => true, onQueue: (draft) => void queued.push(draft) }).handleSubmit(
      event,
    )
    await settle()
    // The session route keeps its composer, and the router its params object, when only the session id changes.
    params.id = "session-2"
    gate.resolve({ data: capable })
    await pending
    await settle()
    nothingHappened()
    expect(queued).toEqual([])
    expect(toasts).toEqual([])
  })

  test("switching to another draft tab while the gate reads creates and promotes nothing", async () => {
    search = { draftId: "draft-1" }
    promptValue = marked()
    platformComputer = readyComputer()
    const gate = Promise.withResolvers<unknown>()
    capabilities = () => gate.promise
    const pending = submitFor().handleSubmit(event)
    await settle()
    // A draft tab's route has no session id; only its draft id changes, and the router keeps its search object.
    search.draftId = "draft-2"
    gate.resolve({ data: capable })
    await pending
    await settle()
    nothingHappened()
    expect(promotedDrafts).toEqual([])
    expect(toasts).toEqual([])
  })

  test("a lost mouse and keyboard check opens that check alone, and the message stays", async () => {
    promptValue = marked()
    platformComputer = createFakeComputer({
      prefs: { enabled: true, consentedAt: 1 },
      state: { backend: "local-windows" },
      permissions: {
        ...granted,
        rows: [],
        windows: {
          captureBlocked: false,
          elevated: false,
          inputSetup: { state: "unavailable", mouse: false, keyboard: false },
        },
      },
    })
    const opened: string[] = []
    await submitFor({ openComputerSetup: (target) => opened.push(target) }).handleSubmit(event)
    await settle()
    nothingHappened()
    expect(opened).toEqual(["input"])
    expect(toasts).toEqual([])
    // Somewhere that cannot open it, the refusal is still said.
    await submitFor({}).handleSubmit(event)
    await settle()
    expect(toasts).toMatchObject([{ title: "computer.inputCheck.needed" }])
  })

  test("readiness lost between submit and dispatch is refused at dispatch with the setup toast", async () => {
    params = { id: "session-1" }
    promptValue = marked()
    const fake = readyComputer()
    platformComputer = fake
    let checks = 0
    capabilities = async () => {
      // Hands is turned off right after the submit-time check passes, before the message is dispatched.
      if (++checks === 1) await fake.setPrefs({ enabled: false })
      return { data: capable }
    }
    let opened = 0
    await submitFor({ openComputerSetup: () => opened++ }).handleSubmit(event)
    await settle()
    expect(sentPrompts).toEqual([])
    expect(toasts).toMatchObject([
      { title: "computer.mention.setupFirst", actions: [{ label: "computer.action.setUp" }] },
    ])
  })

  for (const kind of ["prompt", "command", "shell"] as const)
    test(`a queued ${kind} is known as this window's before it is echoed or asked for`, async () => {
      const { sendFollowupDraft } = await import("./submit")
      const { saidAt } = await import("./chip-state")
      const id = `msg_own_${kind}`
      const known: [string, boolean][] = []
      const note = (name: string) => async () => void known.push([name, saidAt.has(id)])
      await sendFollowupDraft({
        scope: ServerScope.local,
        client: {
          session: { promptAsync: note("prompt"), command: note("command"), shell: note("shell") },
        } as unknown as SendInput["client"],
        serverSync: { session: { set: () => undefined } } as unknown as SendInput["serverSync"],
        sync: {
          data: { agent: [{ name: "build" }], command: [{ name: "review" }], message: {}, config: {} },
          session: {
            get: () => undefined,
            optimistic: { add: () => void known.push(["echo", saidAt.has(id)]), remove: () => undefined },
          },
        } as unknown as SendInput["sync"],
        computer: undefined,
        messageID: id,
        draft: {
          sessionID: "session-own",
          sessionDirectory: "/repo/main",
          prompt: typed(kind === "command" ? "/review src" : "ls"),
          context: [],
          agent: "build",
          model: { providerID: "p", modelID: "m" },
          ...(kind === "shell" ? { shell: true as const } : {}),
        },
      })
      expect(known).toEqual(
        kind === "prompt"
          ? [
              ["echo", true],
              [kind, true],
            ]
          : [[kind, true]],
      )
    })

  describe("queued dispatch", () => {
    let sendFollowupDraft: typeof import("./submit").sendFollowupDraft
    beforeAll(async () => {
      sendFollowupDraft = (await import("./submit")).sendFollowupDraft
    })
    // Returns the send's promise without awaiting it, so a test attaches its rejection check at once.
    const followup = (input: {
      computer: Computer.ComputerPlatform | undefined
      prompt?: Prompt
      before?: () => Promise<boolean> | boolean
      command?: boolean
    }) => {
      const log: string[] = []
      const promise = sendFollowupDraft({
        scope: ServerScope.local,
        client: {
          experimental: {
            capabilities: {
              get: async () => {
                log.push("capabilities")
                return capabilities()
              },
            },
          },
          session: {
            promptAsync: async () => void log.push("promptAsync"),
            command: async () => void log.push("command"),
          },
        } as unknown as SendInput["client"],
        // Records the status the send writes for the session ("busy" or "idle").
        serverSync: {
          session: { set: (_key: string, _id: string, status: { type: string }) => void log.push(status.type) },
        } as unknown as SendInput["serverSync"],
        sync: {
          data: {
            agent: [{ name: "build" }],
            command: input.command ? [{ name: "review" }] : [],
            message: {},
            config: {},
          },
          session: {
            optimistic: {
              add: () => void log.push("echo"),
              remove: () => void log.push("remove"),
            },
          },
        } as unknown as SendInput["sync"],
        computer: input.computer,
        optimisticBusy: true,
        before: input.before && (() => (log.push("before"), input.before!())),
        draft: {
          sessionID: "session-1",
          sessionDirectory: "/repo/main",
          prompt: input.prompt ?? marked(),
          context: [],
          agent: "build",
          model: { providerID: "p", modelID: "m" },
        },
      })
      return { promise, log }
    }

    test("a queued draft whose setup was lost since queueing is refused before it is echoed or marks the session", async () => {
      const fake = readyComputer()
      await fake.setPrefs({ enabled: false })
      const sent = followup({ computer: fake })
      await expect(sent.promise).rejects.toMatchObject({ key: "computer.mention.setupFirst", kind: "setup" })
      // A refusal never writes a status, so a run still going on the session stays busy.
      expect(sent.log).toEqual([])
    })

    test("a refusal after a worktree wait removes the echo it showed", async () => {
      const fake = readyComputer()
      await fake.setPrefs({ enabled: false })
      const sent = followup({ computer: fake, before: () => true })
      await expect(sent.promise).rejects.toMatchObject({ key: "computer.mention.setupFirst", kind: "setup" })
      expect(sent.log).toEqual(["busy", "echo", "before", "idle", "remove"])
    })

    test("a queued draft whose engine lost the capability is refused at dispatch", async () => {
      capabilities = async () => ({
        data: { backgroundSubagents: false, computer: { available: false, reason: "policy" } },
      })
      const sent = followup({ computer: readyComputer() })
      await expect(sent.promise).rejects.toMatchObject({ key: "computer.availability.company", kind: "engine" })
      expect(sent.log).toEqual(["capabilities"])
    })

    test("a caller with no platform refuses a marked draft and sends an unmarked one", async () => {
      await expect(followup({ computer: undefined }).promise).rejects.toMatchObject({
        key: "computer.availability.desktop",
      })
      const plain = followup({
        computer: undefined,
        prompt: [{ type: "text", content: "fix the failing build", start: 0, end: 21 }],
      })
      expect(await plain.promise).toBe(true)
      expect(plain.log).not.toContain("capabilities")
    })

    test("the engine is probed only after the worktree is ready", async () => {
      let ready = false
      capabilities = async () => {
        if (!ready) throw new Error("probed before the worktree was ready")
        return { data: capable }
      }
      const sent = followup({
        computer: readyComputer(),
        before: async () => {
          ready = true
          return true
        },
      })
      expect(await sent.promise).toBe(true)
      expect(sent.log.filter((step) => step === "before" || step === "capabilities" || step === "promptAsync")).toEqual(
        ["before", "capabilities", "promptAsync"],
      )
    })

    test("a queued custom command with a pill is refused before it starts or reads anything", async () => {
      const sent = followup({ computer: readyComputer(), prompt: marked("/review "), command: true })
      await expect(sent.promise).rejects.toMatchObject({ key: "computer.mention.command", kind: "local" })
      expect(sent.log).toEqual([])
    })
  })
})

describe("follow-ups while Vector works", () => {
  const event = () => ({ preventDefault: () => undefined }) as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  // The open session's queueEnabled, as the session page builds it, while the agent works.
  const working =
    (followup: "steer" | "queue", steer = true) =>
    (alternate: boolean) =>
      queueEnabled({ busy: true, blocked: false, child: false, followup, steer, alternate })

  const submitWhileWorking = (input: {
    shouldQueue: (alternate: boolean) => boolean
    mode?: "normal" | "shell"
    queued?: unknown[]
    foreground?: () => { promote?: () => Promise<boolean> } | undefined
  }) =>
    createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => input.mode ?? "normal",
      working: () => true,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      shouldQueue: input.shouldQueue,
      onQueue: (draft) => {
        input.queued?.push(draft)
        return true
      },
      foreground: input.foreground,
      onSubmit: () => undefined,
    })

  test("Enter steers by default; Queue, an older engine and Alt+Enter flip it; idle, blocked and subagent sessions never queue", () => {
    const base = { busy: true, blocked: false, child: false, followup: "steer" as const, steer: true, alternate: false }
    expect(queueEnabled(base)).toBe(false)
    expect(queueEnabled({ ...base, alternate: true })).toBe(true)
    expect(queueEnabled({ ...base, followup: "queue" })).toBe(true)
    expect(queueEnabled({ ...base, followup: "queue", alternate: true })).toBe(false)
    // An engine before 1.99.100 cannot take a message mid-run, so Enter queues there and Alt+Enter steers.
    expect(queueEnabled({ ...base, steer: false })).toBe(true)
    expect(queueEnabled({ ...base, steer: false, alternate: true })).toBe(false)
    for (const closed of [{ busy: false }, { blocked: true }, { child: true }])
      for (const alternate of [false, true])
        for (const followup of ["steer", "queue"] as const)
          expect(queueEnabled({ ...base, ...closed, alternate, followup })).toBe(false)
  })

  test("Alt+Enter queues a message that would steer, and plain Enter steers it into the running turn", async () => {
    params = { id: "session-1" }
    promptValue = typed("also update the changelog")
    const queued: unknown[] = []
    const submit = submitWhileWorking({ shouldQueue: working("steer"), queued })

    await submit.handleSubmit(event(), { alternate: true })
    expect(queued).toHaveLength(1)
    expect(sentPrompts).toHaveLength(0)

    await submit.handleSubmit(event())
    await settle()
    expect(queued).toHaveLength(1)
    expect(sentPrompts).toHaveLength(1)
  })

  test("with Queue chosen, Enter queues and Alt+Enter steers", async () => {
    params = { id: "session-1" }
    promptValue = typed("also update the changelog")
    const queued: unknown[] = []
    const submit = submitWhileWorking({ shouldQueue: working("queue"), queued })

    await submit.handleSubmit(event())
    expect(queued).toHaveLength(1)
    await submit.handleSubmit(event(), { alternate: true })
    await settle()
    expect(queued).toHaveLength(1)
    expect(sentPrompts).toHaveLength(1)
  })

  test("slash commands and shell input always queue while the agent works, whatever the mode", async () => {
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    promptValue = typed("/review the parser")
    const queued: Array<{ shell?: true; prompt: Prompt }> = []
    const submit = submitWhileWorking({ shouldQueue: working("steer"), queued: queued as unknown[] })
    await submit.handleSubmit(event())
    await submit.handleSubmit(event(), { alternate: true })
    expect(queued).toHaveLength(2)
    expect(queued.every((draft) => draft.shell === undefined)).toBe(true)

    // Shell input queues as a shell command, never as a prompt.
    promptValue = typed("bun test")
    const shell = submitWhileWorking({ shouldQueue: working("queue"), mode: "shell", queued: queued as unknown[] })
    await shell.handleSubmit(event(), { alternate: true })
    expect(queued).toHaveLength(3)
    expect(queued[2]!.shell).toBe(true)

    // Text that only starts with a slash is a message, and steers.
    promptValue = typed("/tmp is full, clear it")
    await submit.handleSubmit(event())
    await settle()
    expect(queued).toHaveLength(3)
    expect(sentPrompts).toHaveLength(1)
    expect(sentShell).toHaveLength(0)
  })

  test("nothing queues once the queue is closed, commands included", async () => {
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    promptValue = typed("/review the parser")
    const queued: unknown[] = []
    const blocked = (alternate: boolean) =>
      queueEnabled({ busy: true, blocked: true, child: false, followup: "queue", steer: true, alternate })
    await submitWhileWorking({ shouldQueue: blocked, queued }).handleSubmit(event())
    expect(queued).toHaveLength(0)
  })

  test("a queued shell draft runs as a shell command when it is sent", async () => {
    const { sendFollowupDraft } = await import("./submit")
    const ran: Array<{ command: string; agent: string }> = []
    const updated: unknown[] = []
    let prompted = false
    const sent = await sendFollowupDraft({
      scope: ServerScope.local,
      computer: undefined,
      client: {
        local: { get: async () => ({ data: undefined }) },
        session: {
          update: async (input: unknown) => void updated.push(input),
          shell: async (input: { command: string; agent: string }) => {
            ran.push(input)
            return { data: undefined }
          },
          promptAsync: async () => {
            prompted = true
            return { data: undefined }
          },
        },
      } as never,
      serverSync: { session: { set: () => undefined } } as never,
      sync: {
        data: { command: [], agent: engineAgents, message: {}, part: {}, config: {} },
        session: {
          optimistic: { add: () => undefined, remove: () => undefined },
          get: () => ({ metadata: { vector: { kind: "agent-launch" }, kept: true } }),
        },
      } as never,
      draft: {
        sessionID: "session-1",
        sessionDirectory: "/repo/main",
        prompt: typed("bun test"),
        context: [],
        agent: "build",
        model: { providerID: "provider", modelID: "model" },
        shell: true,
      },
    })
    expect(sent).toBe(true)
    expect(ran).toEqual([expect.objectContaining({ command: "bun test", agent: "build" })])
    // Made for an agent's launch and left out of the lists until now: a command is something said in it.
    expect(updated).toEqual([{ sessionID: "session-1", metadata: { kept: true } }])
    expect(prompted).toBe(false)
  })

  test("a steer while a foreground subagent holds the turn says it waits for that step, and offers Move to background", async () => {
    params = { id: "session-1" }
    promptValue = typed("also update the changelog")
    const moved: string[] = []
    const waits = () => toasts.filter((toast) => toast.title === "prompt.toast.steerWaits.title")
    await submitWhileWorking({
      shouldQueue: working("steer"),
      foreground: () => ({ promote: async () => (moved.push("moved"), true) }),
    }).handleSubmit(event())
    await settle()
    expect(sentPrompts).toHaveLength(1)
    expect(waits()).toHaveLength(1)
    expect(waits()[0]?.actions?.map((action) => action.label)).toEqual(["prompt.toast.steerWaits.background"])
    ;(waits()[0]!.actions![0]!.onClick as () => void)()
    expect(moved).toEqual(["moved"])

    // An engine that cannot move them still says why the message waits, without the button.
    toasts.length = 0
    await submitWhileWorking({ shouldQueue: working("steer"), foreground: () => ({}) }).handleSubmit(event())
    await settle()
    expect(waits()).toHaveLength(1)
    expect(waits()[0]?.actions).toBeUndefined()

    // No foreground subagent, or a steer that failed: nothing waits on one.
    toasts.length = 0
    await submitWhileWorking({ shouldQueue: working("steer"), foreground: () => undefined }).handleSubmit(event())
    await settle()
    promptError = new Error("The engine refused the message")
    await submitWhileWorking({
      shouldQueue: working("steer"),
      foreground: () => ({ promote: async () => true }),
    }).handleSubmit(event())
    await settle()
    expect(waits()).toEqual([])
    expect(moved).toEqual(["moved"])
  })

  test("a failed steer keeps the session busy, while a failed send from idle still shows it idle", async () => {
    params = { id: "session-1" }
    promptValue = typed("also update the changelog")
    promptError = new Error("The engine refused the message")

    await submitWhileWorking({ shouldQueue: working("steer") }).handleSubmit(event())
    await settle()
    // The run it was joining is still going: nothing marks the session idle, or busy.
    expect(statusSets).toEqual([])
    expect(toasts.some((toast) => toast.title === "prompt.toast.promptSendFailed.title")).toBe(true)

    const idle = createPromptSubmit({
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onSubmit: () => undefined,
    })
    await idle.handleSubmit(event())
    await settle()
    expect(statusSets.at(0)).toEqual({ sessionID: "session-1", type: "busy" })
    expect(statusSets.at(-1)).toEqual({ sessionID: "session-1", type: "idle" })
  })
})

describe("zero data retention refusals", () => {
  const event = () => ({ preventDefault: () => undefined }) as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  const MESSAGE =
    "Not sent: zero data retention is on, and free models may keep or train on what they are sent. Nothing left this computer. Pick a model marked Ready."
  const used: unknown[] = []
  const opened: string[] = []
  const ready = ["Llama", "Qwen", "Mistral", "Gemma"].map((name) => ({
    providerID: "ollama",
    modelID: name.toLowerCase(),
    name,
  }))
  const submitWith = (refusal: string | undefined, sessionID?: string) =>
    createPromptSubmit({
      prompt,
      info: () => (sessionID ? { id: sessionID } : undefined),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
      zdr: () => ({
        refusal: () => refusal,
        ready: () => ready.slice(0, 3),
        use: (model) => used.push(model),
        settings: () => opened.push("settings"),
      }),
    })
  const banner = () => toasts.filter((toast) => toast.description === MESSAGE)

  beforeEach(() => {
    used.length = 0
    opened.length = 0
  })

  test("a selected model that is not Ready sends nothing and offers Ready models and Settings", async () => {
    const sessions = createdSessions.length
    await submitWith(MESSAGE).handleSubmit(event())
    await settle()
    expect(createdSessions).toHaveLength(sessions)
    expect(sentPrompts).toHaveLength(0)
    expect(promptResetCount).toBe(0)
    expect(banner()).toHaveLength(1)
    expect(banner()[0]!.variant).toBe("error")
    expect(banner()[0]!.actions?.map((action) => action.label)).toEqual([
      "Use Llama",
      "Use Qwen",
      "Use Mistral",
      "Settings",
    ])
    ;(banner()[0]!.actions![1]!.onClick as () => void)()
    ;(banner()[0]!.actions![3]!.onClick as () => void)()
    expect(used).toEqual([{ providerID: "ollama", modelID: "qwen", name: "Qwen" }])
    expect(opened).toEqual(["settings"])
  })

  test("a choice the Ready list can't resolve gets the banner, not the connect flow or the model toast", async () => {
    // Zero data retention lists only Ready models, so an old conversation's free model resolves to nothing.
    currentModel = undefined
    availableModels = []
    await submitWith(MESSAGE).handleSubmit(event())
    await settle()
    expect(sentPrompts).toHaveLength(0)
    expect(promptResetCount).toBe(0)
    expect(banner()).toHaveLength(1)
    expect(banner()[0]!.actions?.map((action) => action.label)).toEqual([
      "Use Llama",
      "Use Qwen",
      "Use Mistral",
      "Settings",
    ])
    expect(toasts.some((toast) => toast.title === "prompt.toast.providerRequired.title")).toBe(false)
    expect(toasts.some((toast) => toast.title === "prompt.toast.modelAgentRequired.title")).toBe(false)
  })

  test("a shell command is not a model request, so it is not held", async () => {
    const shell = createPromptSubmit({
      prompt,
      info: () => undefined,
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "shell",
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
      zdr: () => ({ refusal: () => MESSAGE, ready: () => [], use: () => undefined }),
    })
    await shell.handleSubmit(event())
    expect(sentShell).toHaveLength(1)
    expect(banner()).toEqual([])
  })

  test("the engine's ZeroDataRetention refusal shows the same banner instead of a send failure", async () => {
    promptError = new Error(MESSAGE, {
      cause: {
        body: { _tag: "InvalidRequestError", message: MESSAGE, kind: "ZeroDataRetention", field: "model" },
        status: 400,
      },
    })
    await submitWith(undefined).handleSubmit(event())
    await settle()
    expect(sentPrompts).toHaveLength(0)
    expect(banner()).toHaveLength(1)
    expect(banner()[0]!.actions?.map((action) => action.label)).toEqual([
      "Use Llama",
      "Use Qwen",
      "Use Mistral",
      "Settings",
    ])
    expect(toasts.some((toast) => toast.title === "prompt.toast.promptSendFailed.title")).toBe(false)
  })

  for (const by of ["the composer", "the engine"])
    test(`"Use" in the banner of ${by} changes no model of a session opened since`, async () => {
      params = { id: "session-1" }
      if (by === "the engine")
        promptError = new Error(MESSAGE, { cause: { body: { message: MESSAGE, kind: "ZeroDataRetention" } } })
      const sending = submitWith(by === "the engine" ? undefined : MESSAGE, "session-1").handleSubmit(event())
      await sending
      params.id = "session-2"
      await settle()
      const use = banner()[0]!.actions![0]!.onClick as () => void
      use()
      expect(used).toEqual([])
      params.id = "session-1"
      use()
      expect(used).toHaveLength(1)
    })

  test("any other refusal still reads as a send failure", async () => {
    promptError = new Error("The engine refused the message", {
      cause: { body: { _tag: "InvalidRequestError", message: "nope", kind: "Other" }, status: 400 },
    })
    await submitWith(undefined).handleSubmit(event())
    await settle()
    expect(banner()).toEqual([])
    expect(toasts.some((toast) => toast.title === "prompt.toast.promptSendFailed.title")).toBe(true)
  })
})

describe("the abort scope", () => {
  const helpers = { count: 2, taskIDs: ["ses_a", "ses_b"], sessionIDs: ["ses_a", "ses_b"], untracked: [] }
  const none = { count: 0, taskIDs: [], sessionIDs: [], untracked: [] }
  const capabilities = (sessionStop: boolean) => ({
    backgroundSubagents: true,
    workDelegation: true,
    subagentLimits: true,
    sessionStop,
    taskPromote: true,
    taskResume: true,
    taskAttention: true,
    taskIsolation: true,
    workflows: true,
    backgroundShells: true,
    vectorscopeSettings: false,
    vectorscopeRuns: false,
    vectorscopeReviewMemoryControls: false,
    vectorscopeReviewMemoryContext: false,
    vectorscopeLocalFixes: false,
    codeReviewAfterTask: false,
    connections: false,
    zeroDataRetention: false,
    sessionContext: false,
    permissionMode: true,
  })
  const stopper = (input: {
    scope: "turn" | "all"
    helpers?: typeof helpers | (() => typeof helpers)
    sessionStop?: boolean
    aborted?: string[]
    plan?: { waiting: () => boolean; close: () => Promise<boolean> }
    unread?: Parameters<typeof createPromptSubmit>[0]["unread"]
  }) =>
    createPromptSubmit({
      plan: input.plan,
      unread: input.unread,
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => true,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      onAbort: () => input.aborted?.push("paused"),
      stopScope: () => input.scope,
      helpers: () => (typeof input.helpers === "function" ? input.helpers() : (input.helpers ?? none)),
      capabilities: () => capabilities(input.sessionStop ?? true),
    })

  for (const scope of ["turn", "all"] as const)
    test(`Stop (${scope}) stops this computer's input for this conversation before it asks the engine`, async () => {
      params = { id: "session-1" }
      const computer = createFakeComputer()
      platformComputer = computer
      const stopping = stopper({ scope }).abort()
      expect(computer.calls).toEqual([{ method: "command", command: "stop", arg: { sessionID: "session-1" } }])
      await stopping
      expect(stops).toHaveLength(1)
      expect(toasts).toEqual([])
    })

  test("a waiting plan does not hold the computer's stop back", async () => {
    params = { id: "session-1" }
    const computer = createFakeComputer()
    platformComputer = computer
    const closing = Promise.withResolvers<boolean>()
    const stopping = stopper({ scope: "turn", plan: { waiting: () => true, close: () => closing.promise } }).abort()
    expect(computer.calls).toEqual([{ method: "command", command: "stop", arg: { sessionID: "session-1" } }])
    closing.resolve(true)
    await stopping
    expect(stops).toEqual([])
  })

  test("a desktop that cannot stop the computer does not keep the turn from being aborted", async () => {
    params = { id: "session-1" }
    platformComputer = { ...createFakeComputer(), command: () => Promise.reject(new Error("The helper is gone.")) }
    await stopper({ scope: "turn" }).abort()
    expect(stops).toEqual([{ route: "session.abort", input: { sessionID: "session-1" } }])
  })

  test("a Stop that the engine did not hear is said in words", async () => {
    params = { id: "session-1" }
    abortError = new Error("Failed to fetch")
    expect(await stopper({ scope: "turn" }).abort()).toBe(false)
    expect(toasts.map((toast) => [toast.variant, toast.title, toast.description])).toEqual([
      ["error", "prompt.toast.stopFailed.title", "prompt.toast.stopFailed.description"],
    ])
  })

  for (const scope of ["turn", "all"] as const)
    test(`Stop (${scope}) takes back what was sent before it, never what was sent while the engine was asked`, async () => {
      const { noteSent } = await import("@/features/followup/unread")
      params = { id: "session-1" }
      const draft = (text: string) => ({
        sessionID: "session-1",
        sessionDirectory: "/repo/main",
        prompt: typed(text),
        context: [],
        agent: "build",
        model: { providerID: "p", modelID: "m" },
      })
      const user = (id: string) => ({ info: { id, role: "user" }, parts: [{}] })
      conversation = [user("msg_1"), user("msg_2")]
      const kept: string[] = []
      const unread = () => ({
        keep: async (drafts: { prompt: Prompt }[]) => {
          const words = drafts.flatMap((item) => item.prompt.map((part) => ("content" in part ? part.content : "")))
          kept.push(...words)
          return words
        },
        drop: async () => undefined,
      })
      const gate = Promise.withResolvers<void>()
      noteSent(draft("the turn itself"), "msg_0", false)
      noteSent(draft("before"), "msg_1", true)

      // A Stop that did not get through leaves the turn as it is, to be stopped again.
      abortError = new Error("Failed to fetch")
      await stopper({ scope, unread, sessionStop: false }).abort()
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(kept).toEqual([])
      abortError = undefined

      abortGate = gate.promise
      const stopping = stopper({ scope, unread, sessionStop: false }).abort()
      noteSent(draft("after"), "msg_2", true)
      gate.resolve()
      await stopping
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(kept).toEqual(["before"])
    })

  test("a Stop that the engine did not hear is not called stopped where helpers work", async () => {
    params = { id: "session-1" }
    abortError = new Error("Failed to fetch")
    await stopper({ scope: "turn", helpers }).abort()
    expect(toasts.map((toast) => toast.title)).toEqual(["prompt.toast.stopFailed.title"])
  })

  test("Stop on a waiting research plan holds the queue, closes the plan and aborts nothing", async () => {
    params = { id: "session-1" }
    const aborted: string[] = []
    await stopper({ scope: "turn", aborted, plan: { waiting: () => true, close: async () => true } }).abort()
    expect([aborted, stops]).toEqual([["paused"], []])
  })

  test("a plan that does not close is aborted, and the queue is held once, before anything is awaited", async () => {
    params = { id: "session-1" }
    const aborted: string[] = []
    await stopper({ scope: "turn", aborted, plan: { waiting: () => true, close: async () => false } }).abort()
    expect(aborted).toEqual(["paused"])
    expect(stops).toEqual([{ route: "session.abort", input: { sessionID: "session-1" } }])
  })

  test("a second Stop does not wait for a plan that is slow to close, and the first adds no abort of its own", async () => {
    params = { id: "session-1" }
    const closing = Promise.withResolvers<boolean>()
    const submit = stopper({ scope: "turn", plan: { waiting: () => true, close: () => closing.promise } })
    const first = submit.abort()
    expect(stops).toEqual([])
    await submit.abort()
    expect(stops.map((stop) => stop.route)).toEqual(["session.abort"])
    closing.resolve(false)
    await first
    expect(stops.map((stop) => stop.route)).toEqual(["session.abort"])
  })

  test("Stop with the default setting stops only the main turn, then says how many helpers still work", async () => {
    params = { id: "session-1" }
    const aborted: string[] = []
    await stopper({ scope: "turn", helpers, aborted }).abort()
    expect(stops).toEqual([{ route: "session.abort", input: { sessionID: "session-1" } }])
    expect(aborted).toEqual(["paused"])
    const toast = toasts.at(-1)
    expect(toast?.title).toBe("prompt.toast.helpersLeft.title.other")
    expect(toast?.actions?.map((action) => action.label)).toEqual([
      "prompt.toast.helpersLeft.stopAll",
      "prompt.toast.helpersLeft.showTasks",
    ])
  })

  test("the toast's Stop them too stops the main turn and every helper through route 1", async () => {
    params = { id: "session-1" }
    await stopper({ scope: "turn", helpers }).abort()
    const stopAll = toasts.at(-1)?.actions?.[0]?.onClick as () => void
    stops.length = 0
    stopAll()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(stops).toEqual([
      {
        route: "experimental.session.stop",
        input: { sessionID: "session-1", helpers: true, reason: "Stopped with the main agent; partial work was kept." },
      },
    ])
  })

  test("Stop them too stops the conversation that was stopped, even after the user opened another one", async () => {
    params = { id: "session-1" }
    const aborted: string[] = []
    await stopper({ scope: "turn", helpers, aborted }).abort()
    const stopAll = toasts.at(-1)?.actions?.[0]?.onClick as () => void
    stops.length = 0
    params = { id: "session-2" }
    // A message sent since that Stop, and one in the conversation now open, may still wait to go out.
    const { stopSignal } = await import("@/utils/stop-signal")
    const waits = [stopSignal("session-1"), stopSignal("session-2")]
    stopAll()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(waits.map((wait) => wait.aborted)).toEqual([true, false])
    expect(stops).toEqual([
      {
        route: "experimental.session.stop",
        input: { sessionID: "session-1", helpers: true, reason: "Stopped with the main agent; partial work was kept." },
      },
    ])
    // The open conversation's queue is not paused: only the Stop itself paused the stopped one's.
    expect(aborted).toEqual(["paused"])

    // An engine without route 1 stops the stopped conversation's helpers, not the ones of the conversation now open.
    const other = { count: 1, taskIDs: ["ses_other"], sessionIDs: ["ses_other"], untracked: [] }
    stops.length = 0
    params = { id: "session-1" }
    await stopper({
      scope: "turn",
      helpers: () => (params.id === "session-1" ? helpers : other),
      sessionStop: false,
    }).abort()
    const older = toasts.at(-1)?.actions?.[0]?.onClick as () => void
    stops.length = 0
    params = { id: "session-2" }
    older()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(stops.map((stop) => [stop.route, stop.input.sessionID])).toEqual([
      ["session.abort", "session-1"],
      ["experimental.task.stop", "session-1"],
    ])
    expect(stops[1]!.input.taskIDs).toEqual(["ses_a", "ses_b"])
  })

  test("with Stop set to include helpers, the default stop (Esc, Ctrl+G, Stop) never uses the plain abort", async () => {
    params = { id: "session-1" }
    await stopper({ scope: "all", helpers }).abort()
    expect(stops.map((stop) => stop.route)).toEqual(["experimental.session.stop"])
    expect(stops[0]!.input.helpers).toBe(true)
    expect(toasts).toEqual([])

    // An engine without route 1 gets the abort and task.stop for the helpers.
    stops.length = 0
    await stopper({ scope: "all", helpers, sessionStop: false }).abort()
    expect(stops.map((stop) => stop.route)).toEqual(["session.abort", "experimental.task.stop"])
    expect(stops[1]!.input.taskIDs).toEqual(["ses_a", "ses_b"])
  })

  test("a scope named by the Stop menu wins over the setting, and no toast appears without helpers", async () => {
    params = { id: "session-1" }
    await stopper({ scope: "all", helpers }).abort("turn")
    expect(stops.map((stop) => stop.route)).toEqual(["session.abort"])
    expect(toasts.at(-1)?.title).toBe("prompt.toast.helpersLeft.title.other")

    stops.length = 0
    toasts.length = 0
    await stopper({ scope: "turn" }).abort("all")
    expect(stops.map((stop) => stop.route)).toEqual(["experimental.session.stop"])

    stops.length = 0
    await stopper({ scope: "turn" }).abort()
    expect(stops.map((stop) => stop.route)).toEqual(["session.abort"])
    expect(toasts).toEqual([])
  })

  test("an empty submit while working stops with the setting's scope", async () => {
    params = { id: "session-1" }
    promptValue = typed("   ")
    await stopper({ scope: "all", helpers }).handleSubmit({ preventDefault: () => undefined } as unknown as Event)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(stops.map((stop) => stop.route)).toEqual(["experimental.session.stop"])
  })
})

describe("the plan", () => {
  const KEY = "vector.plan"
  const cleared: string[] = []
  const composer = (input: { signature: boolean; onQueue?: (draft: unknown) => void; enter?: () => Promise<void> }) =>
    createPromptSubmit({
      enter: input.enter,
      prompt,
      info: () => ({ id: "session-1" }),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => "normal",
      working: () => false,
      signature: () => input.signature,
      ...(input.onQueue ? { shouldQueue: () => true, queueWhileBlocked: () => true, onQueue: input.onQueue } : {}),
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => cleared.push("history"),
      resetHistoryNavigation: () => undefined,
      setMode: () => cleared.push("mode"),
      setPopover: () => undefined,
      onSubmit: () => undefined,
    })
  const event = { preventDefault: () => undefined } as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const first = () =>
    (sentPrompts.at(-1)?.input as unknown as { parts: { text: string; metadata?: object }[] }).parts[0]

  test("a message sent in Plan mode asks for a plan, only in the Signature shell", async () => {
    params = { id: "session-1" }
    planEnabled = true
    promptValue = typed("warn when the evidence is missing in findings.ts")
    await composer({ signature: true }).handleSubmit(event)
    await settle()
    expect(first()?.metadata).toEqual({ [KEY]: { op: "request" } })
    await composer({ signature: false }).handleSubmit(event)
    await settle()
    expect(sentPrompts).toHaveLength(2)
    expect(first()?.metadata ?? {}).not.toHaveProperty(KEY)
    planEnabled = false
    await composer({ signature: true }).handleSubmit(event)
    await settle()
    expect(sentPrompts).toHaveLength(3)
    expect(first()?.metadata ?? {}).not.toHaveProperty(KEY)
  })

  test("a custom command sent in Plan mode asks for one too", async () => {
    params = { id: "session-1" }
    commands = [{ name: "review" }]
    promptValue = typed("/review src")
    planEnabled = true
    await composer({ signature: true }).handleSubmit(event)
    planEnabled = false
    await composer({ signature: true }).handleSubmit(event)
    await settle()
    expect(sentCommands.map((input) => input.plan)).toEqual([true, undefined])
  })

  test("the pane's approval is sent as the plan's own message and leaves the draft alone", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    promptValue = typed("a draft I am still writing")
    composer({ signature: true })
    cleared.length = 0
    const op = { op: "approve" as const, version: "part-1", mode: "manual" as const }
    const plan = { step: "s3", number: 3, title: "Show a note" }
    const sent = await planComposer("session-1")?.send({
      sessionID: "session-1",
      text: "Approved the plan. Run it in Manual.",
      op,
      context: [{ key: "k", type: "file", path: "Plan · Step 3", comment: "Say ‘stale’", plan }],
    })
    expect(sent).toBe(true)
    expect(sentPrompts).toHaveLength(1)
    expect(first()).toMatchObject({ text: "Approved the plan. Run it in Manual.", metadata: { [KEY]: op } })
    expect(sentPrompts[0]?.input).toMatchObject({ agent: "agent", executionMode: "normal" })
    expect(JSON.stringify(sentPrompts[0]?.input)).toContain("step 3 of the plan (id s3")
    expect(JSON.stringify(sentPrompts[0]?.input)).not.toContain("a draft I am still writing")
    expect(promptResetCount).toBe(0)
    expect(cleared).toEqual([])
  })

  test("an approval is sent at once where a typed message would wait in the queue", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    promptValue = typed("a typed message")
    const queued: unknown[] = []
    const submit = composer({ signature: true, onQueue: (draft) => queued.push(draft) })
    await submit.handleSubmit(event)
    expect(queued).toHaveLength(1)
    const op = { op: "approve" as const, version: "part-1", mode: "manual" as const }
    const message = { sessionID: "session-1", text: "Approved the plan.", op, context: [] }
    expect(await planComposer("session-1")?.send(message)).toBe(true)
    expect(queued).toHaveLength(1)
    expect(sentPrompts).toHaveLength(1)
    expect(first()?.metadata).toEqual({ [KEY]: op })
  })

  test("Keep planning sends what the box holds as Enter does, so it waits for its files and its chat", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    promptValue = typed("and the tests too")
    const file = Promise.withResolvers<void>()
    const submit = composer({ signature: true, enter: () => file.promise.then(() => submit.handleSubmit(event)) })
    const kept = planComposer("session-1")!.submit()
    await settle()
    expect(sentPrompts).toEqual([])
    file.resolve()
    await kept
    await settle()
    expect(sentPrompts).toHaveLength(1)
  })

  test("a plan message never goes to the session opened before it is sent", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    composer({ signature: true })
    // "Approve and run" sets the mode first, and holds the composer meanwhile.
    const held = planComposer("session-1")
    const op = { op: "approve" as const, version: "part-1", mode: "full" as const }
    const message = { sessionID: "session-1", text: "Approved the plan.", op, context: [] }
    params.id = "session-2"
    expect(await held?.send(message)).toBe(false)
    expect(sentPrompts).toEqual([])
    expect(toasts.map((item) => item.title)).toEqual(["prompt.toast.promptSendFailed.title"])
    params.id = "session-1"
    expect(await held?.send(message)).toBe(true)
    expect(sentPrompts.map((item) => item.input)).toMatchObject([{ sessionID: "session-1" }])
  })

  for (const first of ["a typed message", "a plan's button"])
    test(`a typed message and a plan's button in one moment both go out, ${first} first`, async () => {
      const { planComposer } = await import("./plan-send")
      params = { id: "session-1" }
      const gate = Promise.withResolvers<boolean>()
      modeTaken = gate.promise
      promptValue = typed("a typed message")
      const submit = composer({ signature: true })
      const op = { op: "continue" as const, step: "s3" }
      const sends = {
        "a typed message": () => submit.handleSubmit(event),
        "a plan's button": () =>
          planComposer("session-1")?.send({ sessionID: "session-1", text: "a plan's button", op, context: [] }),
      }
      const order = Object.entries(sends).toSorted(([a], [b]) => Number(b === first) - Number(a === first))
      const under = []
      for (const [, send] of order) {
        under.push(send())
        // Each is as far as the engine's answer about the mode.
        await settle()
      }
      gate.resolve(true)
      await Promise.all(under)
      await settle()
      expect(sentPrompts.map((item) => item.input.parts?.[0]?.text)).toEqual(order.map(([text]) => text))
    })

  test("a plan message that could not be sent says so to its caller", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    composer({ signature: true })
    promptError = new Error("offline")
    expect(
      await planComposer("session-1")?.send({
        sessionID: "session-1",
        text: "Continue the plan from step 3",
        op: { op: "continue", step: "s3" },
        context: [],
      }),
    ).toBe(false)
    expect(sentPrompts).toHaveLength(0)
  })
})

describe("a message sent before the engine has said what zero data retention allows", () => {
  const event = () => ({ preventDefault: () => undefined }) as unknown as Event
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  // Each message that waits for the answer, oldest first, and what ends its wait.
  const waits: { prompt: Prompt | undefined; answer: (known: boolean) => void }[] = []
  // The message the composer says it still waits with.
  let line: Prompt | undefined
  let open = false
  let refusal: string | undefined
  // Each last question before the words leave, with what had happened by then, and what the engine says to it.
  const asked: { modes: number; sent: number }[] = []
  let last: () => boolean = () => open
  let composerMode: "normal" | "shell" = "normal"
  const submit = (options: { conversation?: string; onQueue?: (draft: unknown) => void } = {}) =>
    createPromptSubmit({
      prompt,
      info: () => (options.conversation ? ({ id: options.conversation } as never) : undefined),
      imageAttachments: () => [],
      commentCount: () => 0,
      autoAccept: () => false,
      mode: () => composerMode,
      working: () => false,
      editor: () => undefined,
      queueScroll: () => undefined,
      promptLength: (value) => value.reduce((sum, part) => sum + ("content" in part ? part.content.length : 0), 0),
      addToHistory: () => undefined,
      resetHistoryNavigation: () => undefined,
      setMode: () => undefined,
      setPopover: () => undefined,
      newSessionWorktree: () => selected,
      onNewSessionWorktreeReset: () => undefined,
      onSubmit: () => undefined,
      zdr: () => (open ? { refusal: () => refusal, ready: () => [], use: () => undefined } : undefined),
      zdrGate: {
        open: () => open,
        wait: (message) => {
          line = message
          return new Promise((resolve) => waits.push({ prompt: message, answer: resolve }))
        },
        done: () => {
          line = undefined
        },
        now: async () => {
          asked.push({ modes: settled.length, sent: sentPrompts.length + sentCommands.length })
          return last()
        },
      },
      ...(options.onQueue ? { shouldQueue: () => true, working: () => true, onQueue: options.onQueue } : {}),
    })
  const answer = async (known: boolean) => {
    open = known
    for (const item of waits.splice(0)) item.answer(known)
    await settle()
  }
  /** What tells the user that a message that waited stays where it was written. */
  const dropped = {
    title: "prompt.zdr.unknown.title",
    description: "prompt.zdr.dropped.description",
    variant: "error",
  }
  const elsewhere = {
    title: "prompt.toast.promptSendFailed.title",
    description: "You went to another page before it was sent. It is still in its message box.",
    actions: [{ label: "followup.toast.openSession", onClick: expect.any(Function) }],
  }
  const nothingLeft = () => {
    expect(createdSessions).toHaveLength(0)
    expect(sentPrompts).toHaveLength(0)
    expect(sentCommands).toHaveLength(0)
    expect(promptResetCount).toBe(0)
  }

  beforeEach(() => {
    waits.length = 0
    asked.length = 0
    last = () => open
    line = undefined
    open = false
    refusal = undefined
    composerMode = "normal"
    promptValue = typed("Summarize the report")
  })

  test("waits in the composer, then goes once, to the model chosen by then", async () => {
    const composer = submit()
    void composer.handleSubmit(event())
    await settle()
    // Another Enter on the same draft is the same send.
    void composer.handleSubmit(event())
    await settle()
    expect(waits.map((item) => item.prompt)).toEqual([typed("Summarize the report")])
    nothingLeft()
    expect(toasts).toEqual([])

    currentModel = { id: "ready", provider: { id: "local" } }
    availableModels = [currentModel]
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
    expect(optimistic.map((item) => item.message.model)).toEqual([
      expect.objectContaining({ providerID: "local", modelID: "ready" }),
    ])
  })

  test("is refused when the answer refuses its model", async () => {
    void submit().handleSubmit(event())
    await settle()
    refusal = "Not sent: zero data retention is on."
    await answer(true)
    nothingLeft()
    expect(toasts.map((toast) => toast.description)).toEqual([refusal])
  })

  test("is not sent when the answer fails, and says why; sending it again asks again", async () => {
    const composer = submit()
    void composer.handleSubmit(event())
    await settle()
    await answer(false)
    nothingLeft()
    expect(toasts).toEqual([
      { title: "prompt.zdr.unknown.title", description: "prompt.zdr.unknown.description", variant: "error" },
    ])

    void composer.handleSubmit(event())
    await settle()
    expect(waits).toHaveLength(1)
    nothingLeft()
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
  })

  test("stays when it was changed meanwhile, until it is sent again", async () => {
    const composer = submit()
    void composer.handleSubmit(event())
    await settle()
    promptValue = typed("Summarize the report in one line")
    await answer(true)
    nothingLeft()
    expect(toasts).toEqual([dropped])
  })

  test("only the newest version goes when a changed one was sent too", async () => {
    const composer = submit()
    void composer.handleSubmit(event())
    await settle()
    promptValue = typed("Summarize the report in one line")
    void composer.handleSubmit(event())
    await settle()
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
    expect(JSON.stringify(sentPrompts[0]!.input.parts)).toContain("in one line")
  })

  test("never goes to a conversation opened meanwhile", async () => {
    params = { id: "session-here" }
    void submit({ conversation: "session-here" }).handleSubmit(event())
    await settle()
    // The session route keeps its composer, and the router its params object, when only the session id changes.
    params.id = "session-elsewhere"
    await answer(true)
    nothingLeft()
    expect(toasts).toEqual([elsewhere])
    expect(line).toBeUndefined()
  })

  test("a slash command waits too, and a shell command, which asks no model, does not", async () => {
    commands = [{ name: "review" }]
    promptValue = typed("/review now")
    void submit().handleSubmit(event())
    await settle()
    expect(waits).toHaveLength(1)
    nothingLeft()

    promptValue = defaultPrompt
    composerMode = "shell"
    await submit().handleSubmit(event())
    expect(sentShell).toHaveLength(1)
  })

  test("never runs as a shell command when the composer was switched to one meanwhile", async () => {
    void submit().handleSubmit(event())
    await settle()
    composerMode = "shell"
    await answer(true)
    nothingLeft()
    expect(sentShell).toHaveLength(0)
    expect(toasts).toEqual([dropped])

    // Plan Mode runs no shell command, so there the same draft is still a message.
    planEnabled = true
    open = false
    void submit().handleSubmit(event())
    await settle()
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
    expect(sentShell).toHaveLength(0)
  })

  test("another Enter before the box is cleared is the same send, whether the message waited or not", async () => {
    for (const id of ["session-1", undefined])
      for (const waited of [true, false]) {
        params = { id }
        open = !waited
        sentPrompts.length = 0
        createdSessions.length = 0
        const checks = Promise.withResolvers<void>()
        workspaceGate = checks.promise
        creation = checks.promise
        const composer = submit({ conversation: id })
        void composer.handleSubmit(event())
        await settle()
        await answer(true)
        void composer.handleSubmit(event())
        await settle()
        expect(sentPrompts).toHaveLength(0)
        checks.resolve()
        await settle()
        expect(sentPrompts).toHaveLength(1)
        expect(createdSessions).toHaveLength(id ? 0 : 1)

        // The box was cleared: the same words again are another message.
        await composer.handleSubmit(event())
        await settle()
        expect(sentPrompts).toHaveLength(2)
      }
  })

  test("what changed while the rest was checked decides: it waits again, and is refused", async () => {
    params = { id: "session-1" }
    open = true
    const folder = Promise.withResolvers<void>()
    workspaceGate = folder.promise
    const composer = submit({ conversation: "session-1" })
    void composer.handleSubmit(event())
    await settle()
    // The engine reloaded its settings, so what it said before is being asked again.
    open = false
    folder.resolve()
    await settle()
    nothingLeft()
    expect(waits).toHaveLength(1)
    expect(line).toEqual(typed("Summarize the report"))

    const again = Promise.withResolvers<void>()
    workspaceGate = again.promise
    await answer(true)
    // The answer is in, and it now refuses the model.
    refusal = "Not sent: zero data retention is on."
    again.resolve()
    await settle()
    nothingLeft()
    expect(toasts.map((toast) => toast.description)).toEqual([refusal])
  })

  test("words typed while the rest was checked never go without an Enter of their own", async () => {
    params = { id: "session-1" }
    open = true
    const folder = Promise.withResolvers<void>()
    workspaceGate = folder.promise
    void submit({ conversation: "session-1" }).handleSubmit(event())
    await settle()
    promptValue = typed("Summarize the report, but not the")
    open = false
    folder.resolve()
    await settle()
    await answer(true)
    nothingLeft()
    expect(toasts).toEqual([dropped])
  })

  test("never goes to a conversation opened while the rest was checked", async () => {
    params = { id: "session-here" }
    open = true
    const folder = Promise.withResolvers<void>()
    workspaceGate = folder.promise
    void submit({ conversation: "session-here" }).handleSubmit(event())
    await settle()
    params.id = "session-elsewhere"
    folder.resolve()
    await settle()
    nothingLeft()
    expect(toasts).toEqual([elsewhere])
  })

  test("still goes when Vector itself noted something on it, such as an attached PDF's page count", async () => {
    const pdf = {
      type: "image" as const,
      id: "part-pdf",
      filename: "report.pdf",
      mime: "application/pdf",
      dataUrl: "data:application/pdf;base64,",
    }
    promptValue = [...typed("Summarize the report"), pdf]
    const composer = submit()
    void composer.handleSubmit(event())
    await settle()
    const target = { ...prompt, set: (next: Prompt) => void (promptValue = next) }
    createPromptAttachmentsCore({ capture: () => target as never, editor: () => undefined }).updateAttachment(pdf.id, {
      probe: { pages: 12, tokens: 9_000, suggest: "none" },
    })
    expect(promptValue).not.toEqual([...typed("Summarize the report"), pdf])
    // Enter on it is still the same send.
    void composer.handleSubmit(event())
    await settle()
    expect(waits).toHaveLength(1)
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
    expect(toasts).toEqual([])
  })

  test("Stop gives up the message that waits here, and says so", async () => {
    params = { id: "session-1" }
    const composer = submit({ conversation: "session-1" })
    void composer.handleSubmit(event())
    await settle()
    expect(line).toEqual(typed("Summarize the report"))
    await composer.abort()
    expect(line).toBeUndefined()
    expect(toasts).toEqual([dropped])
    await answer(true)
    nothingLeft()
    expect(toasts).toEqual([dropped])

    // It is still in the box, and Enter sends it.
    void composer.handleSubmit(event())
    await settle()
    expect(sentPrompts).toHaveLength(1)
  })

  test("a message box that goes away, for a question or another page, says that what waited in it was not sent", async () => {
    const box = createRoot((close) => ({ composer: submit(), close }))
    void box.composer.handleSubmit(event())
    await settle()
    box.close()
    expect(toasts).toEqual([dropped])
    await answer(true)
    nothingLeft()
    expect(toasts).toEqual([dropped])
  })

  test("a message sent in another conversation meanwhile goes, and the one that waited says it did not", async () => {
    params = { id: "session-here" }
    const composer = submit({ conversation: "session-here" })
    void composer.handleSubmit(event())
    await settle()
    params.id = "session-elsewhere"
    promptValue = typed("Write the release notes")
    void composer.handleSubmit(event())
    await settle()
    expect(toasts).toEqual([dropped])
    expect(line).toEqual(typed("Write the release notes"))
    await answer(true)
    expect(sentPrompts).toHaveLength(1)
    expect(JSON.stringify(sentPrompts[0]!.input.parts)).toContain("Write the release notes")
    expect(toasts).toEqual([dropped])
  })

  test("the engine is asked once more after it was told the mode, right before the words leave", async () => {
    params = { id: "session-1" }
    open = true
    settled.length = 0
    await submit({ conversation: "session-1" }).handleSubmit(event())
    await settle()
    expect(asked).toEqual([{ modes: 1, sent: 0 }])
    expect(sentPrompts).toHaveLength(1)

    commands = [{ name: "review" }]
    promptValue = typed("/review now")
    await submit({ conversation: "session-1" }).handleSubmit(event())
    expect(asked).toHaveLength(2)
    expect(sentCommands).toHaveLength(1)

    // A shell command asks no model.
    composerMode = "shell"
    promptValue = typed("ls")
    await submit({ conversation: "session-1" }).handleSubmit(event())
    expect(asked).toHaveLength(2)
    expect(sentShell).toHaveLength(1)
  })

  test("the words stay when that last answer fails or refuses the model, and go with the next Enter, once", async () => {
    params = { id: "session-1" }
    open = true
    for (const text of ["Summarize the report", "/review now"]) {
      commands = [{ name: "review" }]
      promptValue = typed(text)
      last = () => false
      const composer = submit({ conversation: "session-1" })
      await composer.handleSubmit(event())
      await settle()
      nothingLeft()
      expect(promptValue).toEqual(typed(text))
      expect(composer.sending()).toBe(false)
      expect(toasts.map((toast) => toast.description)).toEqual(["prompt.zdr.unknown.description"])

      // Zero data retention was turned on while the message was on its way.
      last = () => {
        refusal = "Not sent: zero data retention is on."
        return true
      }
      await composer.handleSubmit(event())
      await settle()
      nothingLeft()
      expect(promptValue).toEqual(typed(text))
      expect(toasts.at(-1)?.description).toBe(refusal)

      refusal = undefined
      last = () => true
      await composer.handleSubmit(event())
      await settle()
      expect(sentPrompts.length + sentCommands.length).toBe(1)
      sentPrompts.length = 0
      sentCommands.length = 0
      promptResetCount = 0
      toasts.length = 0
    }
  })

  test("a message for the queue is asked about too, and stays when nothing says what is allowed", async () => {
    params = { id: "session-1" }
    open = true
    last = () => false
    const queued: unknown[] = []
    const composer = submit({ conversation: "session-1", onQueue: (draft) => void queued.push(draft) })
    await composer.handleSubmit(event())
    expect(queued).toEqual([])
    expect(promptResetCount).toBe(0)
    last = () => true
    await composer.handleSubmit(event())
    expect(queued).toHaveLength(1)
    expect(sentPrompts).toHaveLength(0)
  })

  test("a first message goes on to the session made for it when the last answer keeps it here", async () => {
    open = true
    last = () => false
    await submit().handleSubmit(event())
    await settle()
    expect(createdSessions).toHaveLength(1)
    expect(sentPrompts).toHaveLength(0)
    expect(toasts.map((toast) => toast.description)).toEqual(["prompt.zdr.unknown.description"])
    expect(promptValue).toEqual(typed("Summarize the report"))
  })

  test("a new worktree can take minutes, so it is asked again once that is ready", async () => {
    open = true
    const { Worktree } = await import("@/utils/worktree")
    const { ServerScope } = await import("@/utils/server-scope")
    const folder = "/repo/worktree-slow"
    selected = folder
    Worktree.pending(ServerScope.local, folder)
    void submit().handleSubmit(event())
    await settle()
    expect(asked).toHaveLength(1)
    expect(sentPrompts).toHaveLength(0)
    last = () => false
    Worktree.ready(ServerScope.local, folder)
    await settle()
    expect(asked).toHaveLength(2)
    expect(sentPrompts).toHaveLength(0)
    expect(toasts.map((toast) => toast.description)).toEqual(["prompt.zdr.unknown.description"])
    expect(promptValue).toEqual(typed("Summarize the report"))
  })

  test("a mode picked while the new worktree is made is in the engine before the first message goes", async () => {
    open = true
    const { Worktree } = await import("@/utils/worktree")
    const { ServerScope } = await import("@/utils/server-scope")
    const folder = "/repo/worktree-picked"
    selected = folder
    Worktree.pending(ServerScope.local, folder)
    void submit().handleSubmit(event())
    await settle()
    const picked = Promise.withResolvers<boolean>()
    modeChanging = picked.promise
    Worktree.ready(ServerScope.local, folder)
    await settle()
    expect(sentPrompts).toHaveLength(0)
    modeChanging = undefined
    picked.resolve(true)
    await settle()
    expect(sentPrompts).toHaveLength(1)
  })

  test("a plan's own message waits and is asked about like any other", async () => {
    const { planComposer } = await import("./plan-send")
    params = { id: "session-1" }
    submit({ conversation: "session-1" })
    const go = () =>
      planComposer("session-1")!.send({
        sessionID: "session-1",
        text: "Continue the plan from step 3",
        op: { op: "continue", step: "s3" },
        context: [],
      })
    const waiting = go()
    await settle()
    // The composer's own message is not what waits.
    expect(waits).toHaveLength(1)
    expect(waits[0]?.prompt).toBeUndefined()
    nothingLeft()
    await answer(false)
    expect(await waiting).toBe(false)
    expect(toasts.map((toast) => toast.title)).toEqual(["prompt.zdr.unknown.title"])

    open = true
    last = () => false
    expect(await go()).toBe(false)
    nothingLeft()
    last = () => true
    expect(await go()).toBe(true)
    expect(sentPrompts).toHaveLength(1)
  })
})
