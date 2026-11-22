import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@vectordevai/ui/button"
import { Dialog } from "@vectordevai/ui/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { RaceSpec } from "@vectordevai/core/race/spec"
import { usePlatform } from "@/context/platform"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import { WorkflowPlanView } from "@/features/background-tasks/workflow-dialog"
import { readPlan, workflowFailure, type Plan, type WorkflowClient } from "@/features/background-tasks/workflow-model"
import { RACE_TASKS, raceEstimateLine, raceEstimateRequest, type RaceTask } from "./estimate-band"

export function DialogRace(props: { client: WorkflowClient; sessionID: string }) {
  const dialog = useDialog()
  const platform = usePlatform()
  const [state, setState] = createStore({ prompt: "", first: "", second: "", judge: "", checking: false, starting: false,
    spec: "", plan: undefined as Plan | undefined, error: "", warnings: [] as string[], task: "large" as RaceTask, estimate: "" })
  // A race on Codium models shows vectordev.ai's band of the month after its preview (B06); an own-key race keeps the
  // plan view's figures. Each answer is shown only while it is still the newest one asked.
  let asked = 0
  const request = () => raceEstimateRequest({ lanes: [state.first, state.second], judge: state.judge, task: state.task })
  const codium = () => Boolean(platform.vectorAccount?.estimate && request())
  const askEstimate = async () => {
    const ask = ++asked
    const body = request()
    const account = platform.vectorAccount
    if (!body || !account?.estimate) return
    const result = await account.estimate(body).catch(() => undefined)
    if (ask === asked) setState("estimate", raceEstimateLine(result) ?? "")
  }
  const edit = (field: "prompt" | "first" | "second" | "judge", value: string) => {
    asked++
    setState({ [field]: value, spec: "", plan: undefined, error: "", warnings: [], estimate: "" })
  }
  // The task size changes only the estimate, so the checked plan stays.
  const pickTask = (task: RaceTask) => {
    setState({ task, estimate: "" })
    if (state.plan) void askEstimate()
    else asked++
  }
  const preview = async () => {
    asked++
    setState({ checking: true, error: "", plan: undefined, spec: "", estimate: "" })
    try {
      const spec = JSON.stringify(RaceSpec.build({ prompt: state.prompt, lanes: [{ ref: state.first.trim() }, { ref: state.second.trim() }], judge: { ref: state.judge.trim() } }))
      const result = await props.client.experimental.workflow.validate({ workflowValidateInput: { spec } }, { throwOnError: true })
      if (!result.data?.ok) throw new Error(result.data?.issues.map((issue) => issue.message).join("\n") || "The race could not be checked.")
      const plan = readPlan(result.data.plan)
      if (!plan) throw new Error("The engine did not return a race plan.")
      setState({ plan, spec, warnings: result.data.warnings.map((warning) => warning.message) })
      void askEstimate()
    } catch (error) { setState("error", workflowFailure(error).message) }
    finally { setState("checking", false) }
  }
  const start = async () => {
    if (!state.spec || state.starting) return
    const spec = state.spec
    setState({ starting: true, error: "" })
    try {
      const result = await props.client.experimental.workflow.start({ sessionID: props.sessionID, workflowStartInput: { spec, quiet: false } }, { throwOnError: true })
      if (!result.data) throw new Error("The race could not start.")
      backgroundTasksPane.open()
      dialog.close()
    } catch (error) { setState("error", workflowFailure(error).message) }
    finally { setState("starting", false) }
  }
  return <Dialog title="Race models">
    <div class="flex min-w-0 flex-col gap-3 p-4">
      <p>Two labs implement the same request in separate worktrees. A third lab compares their reports. Review each lane's changes in Tasks before merging.</p>
      <label>Request<textarea class="settings-v2-textarea" rows={4} value={state.prompt} disabled={state.checking || state.starting} onInput={(event) => edit("prompt", event.currentTarget.value)} /></label>
      <For each={[{ key: "first" as const, label: "First lane" }, { key: "second" as const, label: "Second lane" }, { key: "judge" as const, label: "Judge from a third lab" }]}>{(field) =>
        <label>{field.label}<input class="settings-v2-textarea" value={state[field.key]} placeholder="provider/model" disabled={state.checking || state.starting} onInput={(event) => edit(field.key, event.currentTarget.value)} /></label>
      }</For>
      <Show when={codium()}>
        <label>Task size<select class="settings-v2-textarea" value={state.task} disabled={state.checking || state.starting} onChange={(event) => pickTask(event.currentTarget.value === "small" ? "small" : "large")}>
          <For each={RACE_TASKS}>{(task) => <option value={task.value}>{task.label}</option>}</For>
        </select></label>
      </Show>
      <p class="text-12-regular text-text-weak">Use your configured models. Existing model permissions, spend limits and workflow approvals apply.</p>
      <Show when={state.plan}>{(plan) => <WorkflowPlanView plan={plan()} />}</Show>
      <Show when={state.plan && state.estimate}><p class="text-12-regular text-text-weak">{state.estimate}</p></Show>
      <For each={state.warnings}>{(warning) => <p class="text-12-regular text-text-weak">{warning}</p>}</For>
      <Show when={state.error}><p role="alert" class="text-text-critical-base">{state.error}</p></Show>
      <div class="flex justify-end gap-2"><Button variant="secondary" disabled={state.checking || state.starting} onClick={() => void preview()}>Preview race</Button><Button disabled={!state.plan || state.checking || state.starting} onClick={() => void start()}>Run race</Button></div>
    </div>
  </Dialog>
}
