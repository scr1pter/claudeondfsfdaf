import { For, Show } from "solid-js"
import { Button } from "@vectordevai/ui/button"
import { Dialog } from "@vectordevai/ui/dialog"
import { WorkflowPlanView } from "@/features/background-tasks/workflow-plan-view"
import { useSignature } from "@/signature/flag"
import { RaceDialog } from "@/signature/screens/workflows/dialogs/race"
import { createRace, type RaceProps } from "./create-race"

/** Every opener of the race comes through here; the Signature shell draws its own. */
export function DialogRace(props: RaceProps) {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<Race {...props} />}>
      <RaceDialog {...props} />
    </Show>
  )
}

function Race(props: RaceProps) {
  const { state, edit, preview, start } = createRace(props)
  return <Dialog title="Race models">
    <div class="flex min-w-0 flex-col gap-3 p-4">
      <p>Two labs implement the same request in separate worktrees. A third lab compares their reports. Review each lane's changes in Tasks before merging.</p>
      <label>Request<textarea class="settings-v2-textarea" rows={4} value={state.prompt} disabled={state.checking || state.starting} onInput={(event) => edit("prompt", event.currentTarget.value)} /></label>
      <For each={[{ key: "first" as const, label: "First lane" }, { key: "second" as const, label: "Second lane" }, { key: "judge" as const, label: "Judge from a third lab" }]}>{(field) =>
        <label>{field.label}<input class="settings-v2-textarea" value={state[field.key]} placeholder="provider/model" disabled={state.checking || state.starting} onInput={(event) => edit(field.key, event.currentTarget.value)} /></label>
      }</For>
      <p class="text-12-regular text-text-weak">Use your configured models. Existing model permissions, spend limits and workflow approvals apply.</p>
      <Show when={state.plan}>{(plan) => <WorkflowPlanView plan={plan()} />}</Show>
      <For each={state.warnings}>{(warning) => <p class="text-12-regular text-text-weak">{warning}</p>}</For>
      <Show when={state.error}><p role="alert" class="text-text-critical-base">{state.error}</p></Show>
      <div class="flex justify-end gap-2"><Button variant="secondary" disabled={state.checking || state.starting} onClick={() => void preview()}>Preview race</Button><Button disabled={!state.plan || state.checking || state.starting} onClick={() => void start()}>Run race</Button></div>
    </div>
  </Dialog>
}
