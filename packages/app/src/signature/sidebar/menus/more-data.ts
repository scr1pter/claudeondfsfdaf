// What the More rows read besides the FrameContext (FRAME 3.3, MAP 1): coordinated runs, whether the connected
// workspace is on, and Getting started's progress. The More menu builds it with useMoreData() and hands the rows a
// context that carries it; a row reads it with moreData(ctx). Pure apart from the hook.
import { createMemo, createSignal, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { useServerSync } from "@/context/server-sync"
import { ONBOARDING_UPDATED_EVENT, readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { useProviders } from "@/hooks/use-providers"
import type { FrameContext } from "../../registry/context"
import { devSample } from "../../data/dev-sample"
import { useShellBridge } from "../../frame/shell-bridge"

export type MoreData = {
  runs: { total: number; running: number }
  /** The connected workspace is on (engine capability `connections`). */
  connections: boolean
  /** Getting started: steps done of three; hidden once all are done or the person hid it. */
  setup: { done: number; total: number; visible: boolean }
  /** At least one repository is open (MCP and Plugins need one). */
  repository: boolean
}

export type MoreContext = FrameContext & { more?: MoreData }

const NONE: MoreData = {
  runs: { total: 0, running: 0 },
  connections: false,
  setup: { done: 0, total: 3, visible: false },
  repository: false,
}

export function moreData(ctx: FrameContext): MoreData {
  return (ctx as MoreContext).more ?? NONE
}

/** Getting started's three steps (today's checklist in NewLayout): connect a model, open a repository, a first task. */
export function setupProgress(input: { provider: boolean; repository: boolean; task: boolean; dismissed: boolean }) {
  const done = [input.provider, input.repository, input.task].filter(Boolean).length
  return { done, total: 3, visible: !input.dismissed && done < 3 }
}

export function useMoreData() {
  const bridge = useShellBridge()
  const serverSync = useServerSync()
  const layout = useLayout()
  const providers = useProviders()
  const [flags, setFlags] = createSignal(readOnboardingFlags())
  const refresh = () => setFlags(readOnboardingFlags())
  globalThis.window?.addEventListener(ONBOARDING_UPDATED_EVENT, refresh)
  onCleanup(() => globalThis.window?.removeEventListener(ONBOARDING_UPDATED_EVENT, refresh))

  return createMemo((): MoreData => {
    const sample = devSample()
    const repository = layout.projects.list().length > 0
    const current = flags()
    return {
      runs: sample?.runs ?? bridge.coordinatedRuns(),
      connections: sample?.connections ?? !!serverSync().capabilities().connections,
      setup: setupProgress({
        provider: !!current.providerVerified || providers.connected().length > 0,
        repository,
        task: !!current.taskCompleted,
        dismissed: !!current.dismissed,
      }),
      repository,
    }
  })
}

/** Optional parts a More row may add to its definition: the meta at the right and a tooltip. */
export type MoreRowExtras = {
  meta?(ctx: FrameContext): string | undefined
  tip?(ctx: FrameContext): string | undefined
}

/** Adds the meta and tooltip to a defineMoreRow() result (the registry's own type has neither). */
export function withExtras<T extends object>(row: T, extras: MoreRowExtras): T & MoreRowExtras {
  return Object.assign(row, extras)
}
