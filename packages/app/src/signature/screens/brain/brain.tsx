// What every tab of the Memory page shares: the engine client of the folder the page is about, the owner's memory
// settings, one version number that reads everything again after a change, and the line that says what happened.
import type { MemorySettings, VectorClient } from "@vectordevai/sdk/v2/client"
import { createContext, createEffect, createMemo, createRoot, createSignal, onCleanup, useContext } from "solid-js"
import { errorMessage } from "@/components/settings-v2/memory"
import type { MemoryFilter } from "@/components/settings-v2/memory-model"
import { onReturn } from "@/components/settings-v2/memory-rows"
import { useGlobal } from "@/context/global"
import { usePlatform, type Platform, type VaultPlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useFrameContext } from "../../frame/frame-context"
import { useSettingsFolder } from "../../settings/page-data"
import { memoryChanged } from "./count"
import { createRead, type Answer } from "./read"

export type { ReadState } from "./read"
export type Act = <T>(
  run: (client: VectorClient) => Promise<{ error?: unknown; data?: T }>,
  done: string | ((data: T | undefined) => string),
  /** The page does not show what came of it, so the line says it for everyone to see. */
  aloud?: boolean,
) => Promise<boolean>
/** `quiet`: the page shows it already, so only a screen reader is told. */
export type BrainStatus = { tone: "ok" | "error"; text: string; quiet?: boolean }

declare global {
  interface Window {
    /** Development only: the backups bridge a test page brings, since the web app has none. */
    __vectorBrainVault?: VaultPlatform
    /** Development only: the account's plan a test page brings, for the same reason. */
    __vectorBrainPlan?: NonNullable<Platform["vectorAccount"]>["codium"]
  }
}

/** How long a row that was changed waits for the page to be read again before it takes the next press. */
const SETTLE_MS = 3_000

export function createBrain() {
  const ctx = useFrameContext()
  const global = useGlobal()
  const server = useServer()
  const platform = usePlatform()
  // The task's own folder, as in Settings > Permissions: in an agent's workspace, what is read there is that folder's.
  const folder = useSettingsFolder()
  const directory = createMemo(folder.folder)
  const [version, setVersion] = createSignal(0)
  const [returned, setReturned] = createSignal(0)
  const [status, setStatus] = createSignal<BrainStatus>()
  const [answered, setAnswered] = createSignal<MemorySettings>()
  const client = createMemo((): VectorClient | undefined => {
    const conn = server.current
    // Nothing is read, and nothing changed, before it is known which folder that is.
    if (!conn || folder.state() === "loading") return undefined
    const dir = directory()
    return global.ensureServerCtx(conn).sdk.createClient(dir ? { directory: dir } : {})
  })
  // An open document has its own place for what a change did, right above what was changed.
  const [placed, setPlaced] = createSignal(false)
  // What the Memory tab shows. It lasts as long as the page, so another tab and back changes nothing, as today.
  const [whose, setWhose] = createSignal<"repository" | "personal">()
  const [filter, setFilter] = createSignal<MemoryFilter>("active")
  const [query, setQuery] = createSignal("")
  const say = (text: string, quiet = false) => setStatus({ tone: "ok", text, quiet })
  const fail = (text: string) => setStatus({ tone: "error", text })
  const refresh = () => {
    setVersion((value) => value + 1)
    memoryChanged()
  }
  // Another window, a session or the command line may have changed memory: back here, everything is read again. It is
  // no new `version`, since this page changed nothing: what a list paged in and what is being written stay.
  onReturn(() => {
    setReturned((value) => value + 1)
    memoryChanged()
  })

  // What every read is about: another server or repository never shows the last one's answer.
  const place = createMemo(() => JSON.stringify([server.key, directory() ?? ""]))
  const reads = new Set<() => boolean>()
  /** Resolves when no read of this page is on its way, so what is shown is what the engine last said. */
  const arrived = () =>
    new Promise<void>((resolve) =>
      createRoot((dispose) =>
        createEffect(() => {
          if ([...reads].some((pending) => pending())) return
          resolve()
          dispose()
        }),
      ),
    )
  /** The same for the next press on a row that was changed: one slow answer holds nothing up for longer than SETTLE_MS. */
  const settled = () => Promise.race([arrived(), new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS))])
  /** One read of this page. `question` names what else its answer depends on, `tick` asks again without a change. */
  const readFrom = <T,>(
    call: (client: VectorClient) => Promise<Answer<T>> | undefined,
    options?: { question?: () => string; tick?: () => number },
  ) => {
    const read = createRead<T>(
      () => [version(), returned(), options?.tick?.()],
      () => {
        const current = client()
        return current ? call(current) : undefined
      },
      () => place() + (options?.question?.() ?? ""),
    )
    reads.add(read.pending)
    onCleanup(() => reads.delete(read.pending))
    return read
  }

  const settings = readFrom((current) => current.memory.settings.get({}, { throwOnError: false }))
  // What the engine answered to the last change, until the settings are read again.
  createEffect(() => {
    setAnswered(settings.value ? { ...settings.value } : undefined)
  })

  // Every change goes through the engine, which checks the user's edits as it checks the agent's. What it answers after
  // the person moved on to another server or repository is not said there.
  const act: Act = async (run, done, aloud) => {
    const current = client()
    if (!current) return false
    const here = place()
    const result = await run(current).catch((error: unknown) => ({ error, data: undefined }))
    if (place() !== here) return !result.error
    if (result.error) {
      fail(errorMessage(result.error))
      return false
    }
    say(typeof done === "string" ? done : done(result.data), !aloud)
    refresh()
    return true
  }

  return {
    t: ctx.t,
    ctx,
    server,
    platform,
    directory,
    /** Which server and repository the page is about. */
    place,
    client,
    version,
    refresh,
    memory: { whose, setWhose, filter, setFilter, query, setQuery },
    status,
    placed,
    setPlaced,
    say,
    fail,
    clear: () => setStatus(undefined),
    act,
    settings: answered,
    settingsState: settings.state,
    readSettings: settings.retry,
    /** Shows settings the engine just confirmed, until they are read again. */
    settle: (next: MemorySettings) => setAnswered(next),
    read: readFrom,
    arrived,
    settled,
    vault: () => platform.vault ?? (import.meta.env.DEV ? window.__vectorBrainVault : undefined),
    /** The account's plan, when it can be read here. */
    plan: () =>
      (platform.vectorAccount?.codium ?? (import.meta.env.DEV ? window.__vectorBrainPlan : undefined))?.().catch(
        () => undefined,
      ),
    /** Saves the owner's settings: what the engine kept shows at once, or what was there before when it refuses. */
    configure: async (change: Parameters<VectorClient["memory"]["settings"]["update"]>[0], done: string) => {
      const before = answered()
      const here = place()
      if (before) setAnswered({ ...before, ...change, facets: { ...before.facets, ...change?.facets } })
      const saved = await act(
        (current) =>
          current.memory.settings.update(change).then((result) => {
            if (result.data && place() === here) setAnswered(result.data)
            return result
          }),
        done,
      )
      if (!saved && before && place() === here) setAnswered(before)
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
