import { createMediaQuery } from "@solid-primitives/media"
import type { AssistantMessage, SessionContext } from "@vectordevai/sdk/v2/client"
import { type ComponentProps, createEffect, createMemo, createSignal, on } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useMcpToggle } from "@/context/mcp"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { ownerFromStatus } from "@/components/settings-v2/subagent-limits"
import { useSessionLayout } from "@/pages/session/session-layout"
import { useRing } from "@/signature/composer/ring"
import { useSignature } from "@/signature/flag"
import { AFTER_CLOSE, handFocus } from "@/signature/frame/hand-focus"
import { createObservedQuery } from "@/utils/observed-query"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { SessionContextCard } from "./session-context-card"
import { compactChoices, sharesOnly } from "./session-context-model"
import { contextPopup } from "./session-context-popup-state"
import { ContextPopupSurface } from "./session-context-popup-surface"
import { useSessionContext } from "./use-session-context"

/**
 * The context pop-up. The session page mounts it once; the ring under the typing bar and the /context command open it through
 * contextPopup.
 */
export function SessionContextPopup() {
  const language = useLanguage()
  const { params } = useSessionLayout()
  // Here and not in the card, which goes with the pop-up: a server that takes long to start is still starting when the
  // pop-up is opened again.
  const toggle = useMcpToggle()
  // What it shows belongs to one session.
  createEffect(on(() => params.id, contextPopup.close, { defer: true }))

  return (
    <ContextPopupSurface label={language.t("context.parts.title")}>
      <Body switching={toggle.isPending ? toggle.variables : undefined} onSwitch={(server) => toggle.mutate(server)} />
    </ContextPopupSurface>
  )
}

const EMPTY: SessionContext = {
  state: "empty",
  tokens: 0,
  input: 0,
  compact: { auto: true, reserved: 0 },
  groups: [],
  codium: false,
}

/** The card with the open session's data and the actions that change it. It exists only while the pop-up is open. */
function Body(props: Pick<ComponentProps<typeof SessionContextCard>, "switching" | "onSwitch">) {
  const context = useSessionContext()
  const sync = useSync()
  const layout = useLayout()
  const serverSDK = useServerSDK()
  const serverSync = useServerSync()
  const command = useCommand()
  const language = useLanguage()
  const wide = createMediaQuery("(min-width: 768px)")
  const signature = useSignature()
  const codium = useRing()
  const plan = () => {
    const ring = signature() ? codium() : undefined
    if (!ring) return undefined
    const date = new Date(ring.renewsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    if (ring.left === 0) return language.t("vxs.composer.ring.used.title", { date })
    return language.t("vxs.composer.ring.title", { share: `${ring.left}%`, date })
  }
  const { params, tabs, view } = useSessionLayout()

  const running = () => (params.id ? sync().data.session_working(params.id) : false)
  const latest = createMemo(() =>
    params.id
      ? sync().data.message[params.id]?.findLast((message): message is AssistantMessage => message.role === "assistant")
      : undefined,
  )

  // Only the owner may change the global config, and a guest is refused the owner's saved workflows: the same question
  // Settings asks before it shows what is the owner's.
  const owner = createObservedQuery(() => ({
    queryKey: [serverSDK().scope, "context-owner"] as const,
    enabled: context.supported(),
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
    const info = context.info()
    // A Codium session shows shares only, and this choice is a number of tokens.
    if (!info || sharesOnly(info) || compactChoices(info).length === 0) return undefined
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

  const openDetails = () => {
    contextPopup.close()
    view().reviewPanel.open()
    layout.fileTree.close()
    void tabs().open("context")
    tabs().setActive("context")
  }

  return (
    <SessionContextCard
      info={params.id ? context.info() : EMPTY}
      supported={context.supported()}
      failed={context.failed()}
      unmeasured={context.unmeasured()}
      onRetry={context.retry}
      usage={context.reading()?.usage}
      subagent={params.id !== undefined && sync().session.get(params.id)?.parentID !== undefined}
      running={running()}
      compacting={running() && latest()?.summary === true && latest()?.time.completed === undefined}
      undone={!!(params.id && sync().session.get(params.id)?.revert)}
      onCompact={() => command.trigger("session.compact")}
      mcp={sync().data.mcp ?? {}}
      switching={props.switching}
      onSwitch={props.onSwitch}
      limit={limit()}
      plan={plan()}
      // In today's design the side panel, where the ledger is, has no place in a narrow window. On the chat card of the
      // browser's full view this leaves the full view: were the ring to go with it, the keyboard goes to the pane.
      onDetails={params.id && (wide() || signature()) ? () => handFocus(openDetails, AFTER_CLOSE) : undefined}
    />
  )
}
