// Race models (Workflows board, surface=race): one request, two lanes and a judge from three labs. Checking and starting
// are today's (features/race/create-race.ts); the models come from the app's own picker.
import { makeEventListener } from "@solid-primitives/event-listener"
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
  // Model lists on their way out. One that closes on a pick tells it only once it is gone.
  const [leaving, setLeaving] = createSignal(0)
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
  const check = () => {
    setMissing(!race.state.first || !race.state.second || !race.state.judge)
    if (!missing()) void race.preview()
  }
  const start = async () => {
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

  // The last press was beside an open list. It closes the list and no pick follows, so it may land on Preview or Run.
  let beside = false
  for (const name of ["pointerdown", "click", "keydown"] as const)
    makeEventListener(
      window,
      name,
      (event) => {
        beside = name !== "keydown" && event.target instanceof Node && !host()?.contains(event.target)
      },
      { capture: true },
    )

  /** The list's own order: it is off the page, two frames pass, then it tells the pick. This waits one more. */
  const left = () => {
    if (beside) return
    setLeaving((count) => count + 1)
    const wait = (frames: number) =>
      requestAnimationFrame(() => {
        if (host()?.querySelector(".vector-model-popover")?.isConnected) return wait(3)
        if (frames > 0) return wait(frames - 1)
        setLeaving((count) => count - 1)
      })
    wait(3)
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
              pick={(ref) => edit(lane.key, ref)}
              left={left}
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
        <VxsButton disabled={working() || leaving() > 0 || !race.state.prompt.trim()} onClick={check}>
          {language.t(race.state.checking ? "vxs.workflows.checking" : "vxs.workflows.race.preview")}
        </VxsButton>
        <span
          data-part="run"
          title={language.t(race.state.plan ? "vxs.workflows.race.run.title" : "vxs.workflows.race.run.first")}
        >
          <VxsButton
            kind="primary"
            disabled={working() || leaving() > 0 || !race.state.plan}
            onClick={() => void start()}
          >
            {language.t(race.state.starting ? "vxs.workflows.starting" : "vxs.workflows.race.run")}
          </VxsButton>
        </span>
      </VxsDialogFooter>
      {/* The model list opens in here: inside the dialog's focus, over its edges, and with Escape for itself (the
          dialog stack hears the key first and would close it all). */}
      <div ref={setHost} data-part="picker" data-dialog-keys="capture" />
    </SessionDialog>
  )
}

function Lane(props: {
  label: string
  value: string
  disabled: boolean
  host: HTMLElement | undefined
  pick: (ref: string) => void
  /** The list starts to close. */
  left: () => void
}) {
  const language = useLanguage()
  const models = useModels()
  const modelName = useModelName()
  const id = createUniqueId()
  const shown = () => (props.value ? modelName.name(props.value) : language.t("vxs.workflows.race.choose"))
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
        onOpenChange={(open) => !open && props.left()}
        onClose={() => document.getElementById(id)?.focus()}
      >
        <VxsIcon name="generic-provider" size={14} />
        <span>{shown()}</span>
        <VxsIcon name="chevron-down" size={12} />
      </ModelSelectorPopoverV2>
    </div>
  )
}
