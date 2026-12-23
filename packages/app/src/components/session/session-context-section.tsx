import type { AssistantMessage } from "@vectordevai/sdk/v2/client"
import { createEffect, createMemo, createSignal, on } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useMcpToggle } from "@/context/mcp"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useProviders } from "@/hooks/use-providers"
import { ownerFromStatus } from "@/components/settings-v2/subagent-limits"
import { useSessionLayout } from "@/pages/session/session-layout"
import { createObservedQuery } from "@/utils/observed-query"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { compactChoices } from "./session-context-model"
import { SessionContextPanel } from "./session-context-panel"
import type { useSessionContext } from "./use-session-context"

/** The Context tab's breakdown, with the open session's data and the actions that change it. */
export function SessionContextSection(props: { context: ReturnType<typeof useSessionContext> }) {
  const sync = useSync()
  const sdk = useSDK()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const command = useCommand()
  const language = useLanguage()
  const toggle = useMcpToggle()
  const providers = useProviders(() => sdk().directory)
  const { params } = useSessionLayout()

  const running = () => (params.id ? sync().data.session_working(params.id) : false)
  const latest = createMemo(() =>
    params.id
      ? sync().data.message[params.id]?.findLast((message): message is AssistantMessage => message.role === "assistant")
      : undefined,
  )
  const model = () => {
    const last = props.context.info()?.last
    if (!last) return undefined
    return providers.all().get(last.providerID)?.models[last.modelID]?.name
  }

  // Only the owner may change the global config, and a guest is refused the owner's saved workflows: the same question
  // Settings asks before it shows what is the owner's.
  const owner = createObservedQuery(() => ({
    queryKey: [serverSDK().scope, "context-owner"] as const,
    enabled: props.context.supported(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: async () => {
      const result = await serverSDK().client.experimental.workflow.saved(undefined, { throwOnError: false })
      const known = ownerFromStatus(result.response?.status)
      if (known === undefined) throw new Error("The engine did not answer")
      return known
    },
  }))

  const projectLimit = () => sync().data.config.compaction?.max_context
  const globalLimit = () => serverSync().globalConfig()?.compaction?.max_context
  // Set by a save until the project's settings are read again: they are behind the global ones in between, and the
  // choice would go and come back.
  const [saving, setSaving] = createSignal(false)
  createEffect(
    on(
      [projectLimit, globalLimit],
      () => {
        if (projectLimit() === globalLimit()) setSaving(false)
      },
      { defer: true },
    ),
  )
  const limit = () => {
    const info = props.context.info()
    // A Codium session shows shares only, and this choice is a number of tokens.
    if (!info || info.codium || compactChoices(info).length === 0) return undefined
    if (!owner().data) return undefined
    const config = serverSync().globalConfig()
    if (!config || config.locked?.includes("compaction")) return undefined
    // The project's own setting wins over the one this saves.
    if (projectLimit() !== globalLimit() && !saving()) return undefined
    return {
      // Saving reloads the engine, which would stop them.
      blocked: Object.values(serverSync().session.data.session_status).some(
        (status) => status !== undefined && status.type !== "idle",
      ),
      onChange: (value: number | undefined) => {
        setSaving(true)
        void serverSync()
          .updateConfig(
            value === undefined ? { reset: "compaction.max_context" } : { compaction: { max_context: value } },
          )
          .catch((error: unknown) => {
            setSaving(false)
            showToast({
              variant: "error",
              title: language.t("context.parts.limitFailed"),
              description: formatServerError(error, language.t),
            })
          })
      },
    }
  }

  return (
    <SessionContextPanel
      info={props.context.info()}
      supported={props.context.supported()}
      failed={props.context.failed()}
      unmeasured={props.context.unmeasured()}
      onRetry={props.context.retry}
      model={model()}
      subagent={params.id !== undefined && sync().session.get(params.id)?.parentID !== undefined}
      running={running()}
      compacting={running() && latest()?.summary === true && latest()?.time.completed === undefined}
      onCompact={() => command.trigger("session.compact")}
      mcp={sync().data.mcp ?? {}}
      switching={toggle.isPending ? toggle.variables : undefined}
      onSwitch={(server) => toggle.mutate(server)}
      limit={limit()}
    />
  )
}
