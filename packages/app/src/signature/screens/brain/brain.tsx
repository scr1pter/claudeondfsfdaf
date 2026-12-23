// What every tab of the Memory page shares: the engine client of the repository used last, the owner's memory
// settings, one version number that reads everything again after a change, and the line that says what happened.
import type { MemorySettings, VectorClient } from "@vectordevai/sdk/v2/client"
import {
  batch,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  useContext,
  type Accessor,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { errorMessage } from "@/components/settings-v2/memory"
import { useGlobal } from "@/context/global"
import { usePlatform, type Platform, type VaultPlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useFrameContext } from "../../frame/frame-context"
import { useSettingsRepository } from "../../settings/page-data"
import { memoryChanged } from "./count"

export type ReadState = "loading" | "ready" | "refused" | "offline" | "failed"
type Answer<T> = { data?: T; error?: unknown; response?: Response }
export type Act = <T>(
  run: (client: VectorClient) => Promise<{ error?: unknown; data?: T }>,
  done: string | ((data: T | undefined) => string),
) => Promise<boolean>
export type BrainStatus = { tone: "ok" | "error"; text: string }

/**
 * One read from the engine. A second read keeps the first one's rows (matched by id), so a row that did not change
 * keeps its focus and its open editor. A read that fails after one that worked keeps what was shown.
 */
export function createRead<T>(version: Accessor<number>, call: () => Promise<Answer<T>> | undefined) {
  const [state, setState] = createSignal<ReadState>("loading")
  const [store, setStore] = createStore<{ value?: T }>({})
  const [again, setAgain] = createSignal(0)
  const turn = { last: 0 }
  createEffect(() => {
    version()
    again()
    const reading = call()
    const mine = ++turn.last
    if (!reading) return
    void reading
      .catch((error: unknown): Answer<T> => ({ error }))
      .then((result) => {
        if (mine !== turn.last) return
        const data = result.error === undefined ? result.data : undefined
        batch(() => {
          if (data !== undefined) setStore(reconcile({ value: data }, { key: "id" }))
          setState(data !== undefined ? "ready" : failure(result.response))
        })
      })
  })
  onCleanup(() => turn.last++)
  return {
    state,
    get value() {
      return store.value
    },
    retry: () => setAgain((value) => value + 1),
  }
}

function failure(response: Response | undefined): ReadState {
  if (!response) return "offline"
  return response.status === 401 || response.status === 403 ? "refused" : "failed"
}

declare global {
  interface Window {
    /** Development only: the backups bridge a test page brings, since the web app has none. */
    __vectorBrainVault?: VaultPlatform
    /** Development only: the account's plan a test page brings, for the same reason. */
    __vectorBrainPlan?: NonNullable<Platform["vectorAccount"]>["codium"]
  }
}

export function createBrain() {
  const ctx = useFrameContext()
  const global = useGlobal()
  const server = useServer()
  const platform = usePlatform()
  const directory = useSettingsRepository()
  const [version, setVersion] = createSignal(0)
  const [status, setStatus] = createSignal<BrainStatus>()
  const [answered, setAnswered] = createSignal<MemorySettings>()
  const client = createMemo((): VectorClient | undefined => {
    const conn = server.current
    if (!conn) return undefined
    const dir = directory()
    return global.ensureServerCtx(conn).sdk.createClient(dir ? { directory: dir } : {})
  })
  const say = (text: string) => setStatus({ tone: "ok", text })
  const fail = (text: string) => setStatus({ tone: "error", text })
  const refresh = () => {
    setVersion((value) => value + 1)
    memoryChanged()
  }

  const read = createRead(version, () => client()?.memory.settings.get({}, { throwOnError: false }))
  // What the engine answered to the last change, until the settings are read again.
  createEffect(() => {
    if (read.value) setAnswered({ ...read.value })
  })

  // Every change goes through the engine, which checks the user's edits as it checks the agent's.
  const act: Act = async (run, done) => {
    const current = client()
    if (!current) return false
    const result = await run(current).catch((error: unknown) => ({ error, data: undefined }))
    if (result.error) {
      fail(errorMessage(result.error))
      return false
    }
    say(typeof done === "string" ? done : done(result.data))
    refresh()
    return true
  }

  return {
    t: ctx.t,
    ctx,
    server,
    platform,
    directory,
    client,
    version,
    refresh,
    status,
    say,
    fail,
    clear: () => setStatus(undefined),
    act,
    settings: answered,
    settingsState: read.state,
    vault: () => platform.vault ?? (import.meta.env.DEV ? window.__vectorBrainVault : undefined),
    /** The account's plan, when it can be read here. */
    plan: () =>
      (platform.vectorAccount?.codium ?? (import.meta.env.DEV ? window.__vectorBrainPlan : undefined))?.().catch(
        () => undefined,
      ),
    /** Saves the owner's settings: what the engine kept shows at once, or what was there before when it refuses. */
    configure: async (change: Parameters<VectorClient["memory"]["settings"]["update"]>[0], done: string) => {
      const before = answered()
      if (before) setAnswered({ ...before, ...change, facets: { ...before.facets, ...change?.facets } })
      const saved = await act(
        (current) =>
          current.memory.settings.update(change).then((result) => {
            if (result.data) setAnswered(result.data)
            return result
          }),
        done,
      )
      if (!saved && before) setAnswered(before)
      return saved
    },
  }
}

export type Brain = ReturnType<typeof createBrain>
export const BrainContext = createContext<Brain>()

export function useBrain() {
  const brain = useContext(BrainContext)
  if (!brain) throw new Error("The Memory page's parts need its BrainContext")
  return brain
}
