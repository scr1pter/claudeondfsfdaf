// The chat of an agent that Vector ran in a workspace of its own. The engine cannot continue it yet, so in place of the
// message box one line says how the agent stands and offers what the person can do. The box's chips go with it: Manual
// would be untrue of an agent that works without asking.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import type { Session } from "@vectordevai/sdk/v2/client"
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
  record: Pick<ParallelWorkspaceRecord, "status" | "mergeState" | "mergeFailure" | "changedFilesCount" | "cutShort">,
) {
  if (record.mergeState !== "none") return record.mergeState
  if (WORKING.includes(record.status)) return "working"
  if ((record.status === "failed" && !record.mergeFailure) || record.status === "stopped") return record.status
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
  const cutShort = () => {
    const now = state()
    return now === "failed" || now === "stopped" ? now : undefined
  }
  // A task of a coordinated run is tried again by its run. Run by itself, its work would reach nobody.
  const run = () => (props.agent.record.swarmRole === "worker" ? props.agent.record.swarmRunId : undefined)
  // What a refused merge says stands in Review & merge.
  const reason = () => (state() === "failed" && !props.agent.record.mergeFailure ? props.agent.record.error : undefined)
  const words = () => {
    const short = cutShort()
    if (!short)
      return `vxs.composer.agent.${state() as Exclude<ReturnType<typeof state>, "failed" | "stopped">}` as const
    if (run()) return `vxs.composer.agent.${short}.run` as const
    if (props.agent.record.changedFilesCount) return `vxs.composer.agent.${short}.changed` as const
    return `vxs.composer.agent.${short}` as const
  }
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
        {language.t(words())}
        <Show when={reason()}>
          {(reason) => (
            <span data-slot="reason" title={reason()}>
              {reason()}
            </span>
          )}
        </Show>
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
        <Match when={cutShort() && run()}>
          {(run) => (
            <VxsButton kind="secondary" size={24} aria-haspopup="dialog" onClick={() => bridge.open.run(run())}>
              {language.t("vxs.composer.agent.openRun")}
            </VxsButton>
          )}
        </Match>
        <Match when={cutShort()}>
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
          !["merged", "discarded", "review", "working"].includes(state()) &&
          !run() &&
          props.agent.record.changedFilesCount > 0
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

/** Whether an agent in a workspace of its own wrote this chat: the desktop says so in the session itself. */
export function writtenByAgent(session: Pick<Session, "metadata"> | undefined) {
  const scope = session?.metadata?.vector
  return !!scope && typeof scope === "object" && "kind" in scope && scope.kind === "parallel-agent"
}

/** Stands in an agent's chat whose agent is not known here: it has run again since, in a chat of its own. */
export function SignatureAgentClosed(props: { ref: (el: HTMLDivElement) => void }) {
  const language = useLanguage()
  return (
    <div ref={props.ref} role="note" data-vxs-composer="child" data-agent-state="closed">
      <span data-slot="text">{language.t("vxs.composer.agent.closed")}</span>
    </div>
  )
}
