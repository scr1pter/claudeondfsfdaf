// Race models (Workflows board, surface=race): one request, two lanes and a judge from three labs. Checking and starting
// are today's (features/race/create-race.ts); the models come from the app's own picker.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, createUniqueId, For, Show } from "solid-js"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import type { PlanStage } from "@/features/background-tasks/workflow-model"
import { createRace, type RaceLane, type RaceProps } from "@/features/race/create-race"
import { showToast } from "@/utils/toast"
import { SessionDialog } from "../../session-dialogs/frame"
import { stageDetail } from "./model"
import { useModelName } from "./model-name"
import { Problems, Warnings } from "./notes"
import { useOwnPanel } from "./own-panel"
import { PlanCard } from "./plan"
import { raceDraft } from "./race-draft"

const LANES = [
  { key: "first", label: "vxs.workflows.race.first" },
  { key: "second", label: "vxs.workflows.race.second" },
  { key: "judge", label: "vxs.workflows.race.judge" },
] as const

// A race is always two lanes and then the judge (RaceSpec), so the board's own names fit its stages in order.
const STAGES = ["vxs.workflows.race.first", "vxs.workflows.race.second", "vxs.workflows.race.compare"] as const

export function RaceDialog(props: RaceProps) {
  const language = useLanguage()
  const modelName = useModelName()
  const panel = useOwnPanel()
  const race = createRace(props, panel)
  const id = createUniqueId()
  const [missing, setMissing] = createSignal(false)
  const [host, setHost] = createSignal<HTMLElement>()
  let request: HTMLTextAreaElement | undefined
  const working = () => race.state.checking || race.state.starting

  const draft = raceDraft.read(props.sessionID)
  if (draft) for (const field of ["prompt", "first", "second", "judge"] as const) race.edit(field, draft[field])
  const edit = (field: "prompt" | RaceLane, value: string) => {
    if (working()) return
    setMissing(false)
    race.edit(field, value)
    const { prompt, first, second, judge } = race.state
    raceDraft.edit(props.sessionID, { prompt, first, second, judge })
  }
  /**
   * A model list tells its pick once it has faded out and left the page: a timer hands the focus back, a frame later
   * the pick follows. A press that closed the list, or came before the pick, waits for it, so what is checked or
   * started is what the lanes show.
   */
  const afterList = (next: () => void) => {
    if (host()?.querySelector("[data-vxs-picker][data-closed]"))
      return void requestAnimationFrame(() => afterList(next))
    setTimeout(() => requestAnimationFrame(() => panel.isOpen() && !working() && next()))
  }
  const check = () => {
    setMissing(!race.state.first || !race.state.second || !race.state.judge)
    if (!missing()) void race.preview()
  }
  const start = async () => {
    // A pick has just changed what was checked.
    if (!race.state.plan) return
    const giveBack = raceDraft.take(props.sessionID)
    const failure = await race.start()
    if (!failure) return
    giveBack()
    if (panel.isOpen()) return
    showToast({
      variant: "error",
      title: language.t("vxs.workflows.race.missed"),
      description: failure.kind === "busy" ? language.t("vxs.workflows.missed.busy") : failure.message,
    })
  }

  const line = (stage: PlanStage, index: number) => {
    const name = STAGES[index]
    const place = stage.writes ? [stage.writes] : []
    if (stage.kind === "connect") return [stage.title, ...place].join(" · ")
    return [
      name ? language.t(name) : stage.title,
      ...(stage.model ? [modelName.name(stage.model)] : []),
      ...(stage.isolation === "worktree" ? [language.t("vxs.workflows.race.worktree")] : place),
    ].join(" · ")
  }
  // The line already names the model and the place.
  const detail = (stage: PlanStage) =>
    stageDetail(
      stage.kind === "connect" ? { ...stage, writes: "" } : { ...stage, model: undefined, writes: "" },
      language.t,
      modelName.name,
    )

  return (
    <SessionDialog
      name="race"
      width={560}
      maxHeight="88%"
      title={language.t("vxs.workflows.race.title")}
      description={language.t("vxs.workflows.race.description")}
      closeLabel={language.t("vxs.workflows.race.close")}
      closeTitle={language.t("vxs.workflows.close.title")}
      initialFocus={() => request}
    >
      <VxsDialogBody>
        <label for={id} data-part="label">
          {language.t("vxs.workflows.race.request")}
        </label>
        <textarea
          ref={request}
          id={id}
          rows={3}
          data-component="vxs-dialog-field"
          value={race.state.prompt}
          readOnly={working()}
          onInput={(event) => edit("prompt", event.currentTarget.value)}
        />
        <For each={LANES}>
          {(lane) => (
            <Lane
              label={language.t(lane.label)}
              value={race.state[lane.key]}
              disabled={working()}
              host={host()}
              started={props.started}
              pick={(ref) => edit(lane.key, ref)}
            />
          )}
        </For>
        <p data-part="more">{language.t("vxs.workflows.race.note")}</p>
        <Problems lines={missing() ? [language.t("vxs.workflows.race.missing")] : []} />
        <Problems lines={race.state.error ? race.state.error.split("\n") : []} />
        <Show when={race.state.plan}>
          {(plan) => (
            <PlanCard title={language.t("vxs.workflows.race.title")} plan={plan()} line={line} detail={detail} />
          )}
        </Show>
        <Warnings lines={race.state.warnings} />
      </VxsDialogBody>
      <VxsDialogFooter>
        <VxsButton disabled={working() || !race.state.prompt.trim()} onClick={() => afterList(check)}>
          {language.t(race.state.checking ? "vxs.workflows.checking" : "vxs.workflows.race.preview")}
        </VxsButton>
        <span
          data-part="run"
          title={language.t(race.state.plan ? "vxs.workflows.race.run.title" : "vxs.workflows.race.run.first")}
        >
          <VxsButton kind="primary" disabled={working() || !race.state.plan} onClick={() => afterList(start)}>
            {language.t(race.state.starting ? "vxs.workflows.starting" : "vxs.workflows.race.run")}
          </VxsButton>
        </span>
      </VxsDialogFooter>
      {/* The model list opens in here: inside the dialog's focus and over its edges. */}
      <div ref={setHost} data-part="picker" />
    </SessionDialog>
  )
}

function Lane(props: {
  label: string
  value: string
  disabled: boolean
  host: HTMLElement | undefined
  started: RaceProps["started"]
  pick: (ref: string) => void
}) {
  const language = useLanguage()
  const models = useModels()
  const modelName = useModelName()
  const id = createUniqueId()
  const shown = () => (props.value ? modelName.name(props.value) : language.t("vxs.workflows.race.choose"))
  /**
   * A list that leaves with the focus in it leaves it to the dialog, and the lane takes it from there. Not sooner: a
   * second Enter would open the list again before it has told its pick. Not from a field the person has gone to.
   */
  const back = () => {
    if (props.host?.querySelector("[data-vxs-picker][data-closed]")) return void requestAnimationFrame(back)
    if (document.activeElement?.matches("body, [data-vxs-session-dialog]")) document.getElementById(id)?.focus()
  }
  return (
    <div data-part="lane">
      <span data-part="label">{props.label}</span>
      <ModelSelectorPopoverV2
        model={{
          list: models.list,
          // A race names its models, so one that Manage models hides can still be asked for.
          visible: () => true,
          current: () => modelName.find(props.value),
          set: (key) => key && props.pick(`${key.providerID}/${key.modelID}`),
          started: props.started,
        }}
        portalMount={props.host}
        overlayZIndex={1}
        placement="bottom-start"
        triggerAs="button"
        triggerProps={{
          id,
          type: "button",
          disabled: props.disabled,
          title: language.t("vxs.workflows.race.choose"),
          "aria-label": language.t("vxs.workflows.race.lane", { lane: props.label, model: shown() }),
          "data-component": "vxs-dialog-select",
          "data-empty": props.value ? undefined : "",
        }}
        onOpenChange={(open) => !open && requestAnimationFrame(back)}
      >
        <VxsIcon name="generic-provider" size={14} />
        <span>{shown()}</span>
        <VxsIcon name="chevron-down" size={12} />
      </ModelSelectorPopoverV2>
    </div>
  )
}
