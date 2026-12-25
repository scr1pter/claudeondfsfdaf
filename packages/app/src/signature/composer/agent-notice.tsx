// The chat of an agent that Vector ran in a workspace of its own. The engine cannot continue it yet, so in place of the
// message box one line says how the agent stands and offers what the person can do. The box's chips go with it: Manual
// would be untrue of an agent that works without asking.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createSignal, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import { useShellBridge } from "../frame/shell-bridge"
import { keepKeyboard } from "./keep-keyboard"

const WORKING = ["queued", "planning", "editing", "running commands", "testing"]

/** How the agent of this chat stands; undefined for any other chat. */
export function useChatAgent(sessionID: () => string | undefined) {
  const bridge = useShellBridge()
  return () => {
    const id = sessionID()
    const record =
      id && bridge.parallelRecords().find((item) => item.runtime === "vector" && item.agentSessionId === id)
    return record ? { record, state: agentState(record) } : undefined
  }
}

export function agentState(
  record: Pick<ParallelWorkspaceRecord, "status" | "mergeState" | "changedFilesCount" | "cutShort">,
) {
  if (record.mergeState !== "none") return record.mergeState
  if (WORKING.includes(record.status)) return "working"
  if (record.status === "failed" || record.status === "stopped") return record.status
  if (record.cutShort) return record.cutShort
  return record.changedFilesCount ? "review" : "done"
}

export function SignatureAgentNotice(props: {
  ref: (el: HTMLDivElement) => void
  agent: NonNullable<ReturnType<ReturnType<typeof useChatAgent>>>
}) {
  const language = useLanguage()
  const bridge = useShellBridge()
  const [busy, setBusy] = createSignal(false)
  const id = () => props.agent.record.id
  const state = () => props.agent.state
  // The record counts what the agent had changed only when it is read again.
  const stop = async () => {
    const agent = id()
    await bridge.workspaces.stop(agent)
    if (!bridge.workspaces.error()) await bridge.workspaces.refresh(agent)
  }
  const act = async (work: () => Promise<void>) => {
    if (busy()) return
    setBusy(true)
    bridge.workspaces.clearError()
    await work().finally(() => setBusy(false))
    const error = bridge.workspaces.error()
    bridge.workspaces.clearError()
    if (error) showToast({ variant: "error", title: error })
  }
  return (
    <div
      ref={(el) => {
        keepKeyboard(el)
        props.ref(el)
      }}
      role="note"
      data-vxs-composer="child"
      data-agent-state={state()}
    >
      <span data-slot="text">
        {language.t(
          props.agent.record.changedFilesCount && (state() === "failed" || state() === "stopped")
            ? `vxs.composer.agent.${state() as "failed" | "stopped"}.changed`
            : `vxs.composer.agent.${state()}`,
        )}
      </span>
      <Switch>
        <Match when={state() === "working"}>
          <VxsButton kind="secondary" size={24} disabled={busy()} onClick={() => void act(stop)}>
            {language.t("vxs.composer.agent.stop")}
          </VxsButton>
        </Match>
        <Match when={state() === "review"}>
          <VxsButton kind="secondary" size={24} aria-haspopup="dialog" onClick={() => bridge.open.review(id())}>
            {language.t("vxs.header.menu.review")}
          </VxsButton>
        </Match>
        <Match when={state() === "failed" || state() === "stopped"}>
          <VxsButton
            kind="secondary"
            size={24}
            disabled={busy()}
            onClick={() => void act(() => bridge.workspaces.run(id()))}
          >
            {language.t("vxs.composer.agent.run")}
          </VxsButton>
        </Match>
      </Switch>
      <Show
        when={
          !["merged", "discarded"].includes(state()) &&
          props.agent.record.changedFilesCount > 0 &&
          state() !== "review" &&
          state() !== "working"
        }
      >
        <VxsButton kind="ghost" size={24} aria-haspopup="dialog" onClick={() => bridge.open.review(id())}>
          {language.t("vxs.header.menu.review")}
        </VxsButton>
      </Show>
      <VxsButton kind="ghost" size={24} onClick={() => bridge.open.agentDashboard()}>
        {language.t("vxs.composer.agent.dashboard")}
      </VxsButton>
    </div>
  )
}
