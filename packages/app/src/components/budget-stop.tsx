import { createStore } from "solid-js/store"
import { Show } from "solid-js"
import { Card } from "@vectordevai/ui/card"
import { Button } from "@vectordevai/ui/button"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLocal } from "@/context/local"
import { useSDK } from "@/context/sdk"
import { usePlatform } from "@/context/platform"
import { formatServerError } from "@/utils/server-errors"
import { stopSignal } from "@/utils/stop-signal"
import { useSync } from "@/context/sync"
import { useSettleMode } from "@/context/settle-mode"
import { cachedSpendPolicy, promptRunBudget, spendLimitsApi } from "@/features/economics/spend-limits-api"
import { askModel } from "@/features/zdr/ask"
import { BUDGET_STOP_CONTINUE_PROMPT, budgetStopCopy, type BudgetStopNotice } from "./budget-stop-copy"

// Shown in place of the plain error card when the run guard stopped a run.
// Continuing is a new prompt under a fresh cap, not a resume of the stopped run.
// `openParent` is set on a subagent's session, which continues only from its
// main session, so the card points there instead of offering Continue.
// `followed`: a later message went on from this stop, so there is nothing left to continue.
export function BudgetStop(props: {
  sessionID: string
  stop: BudgetStopNotice
  followed: boolean
  openParent?: () => void
}) {
  const sdk = useSDK()
  const sync = useSync()
  const local = useLocal()
  const settle = useSettleMode()
  const platform = usePlatform()
  const dialog = useDialog()
  const copy = () => budgetStopCopy(props.stop.error, { subagent: props.openParent !== undefined })
  const [state, setState] = createStore({ busy: false, error: "", continued: false })

  const resume = async () => {
    if (state.busy || state.continued) return
    setState({ busy: true, error: "" })
    // Another conversation can be open by the time the engine has the mode.
    const sessionID = props.sessionID
    // Stopped or undone while it waits, the run does not go on after all.
    const ended = stopSignal(sessionID)
    const stop = props.stop
    const client = sdk().client
    const configured = sync().data.config.budget?.run
    const capUsd = copy().capUsd
    if (!(await settle(sessionID))) return setState("busy", false)
    // Built on the configured limits so the new run keeps its step limits and
    // warn threshold, and a loop continuation keeps the interactive cap.
    const budget = promptRunBudget({
      configured,
      policy: await cachedSpendPolicy(),
      capUsd,
    })
    const sent = await askModel(local.zdr, async () =>
      ended.aborted
        ? undefined
        : client.session.promptAsync({
            sessionID,
            agent: stop.agent,
            model: { providerID: stop.providerID, modelID: stop.modelID },
            parts: [{ type: "text", text: BUDGET_STOP_CONTINUE_PROMPT }],
            ...(budget ? { budget } : {}),
          }),
    )
      .then((result) => {
        if (result?.error) throw result.error
        return !!result
      })
      .catch((error: unknown) => {
        setState("error", formatServerError(error))
        return false
      })
    setState({ busy: false, continued: sent })
  }

  const openLimits = () => {
    const directory = sdk().directory
    void import("@/components/settings-v2/dialog-settings-v2").then((module) => {
      dialog.show(() => <module.DialogSettings section="spend" repositoryPath={directory} />)
    })
  }

  return (
    <Card class="error-card" data-budget-stop={props.stop.error.reason}>
      <div class="flex flex-col gap-3">
        <strong>{copy().title}</strong>
        <p>{copy().body}</p>
        <Show when={copy().spent}>{(spent) => <p>{spent()}</p>}</Show>
        <Show when={copy().estimate}>{(estimate) => <p>{estimate()}</p>}</Show>
        <Show when={state.error}>
          <p role="alert">{state.error}</p>
        </Show>
        <div class="flex flex-wrap gap-2">
          <Show when={!state.continued && !props.followed && copy().continueLabel}>
            {(label) => (
              <Button disabled={state.busy} onClick={() => void resume()}>
                {label()}
              </Button>
            )}
          </Show>
          <Show when={props.openParent}>
            <Button variant="ghost" onClick={() => props.openParent?.()}>
              Open parent session
            </Button>
          </Show>
          <Show when={platform.platform === "desktop" && spendLimitsApi()}>
            <Button variant="ghost" onClick={openLimits}>
              Change limits
            </Button>
          </Show>
        </div>
        <Show when={(!props.followed && copy().continueLabel) || props.openParent}>
          <p>{copy().footnote}</p>
        </Show>
      </div>
    </Card>
  )
}
