// Race models (Workflows board, surface=race): one request, two lanes and a judge from three labs. Checking and starting
// are today's (features/race/create-race.ts); the models come from the app's own picker.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { createEffect, createSignal, createUniqueId, For, on, Show } from "solid-js"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import type { PlanStage } from "@/features/background-tasks/workflow-model"
import { createRace, type RaceProps } from "@/features/race/create-race"
import { SessionDialog } from "../../session-dialogs/frame"
import { stageDetail } from "./model"
import { useModelName } from "./model-name"
import { Problems, Warnings } from "./notes"
import { PlanCard } from "./plan"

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
  const race = createRace(props)
  const id = createUniqueId()
  const [missing, setMissing] = createSignal(false)
  const [host, setHost] = createSignal<HTMLElement>()
  let request: HTMLTextAreaElement | undefined
  let preview: HTMLButtonElement | undefined
  let run: HTMLButtonElement | undefined
  const working = () => race.state.checking || race.state.starting

  const check = () => {
    setMissing(!race.state.first || !race.state.second || !race.state.judge)
    if (!missing()) void race.preview()
  }
  // The button that was pressed is disabled while the engine answers, and drops the focus.
  createEffect(
    on(working, (now, before) => {
      if (!before || now) return
      setTimeout(() => {
        const active = document.activeElement
        if (active && active !== document.body && !active.matches("[data-vxs-session-dialog]")) return
        ;(race.state.plan ? run : preview)?.focus()
      })
    }),
  )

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
          onInput={(event) => {
            setMissing(false)
            race.edit("prompt", event.currentTarget.value)
          }}
        />
        <For each={LANES}>
          {(lane) => (
            <Lane
              label={language.t(lane.label)}
              value={race.state[lane.key]}
              disabled={working()}
              host={host()}
              pick={(ref) => {
                setMissing(false)
                race.edit(lane.key, ref)
              }}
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
        <VxsButton ref={preview} disabled={working() || !race.state.prompt.trim()} onClick={check}>
          {language.t(race.state.checking ? "vxs.workflows.checking" : "vxs.workflows.race.preview")}
        </VxsButton>
        <span
          data-part="run"
          title={language.t(race.state.plan ? "vxs.workflows.race.run.title" : "vxs.workflows.race.run.first")}
        >
          <VxsButton
            ref={run}
            kind="primary"
            disabled={working() || !race.state.plan}
            onClick={() => void race.start()}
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
          visible: models.visible,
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
        onClose={() => document.getElementById(id)?.focus()}
      >
        <VxsIcon name="generic-provider" size={14} />
        <span>{shown()}</span>
        <VxsIcon name="chevron-down" size={12} />
      </ModelSelectorPopoverV2>
    </div>
  )
}
