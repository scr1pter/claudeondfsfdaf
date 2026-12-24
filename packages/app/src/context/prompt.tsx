import { createSimpleContext } from "@vectordevai/ui/context"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import { useParams, useSearchParams } from "@solidjs/router"
import { batch, createMemo, createRoot, getOwner, onCleanup, untrack, type Accessor } from "solid-js"
import { createStore, type SetStoreFunction, type StoreSetter } from "solid-js/store"
import type { FileSelection } from "@/context/file"
import { Persist, persisted } from "@/utils/persist"
import { useServerSDK } from "./server-sdk"
import type { ServerScope } from "@/utils/server-scope"
import { useSDK } from "./sdk"
import { useTabs, type DraftTab, type Tab } from "./tabs"
import { ServerConnection } from "./server"
import { requireServerKey } from "@/utils/session-route"
import { useSettings } from "./settings"
import type { FilePartSource } from "@vectordevai/sdk/v2/client"

interface PartBase {
  content: string
  start: number
  end: number
}

export interface TextPart extends PartBase {
  type: "text"
}

export interface FileAttachmentPart extends PartBase {
  type: "file"
  path: string
  selection?: FileSelection
  mime?: string
  filename?: string
  url?: string
  source?: FilePartSource
}

export interface AgentPart extends PartBase {
  type: "agent"
  name: string
}

export interface ComputerPart extends PartBase {
  type: "computer"
  app?: { key: string; name: string }
}

export interface ImageAttachmentPart {
  type: "image"
  id: string
  filename: string
  sourcePath?: string
  mime: string
  dataUrl: string
  /** The file's size, which decides whether the composer suggests remembering it instead of sending it. */
  bytes?: number
  /** The picture of an element picked in Preview: it goes out after the element's text, to a model that reads images. */
  shot?: { mime: string; dataUrl: string }
  /**
   * Whether Vector keeps this document in memory: "keep" also sends it, "instead" sends its outline and cards in its
   * place, "send" is the user's "Send anyway". Unset until the user chooses, except for office files.
   */
  remember?: "keep" | "instead" | "send"
  /** What the engine counted when it could read the file by its path: pages and tokens. */
  probe?: { pages?: number; tokens: number; suggest: "remember-instead" | "none" }
}

export type ContentPart = TextPart | FileAttachmentPart | AgentPart | ComputerPart | ImageAttachmentPart
export type Prompt = ContentPart[]

export type PlanStepRef = { step: string; number: number; title: string }

export type FileContextItem = {
  type: "file"
  path: string
  selection?: FileSelection
  comment?: string
  commentID?: string
  commentOrigin?: "review" | "file"
  preview?: string
  /** The changed lines the user asks to have written again; the comment is then only their label. */
  diff?: string
  /** A comment on a step of the plan, not on a file: `path` is then only its label ("Plan · Step 3"). */
  plan?: PlanStepRef
}

export type ContextItem = FileContextItem

export const DEFAULT_PROMPT: Prompt = [{ type: "text", content: "", start: 0, end: 0 }]

function isSelectionEqual(a?: FileSelection, b?: FileSelection) {
  if (!a && !b) return true
  if (!a || !b) return false
  return (
    a.startLine === b.startLine && a.startChar === b.startChar && a.endLine === b.endLine && a.endChar === b.endChar
  )
}

function isPartEqual(partA: ContentPart, partB: ContentPart) {
  switch (partA.type) {
    case "text":
      return partB.type === "text" && partA.content === partB.content
    case "file":
      return (
        partB.type === "file" &&
        partA.path === partB.path &&
        partA.mime === partB.mime &&
        partA.filename === partB.filename &&
        isSelectionEqual(partA.selection, partB.selection)
      )
    case "agent":
      return partB.type === "agent" && partA.name === partB.name
    case "computer":
      return (
        partB.type === "computer" &&
        partA.content === partB.content &&
        partA.app?.key === partB.app?.key &&
        partA.app?.name === partB.app?.name
      )
    case "image":
      return partB.type === "image" && partA.id === partB.id
  }
}

export function isPromptEqual(promptA: Prompt, promptB: Prompt): boolean {
  if (promptA.length !== promptB.length) return false
  for (let i = 0; i < promptA.length; i++) {
    if (!isPartEqual(promptA[i], promptB[i])) return false
  }
  return true
}

function cloneSelection(selection?: FileSelection) {
  if (!selection) return undefined
  return { ...selection }
}

function clonePart(part: ContentPart): ContentPart {
  if (part.type === "text") return { ...part }
  if (part.type === "image") return { ...part }
  if (part.type === "agent") return { ...part }
  if (part.type === "computer") return { ...part, ...(part.app ? { app: { ...part.app } } : {}) }
  return {
    ...part,
    selection: cloneSelection(part.selection),
  }
}

function clonePrompt(prompt: Prompt): Prompt {
  return prompt.map(clonePart)
}

export function contextItemKey(item: ContextItem) {
  if (item.type !== "file") return item.type
  const start = item.selection?.startLine
  const end = item.selection?.endLine
  const key = `${item.type}:${item.path}:${start}:${end}`

  if (item.commentID) {
    return `${key}:c=${item.commentID}`
  }

  const comment = item.comment?.trim()
  if (!comment) return key
  const digest = checksum(comment + (item.diff ?? "")) ?? comment
  return `${key}:c=${digest.slice(0, 8)}`
}

function isCommentItem(item: ContextItem | (ContextItem & { key: string })) {
  return item.type === "file" && !!item.comment?.trim()
}

function createPromptActions(setStore: SetStoreFunction<PromptStore>) {
  return {
    set(prompt: Prompt, cursorPosition?: number) {
      // Every call saves the whole prompt, its pictures too: one call for both.
      setStore({ prompt: clonePrompt(prompt), ...(cursorPosition === undefined ? {} : { cursor: cursorPosition }) })
    },
    reset() {
      setStore({ prompt: clonePrompt(DEFAULT_PROMPT), cursor: 0, shell: undefined })
    },
  }
}

const WORKSPACE_KEY = "__workspace__"
const MAX_PROMPT_SESSIONS = 20

type PromptSession = ReturnType<typeof createPromptSession>

type PromptStore = {
  prompt: Prompt
  cursor?: number
  /** The words are a command for the terminal: kept with them, so they never come back as a message to a model. */
  shell?: true
  context: {
    items: (ContextItem & { key: string })[]
  }
}

type Scope = { draftID: string } | { dir: string; id?: string }

export function selectPromptTab(tabs: Tab[], scope: Scope, server: ServerConnection.Key) {
  if ("draftID" in scope) return tabs.find((tab) => tab.type === "draft" && tab.draftID === scope.draftID)
  if (!scope.id) return
  return (
    tabs.find((tab) => tab.type === "session" && tab.server === server && tab.sessionId === scope.id) ??
    ({ type: "session", server, sessionId: scope.id } satisfies Tab)
  )
}

function scopeKey(scope: Scope) {
  if ("draftID" in scope) return `draft:${scope.draftID}`
  return `${scope.dir}:${scope.id ?? WORKSPACE_KEY}`
}

type PromptCacheEntry = {
  value: PromptSession
  dispose: VoidFunction
}

function promptTarget(serverScope: ServerScope, scope: Scope) {
  if ("draftID" in scope) return Persist.draft(scope.draftID, "prompt")
  const legacy = `${scope.dir}/prompt${scope.id ? "/" + scope.id : ""}.v2`
  return Persist.serverScoped(serverScope, scope.dir, scope.id, "prompt", [legacy])
}

export function createPromptSession(serverScope: ServerScope, scope: Scope) {
  const [saved, setSaved] = createStore<PromptStore>(promptStore())
  // What another copy of the app wrote comes as one function, which changes the parts in place. The editor is drawn
  // when the prompt is a new one, and a message on its way keeps the one it was sent with: so it goes into a new one.
  const write = (...args: [StoreSetter<PromptStore>]) =>
    batch(() => {
      if (typeof args[0] === "function") setSaved("prompt", clonePrompt)
      setSaved(...args)
    })
  const [store, setStore, _, ready] = persisted(promptTarget(serverScope, scope), [
    saved,
    write as SetStoreFunction<PromptStore>,
  ])

  return { ready, ...createPromptStateValue(store, setStore) }
}

export function createPromptReady(session: Accessor<PromptSession>) {
  return Object.defineProperty(() => session().ready(), "promise", {
    get: () => session().ready.promise,
  }) as (() => boolean) & { readonly promise: Promise<unknown> | undefined }
}

function promptStore(): PromptStore {
  return {
    prompt: clonePrompt(DEFAULT_PROMPT),
    cursor: undefined,
    context: {
      items: [],
    },
  }
}

function createPromptStateValue(store: PromptStore, setStore: SetStoreFunction<PromptStore>) {
  const actions = createPromptActions(setStore)

  const value = {
    current: () => store.prompt,
    cursor: createMemo(() => store.cursor),
    dirty: () => !isPromptEqual(store.prompt, DEFAULT_PROMPT),
    context: {
      items: createMemo(() => store.context.items),
      add(item: ContextItem) {
        const key = contextItemKey(item)
        if (store.context.items.find((x) => x.key === key)) return
        setStore("context", "items", (items) => [...items, { key, ...item }])
      },
      remove(key: string) {
        setStore("context", "items", (items) => items.filter((x) => x.key !== key))
      },
      removeComment(path: string, commentID: string) {
        setStore("context", "items", (items) =>
          items.filter((item) => !(item.type === "file" && item.path === path && item.commentID === commentID)),
        )
      },
      updateComment(path: string, commentID: string, next: Partial<FileContextItem> & { comment?: string }) {
        setStore("context", "items", (items) =>
          items.map((item) => {
            if (item.type !== "file" || item.path !== path || item.commentID !== commentID) return item
            const value = { ...item, ...next }
            return { ...value, key: contextItemKey(value) }
          }),
        )
      },
      replaceComments(items: FileContextItem[]) {
        setStore("context", "items", (current) => [
          // The history holds comments on lines. One on a step of the plan waits for the plan's answer.
          ...current.filter((item) => !isCommentItem(item) || item.plan),
          ...items.map((item) => ({ ...item, key: contextItemKey(item) })),
        ])
      },
    },
    /** What is typed here is for the terminal; also while the box is still empty. */
    terminal: () => !!store.shell,
    /** The words it holds are a command for the terminal. */
    shell: () => !!store.shell && value.dirty(),
    /** Every write goes to storage and to the other windows, so one that changes nothing is none. */
    setShell: (shell: boolean) => {
      if (untrack(() => !!store.shell) !== shell) setStore("shell", shell ? true : undefined)
    },
    set: actions.set,
    reset: actions.reset,
    capture: () => value,
  }
  return value
}

export function createPromptState() {
  const [store, setStore] = createStore<PromptStore>(promptStore())
  const ready = Object.assign(() => true, { promise: Promise.resolve(true) })
  return {
    ready,
    ...createPromptStateValue(store, setStore),
  }
}

export const createTabPromptState = (
  tabs: ReturnType<typeof useTabs>,
  tab: Tab,
  ...args: Parameters<typeof createPromptSession>
) => tabs.state(tab, "prompt", () => createPromptSession(...args))

/**
 * A draft becomes a session without being sent: what its box holds goes into the session's box. Before the draft is
 * promoted, which deletes its copy.
 */
export async function carryPrompt(
  tabs: ReturnType<typeof useTabs>,
  draft: DraftTab,
  session: { id: string; directory: string },
  scope: ServerScope,
) {
  const from = createTabPromptState(tabs, draft, scope, { draftID: draft.draftID })
  const to = createTabPromptState(tabs, { type: "session", server: draft.server, sessionId: session.id }, scope, {
    dir: base64Encode(session.directory),
    id: session.id,
  })
  await Promise.all([from.ready.promise, to.ready.promise])
  from.context.items().forEach(to.context.add)
  to.set(from.current(), from.cursor())
  return { from: from.capture(), to: to.capture() }
}

export const { use: usePrompt, provider: PromptProvider } = createSimpleContext({
  name: "Prompt",
  gate: false,
  init: () => {
    const params = useParams<{ serverKey?: string; id?: string }>()
    const sdk = useSDK()
    const [search] = useSearchParams<{ draftId?: string }>()
    const serverSDK = useServerSDK()
    const tabs = useTabs()
    const settings = useSettings()
    const cache = new Map<string, PromptCacheEntry>()

    const disposeAll = () => {
      for (const entry of cache.values()) {
        entry.dispose()
      }
      cache.clear()
    }

    onCleanup(disposeAll)

    const prune = () => {
      while (cache.size > MAX_PROMPT_SESSIONS) {
        const first = cache.keys().next().value
        if (!first) return
        const entry = cache.get(first)
        entry?.dispose()
        cache.delete(first)
      }
    }

    const owner = getOwner()
    // A memo, so a page that was left keeps its own server: a message on its way still asks it for its session's box.
    const serverKey = createMemo(() =>
      params.serverKey ? requireServerKey(params.serverKey) : ServerConnection.key(serverSDK().server),
    )
    const scope = () =>
      search.draftId ? { draftID: search.draftId } : { dir: base64Encode(sdk().directory), id: params.id }
    const load = (scope: Scope) => {
      const current = settings.general.newLayoutDesigns() ? selectPromptTab(tabs.store, scope, serverKey()) : undefined
      if (current) {
        return createTabPromptState(tabs, current, serverSDK().scope, scope)
      }

      const key = scopeKey(scope)
      const existing = cache.get(key)
      if (existing) {
        cache.delete(key)
        cache.set(key, existing)
        return existing.value
      }

      const entry = createRoot(
        (dispose) => ({
          value: createPromptSession(serverSDK().scope, scope),
          dispose,
        }),
        owner,
      )

      cache.set(key, entry)
      prune()
      return entry.value
    }

    const session = createMemo(() => load(scope()))
    const pick = (scope?: Scope) => (scope ? load(scope) : session())
    const ready = createPromptReady(session)

    return {
      ready,
      capture: (scope?: Scope) => pick(scope).capture(),
      current: () => session().current(),
      cursor: () => session().cursor(),
      dirty: () => session().dirty(),
      context: {
        items: () => session().context.items(),
        add: (item: ContextItem) => session().context.add(item),
        remove: (key: string) => session().context.remove(key),
        removeComment: (path: string, commentID: string) => session().context.removeComment(path, commentID),
        updateComment: (path: string, commentID: string, next: Partial<FileContextItem> & { comment?: string }) =>
          session().context.updateComment(path, commentID, next),
        replaceComments: (items: FileContextItem[]) => session().context.replaceComments(items),
      },
      set: (prompt: Prompt, cursorPosition?: number, scope?: Scope) => pick(scope).set(prompt, cursorPosition),
      reset: (scope?: Scope) => pick(scope).reset(),
    }
  },
})
