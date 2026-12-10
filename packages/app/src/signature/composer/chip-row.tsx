// The composer's chips row under the box (FRAME 8; BLEND 4.4). One row, never wrapping: the where group on the left,
// the how group on the right (agent, model, mode, effort, speed, then the Codium ring outside the fading group).
// PromptInput owns every value and handler and hands them in (COMPOSER 12.1); this file only lays them out and runs
// the compaction steps (chip-fit.ts).
import { createMemo, createSignal, Show, type JSX } from "solid-js"
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { useLocal } from "@/context/local"
import { AgentChip } from "./agent-chip"
import { createChipFit } from "./chip-fit"
import { EffortChip, type ComposerEffortState } from "./effort-chip"
import { ModeChip, type ComposerModeState } from "./mode-chip"
import { ModelChip } from "./model-chip"
import { RingChip, ringVisible } from "./ring-chip"
import { SpeedChip, type ComposerSpeedState } from "./speed-chip"

export type ChipRowProps = {
  /** The where group. Receives whether the New session branch chip still fits. Omitted in compact composers. */
  where?: (fit: { branch: () => boolean }) => JSX.Element
  /** The where group's label text, for the fit steps. */
  whereLabels?: { project?: string; branch?: string }
  /** Codespace and narrow composers: no where group, no ring, model name at most 96. */
  compact?: boolean
  newSession?: boolean
  /** A draft starting with "!": the how chips fade and Speed leaves. */
  terminal: boolean
  agent?: { options: string[]; current: string; title: string; onSelect: (name: string) => void }
  model: {
    selection: ReturnType<typeof useLocal>["model"]
    name: string
    title: string
    loading: boolean
    onClose?: () => void
  }
  mode: ComposerModeState
  effort: ComposerEffortState
  /** The effort chip is shown (the model has variants and the board's `effort` tweak is on). */
  effortShown: boolean
  cycleKeys: string
  speed: ComposerSpeedState
  /** The selected model is a Codium model. */
  codiumModel: boolean
  codium: ModelPlanStatus.Status | undefined
}

export function ChipRow(props: ChipRowProps) {
  const [row, setRow] = createSignal<HTMLElement>()
  const ring = createMemo(() => props.codiumModel && !props.compact && ringVisible(props.codium))
  const speedShown = () => !props.terminal
  const fit = createChipFit({
    row,
    labels: () => ({
      model: props.model.name,
      mode: props.mode.meta().label,
      effort: props.effortShown ? props.effort.label() : undefined,
      speed: speedShown() ? props.speed.meta().label : undefined,
      project: props.compact || !props.where ? undefined : props.whereLabels?.project,
      branch: props.newSession ? props.whereLabels?.branch : undefined,
      agent: props.agent?.current,
      speedNormal: props.speed.value() === "normal",
      research: props.speed.value() === "research",
      ring: ring(),
      newSession: !!props.newSession,
    }),
  })
  const step = fit.step
  return (
    <div
      ref={setRow}
      data-vxs-chip-row
      data-step={step()}
      data-terminal={props.terminal ? "" : undefined}
      data-compact={props.compact ? "" : undefined}
    >
      <Show when={!props.compact && props.where}>{(where) => where()({ branch: fit.branch })}</Show>
      <div data-vxs-part="how">
        <div data-vxs-part="how-inner">
          <Show when={props.agent}>{(agent) => <AgentChip {...agent()} />}</Show>
          <Show when={!props.model.loading}>
            <ModelChip
              model={props.model.selection}
              name={props.model.name}
              title={props.model.title}
              glyphOnly={step() >= 5}
              nameWidth={fit.nameWidth()}
              compact={props.compact}
              onClose={props.model.onClose}
            />
          </Show>
          <ModeChip mode={props.mode} quiet={step() >= 3} />
          <Show when={props.effortShown && !props.model.loading}>
            <EffortChip effort={props.effort} quiet={step() >= 3} cycleKeys={props.cycleKeys} />
          </Show>
          <Show when={speedShown()}>
            <SpeedChip speed={props.speed} quiet={step() >= 3} dotOnly={step() >= 4} />
          </Show>
        </div>
        <Show when={ring()}>
          <RingChip status={props.codium} showPercent={step() < 1} />
        </Show>
      </div>
    </div>
  )
}
