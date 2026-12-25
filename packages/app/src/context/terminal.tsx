import { createStore, produce } from "solid-js/store"
import { createSimpleContext } from "@vectordevai/ui/context"
import { batch, createEffect, createMemo, createRoot, createSignal, on, onCleanup } from "solid-js"
import { useParams } from "@solidjs/router"
import type { Pty } from "@vectordevai/schema/pty"
import { useSDK, type DirectorySDK } from "./sdk"
import type { Platform } from "./platform"
import { useServerSDK } from "./server-sdk"
import { base64Encode } from "@vectordevai/core/util/encode"
import { defaultTitle, titleNumber } from "./terminal-title"
import { Persist, persisted, removePersisted } from "@/utils/persist"
import { ScopedKey, ServerScope, type ServerScope as ServerScopeValue } from "@/utils/server-scope"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { useLanguage } from "./language"

export type LocalPTY = {
  id: string
  title: string
  titleNumber: number
  rows?: number
  cols?: number
  buffer?: string
  scrollY?: number
  cursor?: number
  /** Set for a terminal an agent opened: the agent's session. */
  agent?: string
  /** An agent's terminal whose process ended: kept, read-only, until the user closes it. */
  exitCode?: number
  /**
   * An agent's terminal whose PTY went without an exit, which an engine restart or a global reload does: kept,
   * read-only and marked as ended, until the user closes it.
   */
  gone?: true
}

/** An agent's request to bring a tab to the front. `at` tells two reveals of the same tab apart. */
export type TerminalReveal = { id: string; focus: boolean; at: number }

/** A command to run in a new terminal tab, in the shape desktop prepares it (ExternalAgent.TerminalLaunch). */
export type TerminalCommand = {
  title: string
  command: string
  args: readonly string[]
  cwd?: string
  env?: Record<string, string>
}

const WORKSPACE_KEY = "__workspace__"
const MAX_TERMINAL_SESSIONS = 20

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function text(value: unknown) {
  return typeof value === "string" ? value : undefined
}

function num(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function numberFromTitle(title: string) {
  return titleNumber(title, MAX_TERMINAL_SESSIONS)
}

function pty(value: unknown): LocalPTY | undefined {
  if (!record(value)) return

  const id = text(value.id)
  if (!id) return

  const title = text(value.title) ?? ""
  const number = num(value.titleNumber)
  const rows = num(value.rows)
  const cols = num(value.cols)
  const buffer = text(value.buffer)
  const scrollY = num(value.scrollY)
  const cursor = num(value.cursor)
  const agent = text(value.agent)
  const exitCode = num(value.exitCode)
  const gone = value.gone === true

  return {
    id,
    title,
    titleNumber: number && number > 0 ? number : (numberFromTitle(title) ?? 0),
    ...(rows !== undefined ? { rows } : {}),
    ...(cols !== undefined ? { cols } : {}),
    ...(buffer !== undefined ? { buffer } : {}),
    ...(scrollY !== undefined ? { scrollY } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
    ...(agent !== undefined ? { agent } : {}),
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(gone ? { gone: true as const } : {}),
  }
}

export function migrateTerminalState(value: unknown) {
  if (!record(value)) return value

  const seen = new Set<string>()
  const all = (Array.isArray(value.all) ? value.all : []).flatMap((item) => {
    const next = pty(item)
    if (!next || seen.has(next.id)) return []
    seen.add(next.id)
    return [next]
  })

  const active = text(value.active)

  return {
    active: active && seen.has(active) ? active : all[0]?.id,
    all,
  }
}

export function getWorkspaceTerminalCacheKey(dir: string, scope: ServerScopeValue = ServerScope.local) {
  return ScopedKey.from(scope, dir, WORKSPACE_KEY)
}

export function getLegacyTerminalStorageKeys(dir: string, legacySessionID?: string) {
  if (!legacySessionID) return [`${dir}/terminal.v1`]
  return [`${dir}/terminal/${legacySessionID}.v1`, `${dir}/terminal.v1`]
}

type TerminalSession = ReturnType<typeof createWorkspaceTerminalSession>

type TerminalCacheEntry = {
  value: TerminalSession
  dispose: VoidFunction
}

const caches = new Set<Map<string, TerminalCacheEntry>>()
/** Terminals this window started away from their workspace's tabs, such as a dev server in Settings. They join them. */
const joining = new Set<string>()

/** Runs a command away from its workspace's page: its terminal is a tab there once that page is open. */
export async function runAway(client: DirectorySDK["client"], command: TerminalCommand) {
  const created = await client.pty
    .create({ title: command.title, command: command.command, args: [...command.args], cwd: command.cwd })
    .catch((error: unknown) => {
      console.error("Failed to start terminal command", error)
      return undefined
    })
  const id = created?.data?.id
  if (!id) return undefined
  joining.add(id)
  for (const cache of caches) for (const entry of cache.values()) void entry.value.reconcile()
  return id
}

const trimTerminal = (pty: LocalPTY) => {
  if (!pty.buffer && pty.cursor === undefined && pty.scrollY === undefined) return pty
  return {
    ...pty,
    buffer: undefined,
    cursor: undefined,
    scrollY: undefined,
  }
}

function terminalPersistTarget(scope: ServerScopeValue, dir: string, legacy?: string[]) {
  return Persist.serverWorkspace(scope, dir, "terminal", legacy)
}

export function clearWorkspaceTerminals(
  dir: string,
  sessionIDs?: string[],
  platform?: Platform,
  scope: ServerScopeValue = ServerScope.local,
) {
  const key = getWorkspaceTerminalCacheKey(dir, scope)
  for (const cache of caches) {
    const entry = cache.get(key)
    entry?.value.clear()
  }

  void removePersisted(terminalPersistTarget(scope, dir), platform)

  if (scope !== ServerScope.local) return
  const legacy = new Set(getLegacyTerminalStorageKeys(dir))
  for (const id of sessionIDs ?? []) {
    for (const key of getLegacyTerminalStorageKeys(dir, id)) {
      legacy.add(key)
    }
  }
  for (const key of legacy) {
    void removePersisted({ key }, platform)
  }
}

export function createWorkspaceTerminalSession(
  sdk: DirectorySDK,
  dir: string,
  scope: ServerScopeValue,
  legacySessionID?: string,
) {
  const legacy = scope === ServerScope.local ? getLegacyTerminalStorageKeys(dir, legacySessionID) : []
  const language = useLanguage()

  const [store, setStore, _, ready] = persisted(
    {
      ...terminalPersistTarget(scope, dir, legacy),
      migrate: migrateTerminalState,
    },
    createStore<{
      active?: string
      all: LocalPTY[]
    }>({
      all: [],
    }),
  )

  const pickNextTerminalNumber = () => {
    const existingTitleNumbers = new Set(
      store.all.flatMap((pty) => {
        const direct = Number.isFinite(pty.titleNumber) && pty.titleNumber > 0 ? pty.titleNumber : undefined
        if (direct !== undefined) return [direct]
        const parsed = numberFromTitle(pty.title)
        if (parsed === undefined) return []
        return [parsed]
      }),
    )

    return (
      Array.from({ length: existingTitleNumbers.size + 1 }, (_, index) => index + 1).find(
        (number) => !existingTitleNumbers.has(number),
      ) ?? 1
    )
  }

  const [revealed, setRevealed] = createSignal<TerminalReveal>()

  const removeTab = (id: string) => {
    const all = store.all
    const index = all.findIndex((x) => x.id === id)
    if (index === -1) return
    const active = store.active === id ? (index === 0 ? all[1]?.id : all[0]?.id) : store.active
    batch(() => {
      setStore("active", active)
      setStore(
        "all",
        produce((draft) => {
          draft.splice(index, 1)
        }),
      )
    })
  }

  // An agent's terminal joins the tabs without taking the active one from the user. A tab already shown only learns
  // that its process ended, which happens when it ended while the app was closed.
  const adopt = (info: typeof Pty.Info.Encoded) => {
    const agent = info.owner?.kind === "agent" ? info.owner.sessionID : undefined
    if (agent === undefined && !joining.has(info.id)) return
    const exitCode = info.status === "exited" ? (info.exitCode ?? 0) : undefined
    const index = store.all.findIndex((pty) => pty.id === info.id)
    if (index !== -1) {
      if (exitCode !== undefined && store.all[index]?.agent !== undefined) setStore("all", index, "exitCode", exitCode)
      return
    }
    setStore("all", store.all.length, {
      id: info.id,
      title: info.title,
      titleNumber: pickNextTerminalNumber(),
      ...(agent === undefined ? {} : { agent }),
      ...(exitCode !== undefined ? { exitCode } : {}),
    })
    if (!store.active) setStore("active", info.id)
  }

  const unsubs = [
    sdk.event.on("pty.created", (event: { properties: { info: typeof Pty.Info.Encoded } }) => {
      // A write before the stored tabs load would keep them from loading. The list below picks this one up instead.
      if (!ready()) return
      adopt(event.properties.info)
    }),
    sdk.event.on("pty.updated", (event: { properties: { info: typeof Pty.Info.Encoded } }) => {
      const index = store.all.findIndex((pty) => pty.id === event.properties.info.id)
      if (index === -1 || store.all[index]?.title === event.properties.info.title) return
      setStore("all", index, "title", event.properties.info.title)
    }),
    sdk.event.on("pty.exited", (event: { properties: typeof Pty.Event.Exited.data.Encoded }) => {
      const index = store.all.findIndex((pty) => pty.id === event.properties.id)
      if (index === -1) return
      if (store.all[index]?.agent === undefined) {
        removeTab(event.properties.id)
        return
      }
      setStore("all", index, "exitCode", event.properties.exitCode)
    }),
    sdk.event.on("pty.deleted", (event: { properties: typeof Pty.Event.Deleted.data.Encoded }) => {
      removeTab(event.properties.id)
    }),
    sdk.event.on("pty.revealed", (event: { properties: typeof Pty.Event.Revealed.data.Encoded }) => {
      if (!store.all.some((pty) => pty.id === event.properties.id)) return
      batch(() => {
        setStore("active", event.properties.id)
        setRevealed({ id: event.properties.id, focus: event.properties.focus, at: Date.now() })
      })
    }),
  ]
  onCleanup(() => unsubs.forEach((unsub) => unsub()))

  // The server's terminals against the stored tabs: agent terminals opened while the app was closed join, and a stored
  // agent tab whose PTY the server no longer has is marked gone. Core ends PTYs without an exit or a deletion when the
  // engine restarts or a global reload disposes their location. Only tabs stored before the list was asked for are
  // judged by it: one an event adds meanwhile is newer than the list.
  const reconcile = () => {
    // A write before the stored tabs load would keep them from loading; the list after they load covers this one.
    if (!ready()) return Promise.resolve()
    const before = new Set(store.all.map((pty) => pty.id))
    return sdk.client.pty
      .list()
      .then((result) => {
        // Only a list says which terminals the server has. Any other answer says nothing, so no tab is judged by it.
        const list = Array.isArray(result.data) ? result.data : undefined
        if (!list) return
        list.forEach(adopt)
        const live = new Set(list.map((info) => info.id))
        store.all.forEach((pty, index) => {
          if (pty.agent === undefined || pty.exitCode !== undefined || pty.gone) return
          if (live.has(pty.id) || !before.has(pty.id)) return
          setStore("all", index, "gone", true)
        })
      })
      .catch((error: unknown) => {
        console.error("Failed to list terminals", error)
      })
  }

  void Promise.resolve(ready.promise).then(reconcile)

  const update = (client: DirectorySDK["client"], pty: Partial<LocalPTY> & { id: string }) => {
    const index = store.all.findIndex((x) => x.id === pty.id)
    // A terminal saves its screen when the panel lets go of it. After its tab closed or its process ended, the tab has
    // left the list and the server has dropped the PTY: there is nothing to keep, and the server would answer 404.
    if (index === -1) return
    const previous = store.all[index]
    setStore("all", index, (item) => ({ ...item, ...pty }))
    client.pty
      .update({
        ptyID: pty.id,
        title: pty.title,
        size: pty.cols && pty.rows ? { rows: pty.rows, cols: pty.cols } : undefined,
      })
      .catch((error: unknown) => {
        const currentIndex = store.all.findIndex((item) => item.id === pty.id)
        if (currentIndex >= 0) setStore("all", currentIndex, previous)
        console.error("Failed to update terminal", error)
      })
  }

  const clone = async (client: DirectorySDK["client"], id: string) => {
    const pty = store.all.find((x) => x.id === id)
    if (!pty) return
    const next = await client.pty
      .create({
        title: pty.title,
      })
      .catch((error: unknown) => {
        console.error("Failed to clone terminal", error)
        return undefined
      })
    if (!next?.data) return

    // Tabs close and move while the server starts the new terminal. Without its tab nobody could see or stop it.
    const index = store.all.findIndex((x) => x.id === id)
    if (index === -1) {
      await client.pty.remove({ ptyID: next.data.id }).catch((error: unknown) => {
        console.error("Failed to close terminal", error)
      })
      return
    }

    const active = store.active === pty.id

    batch(() => {
      setStore("all", index, {
        id: next.data.id,
        title: next.data.title ?? pty.title,
        titleNumber: pty.titleNumber,
        buffer: undefined,
        cursor: undefined,
        scrollY: undefined,
        rows: undefined,
        cols: undefined,
      })
      if (active) {
        setStore("active", next.data.id)
      }
    })
  }

  return {
    ready,
    all: createMemo(() => store.all),
    active: createMemo(() => store.active),
    /** The tab an agent last asked to bring to the front. Not persisted: a reveal matters only while it is new. */
    revealed,
    /** Checks the stored agent tabs against the server's terminals again: after a reload, a reconnect, a failed connect. */
    reconcile,
    clear() {
      batch(() => {
        setStore("active", undefined)
        setStore("all", [])
      })
    },
    /** Opens a new tab and makes it the active one. A terminal the server cannot start is reported, not only logged:
        the panel would otherwise stay empty with no word of why. Resolves to the new tab's id. */
    new() {
      const nextNumber = pickNextTerminalNumber()

      return sdk.client.pty
        .create({ title: defaultTitle(nextNumber) })
        .then((pty: { data?: { id?: string; title?: string } }) => {
          const id = pty.data?.id
          if (!id) throw new Error("The server did not return the new terminal.")
          const newTerminal = {
            id,
            title: pty.data?.title ?? defaultTitle(nextNumber),
            titleNumber: nextNumber,
          }
          setStore("all", store.all.length, newTerminal)
          setStore("active", id)
          return id
        })
        .catch((error: unknown) => {
          console.error("Failed to create terminal", error)
          showToast({
            variant: "error",
            title: language.t("terminal.createFailed.title"),
            description: formatServerError(error, language.t),
          })
          return undefined
        })
    },
    /** Opens a prepared command (an install, a sign-in or an agent's own screen, from desktop) as a new tab and makes
        it the active one, so whatever it asks for is visible. `onExit` fires once, when that process ends or its tab
        is closed. */
    async run(command: TerminalCommand, onExit?: (exitCode: number) => void) {
      const titleNumber = pickNextTerminalNumber()
      const created = await sdk.client.pty
        .create({
          title: command.title,
          command: command.command,
          args: [...command.args],
          cwd: command.cwd,
          env: command.env,
        })
        .catch((error: unknown) => {
          console.error("Failed to start terminal command", error)
          return undefined
        })
      const info = created?.data
      if (!info?.id) return undefined
      const id = info.id
      if (onExit) {
        const end = (exitCode: number) => {
          stops.forEach((stop) => stop())
          onExit(exitCode)
        }
        const stops = [
          sdk.event.on("pty.exited", (event: { properties: typeof Pty.Event.Exited.data.Encoded }) => {
            if (event.properties.id === id) end(event.properties.exitCode)
          }),
          // Closing the tab deletes the PTY and publishes no exit, so the deletion ends the command: as a failure,
          // since it never finished.
          sdk.event.on("pty.deleted", (event: { properties: typeof Pty.Event.Deleted.data.Encoded }) => {
            if (event.properties.id === id) end(1)
          }),
        ]
      }
      setStore("all", store.all.length, { id, title: info.title ?? command.title, titleNumber })
      setStore("active", id)
      return id
    },
    update(pty: Partial<LocalPTY> & { id: string }) {
      update(sdk.client, pty)
    },
    trim(id: string) {
      const index = store.all.findIndex((x) => x.id === id)
      if (index === -1) return
      setStore("all", index, (pty) => trimTerminal(pty))
    },
    trimAll() {
      setStore("all", (all) => {
        const next = all.map(trimTerminal)
        if (next.every((pty, index) => pty === all[index])) return all
        return next
      })
    },
    async clone(id: string) {
      await clone(sdk.client, id)
    },
    bind() {
      const client = sdk.client
      return {
        trim(id: string) {
          const index = store.all.findIndex((x) => x.id === id)
          if (index === -1) return
          setStore("all", index, (pty) => trimTerminal(pty))
        },
        update(pty: Partial<LocalPTY> & { id: string }) {
          update(client, pty)
        },
        async clone(id: string) {
          await clone(client, id)
        },
      }
    },
    open(id: string) {
      setStore("active", id)
    },
    next() {
      const index = store.all.findIndex((x) => x.id === store.active)
      if (index === -1) return
      const nextIndex = (index + 1) % store.all.length
      setStore("active", store.all[nextIndex]?.id)
    },
    previous() {
      const index = store.all.findIndex((x) => x.id === store.active)
      if (index === -1) return
      const prevIndex = index === 0 ? store.all.length - 1 : index - 1
      setStore("active", store.all[prevIndex]?.id)
    },
    async close(id: string) {
      const index = store.all.findIndex((f) => f.id === id)
      if (index !== -1) {
        batch(() => {
          if (store.active === id) {
            const next = index > 0 ? store.all[index - 1]?.id : store.all[1]?.id
            setStore("active", next)
          }
          setStore(
            "all",
            produce((all) => {
              all.splice(index, 1)
            }),
          )
        })
      }

      await sdk.client.pty.remove({ ptyID: id }).catch((error: unknown) => {
        console.error("Failed to close terminal", error)
      })
    },
    move(id: string, to: number) {
      const index = store.all.findIndex((f) => f.id === id)
      if (index === -1) return
      setStore(
        "all",
        produce((all) => {
          all.splice(to, 0, all.splice(index, 1)[0])
        }),
      )
    },
  }
}

export const { use: useTerminal, provider: TerminalProvider } = createSimpleContext({
  name: "Terminal",
  gate: false,
  init: () => {
    const sdk = useSDK()
    const serverSDK = useServerSDK()
    const params = useParams()
    const cache = new Map<string, TerminalCacheEntry>()
    const scope = () => serverSDK().scope
    const directory = createMemo(() => base64Encode(sdk().directory))

    caches.add(cache)
    onCleanup(() => caches.delete(cache))

    const disposeAll = () => {
      for (const entry of cache.values()) {
        entry.dispose()
      }
      cache.clear()
    }

    onCleanup(disposeAll)

    const prune = () => {
      while (cache.size > MAX_TERMINAL_SESSIONS) {
        const first = cache.keys().next().value
        if (!first) return
        const entry = cache.get(first)
        entry?.dispose()
        cache.delete(first)
      }
    }

    const loadWorkspace = (dir: string, legacySessionID: string | undefined, serverScope: ServerScopeValue) => {
      // Terminals are workspace-scoped so tabs persist while switching sessions in the same directory.
      const key = getWorkspaceTerminalCacheKey(dir, serverScope)
      const existing = cache.get(key)
      if (existing) {
        cache.delete(key)
        cache.set(key, existing)
        return existing.value
      }

      const entry = createRoot((dispose) => ({
        value: createWorkspaceTerminalSession(sdk(), dir, serverScope, legacySessionID),
        dispose,
      }))

      cache.set(key, entry)
      prune()
      return entry.value
    }

    const workspace = createMemo(() => loadWorkspace(directory(), params.id, scope()))

    // A global reload (a provider key changed) or a reconnect after the engine restarted can end agent terminals with
    // no event for them: each workspace's agent tabs are checked against the server's terminals again.
    createEffect(() => {
      const unsub = serverSDK().event.on("global", (event) => {
        if (event.type !== "global.disposed" && event.type !== "server.connected") return
        for (const entry of cache.values()) void entry.value.reconcile()
      })
      onCleanup(unsub)
    })

    createEffect(
      on(
        () => ({ dir: directory(), id: params.id, scope: scope() }),
        (next, prev) => {
          if (!prev?.dir) return
          if (next.dir === prev.dir && next.id === prev.id && next.scope === prev.scope) return
          if (next.dir === prev.dir && next.id && next.scope === prev.scope) return
          loadWorkspace(prev.dir, prev.id, prev.scope).trimAll()
        },
        { defer: true },
      ),
    )

    return {
      ready: () => workspace().ready(),
      all: () => workspace().all(),
      active: () => workspace().active(),
      revealed: () => workspace().revealed(),
      new: () => workspace().new(),
      run: (command: TerminalCommand, onExit?: (exitCode: number) => void) => workspace().run(command, onExit),
      update: (pty: Partial<LocalPTY> & { id: string }) => workspace().update(pty),
      trim: (id: string) => workspace().trim(id),
      trimAll: () => workspace().trimAll(),
      clone: (id: string) => workspace().clone(id),
      bind: () => workspace(),
      open: (id: string) => workspace().open(id),
      close: (id: string) => workspace().close(id),
      move: (id: string, to: number) => workspace().move(id, to),
      next: () => workspace().next(),
      previous: () => workspace().previous(),
    }
  },
})
