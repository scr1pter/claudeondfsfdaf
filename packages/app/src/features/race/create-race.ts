// A race's state and requests, shared by today's dialog and the Signature one: two lanes and a judge, the checked plan,
// and the start.
import { createStore } from "solid-js/store"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { RaceSpec } from "@vectordevai/core/race/spec"
import { backgroundTasksPane } from "@/features/background-tasks/background-tasks-state"
import type { OwnPanel } from "@/features/background-tasks/saved-workflow"
import { askEngine } from "@/features/zdr/ask"
import { readPlan, workflowFailure, type Plan, type WorkflowClient } from "@/features/background-tasks/workflow-model"

export type RaceProps = {
  client: WorkflowClient
  sessionID: string
  /** Gives the engine the message box's mode before anything starts; false when it did not take it. */
  settle: () => Promise<boolean>
  /** Its agents work for a chat that began under zero data retention, which holds them too once that is off. */
  started?: () => boolean
}
export type RaceLane = "first" | "second" | "judge"

/** `panel` is the dialog the race was opened in, as in `createSavedWorkflow`; today's dialog passes none. */
export function createRace(props: RaceProps, panel?: OwnPanel) {
  const dialog = useDialog()
  const [state, setState] = createStore({
    prompt: "",
    first: "",
    second: "",
    judge: "",
    checking: false,
    starting: false,
    spec: "",
    plan: undefined as Plan | undefined,
    error: "",
    warnings: [] as string[],
  })
  const edit = (field: "prompt" | RaceLane, value: string) =>
    setState({ [field]: value, spec: "", plan: undefined, error: "", warnings: [] })
  const preview = async () => {
    setState({ checking: true, error: "", plan: undefined, spec: "" })
    try {
      const spec = JSON.stringify(
        RaceSpec.build({
          prompt: state.prompt,
          lanes: [{ ref: state.first.trim() }, { ref: state.second.trim() }],
          judge: { ref: state.judge.trim() },
        }),
      )
      const result = await props.client.experimental.workflow.validate(
        { workflowValidateInput: { spec } },
        { throwOnError: true },
      )
      if (!result.data?.ok)
        throw new Error(
          result.data?.issues.map((issue) => issue.message).join("\n") || "The race could not be checked.",
        )
      const plan = readPlan(result.data.plan)
      if (!plan) throw new Error("The engine did not return a race plan.")
      setState({ plan, spec, warnings: result.data.warnings.map((warning) => warning.message) })
    } catch (error) {
      setState("error", workflowFailure(error).message)
    } finally {
      setState("checking", false)
    }
  }
  /** Says what went wrong, for a panel that is closed by then. */
  const start = async () => {
    if (!state.spec || state.starting) return
    const spec = state.spec
    setState({ starting: true, error: "" })
    try {
      if (!(await props.settle())) return
      const result = await askEngine(props.client, () =>
        props.client.experimental.workflow.start(
          { sessionID: props.sessionID, workflowStartInput: { spec, quiet: false } },
          { throwOnError: true },
        ),
      )
      if (!result.data) throw new Error("The race could not start.")
      backgroundTasksPane.open()
      ;(panel ?? dialog).close()
    } catch (error) {
      const failure = workflowFailure(error)
      setState("error", failure.message)
      return failure
    } finally {
      // A panel that closes on this answer stays at "Starting…" while it fades out.
      if (!panel || state.error) setState("starting", false)
    }
  }
  return { state, edit, preview, start }
}
