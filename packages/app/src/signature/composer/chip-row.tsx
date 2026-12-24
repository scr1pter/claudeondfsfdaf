// The chips row under the composer box (FRAME 8, BLEND 4.4): where on the left (host, project, branch), how on the
// right (model, mode, effort, speed, then the Codium ring). One row, never wrapping: `createChipFit` measures the
// labels and applies the fewest compaction steps that fit, and the chips read the step from here.

import {
  Show,
  createContext,
  createMemo,
  createSignal,
  useContext,
  type Accessor,
  type ComponentProps,
  type JSX,
} from "solid-js"
import { createStore } from "solid-js/store"
import type { ModelSelectorModelState } from "@/components/dialog-select-model"
import type { createComposerMode, createEffort, createSpeed } from "@/components/prompt-input/chip-state"
import type { LocalStatusPill } from "@/features/local/status-pill"
import { createChipFit, type ChipFit, type ChipLabels } from "./chip-fit"
import { EffortChip } from "./effort-chip"
import { ModeChip } from "./mode-chip"
import { ModelChip } from "./model-chip"
import { useRing } from "./ring"
import { RingChip } from "./ring-chip"
import { SpeedChip } from "./speed-chip"
import { RetentionChip, type Retention } from "./zdr"

type WhereLabels = { project?: string; branch?: string }
type Local = Omit<ComponentProps<typeof LocalStatusPill>, "place">

const ChipRowContext = createContext<{
  fit: Accessor<ChipFit>
  /** A where chip names its label, so the fit counts it; undefined when the chip leaves. */
  setWhere: (chip: keyof WhereLabels, label: string | undefined) => void
  /** Vector Local, for the place chip: while it is on, that chip says so. */
  local: Accessor<Local | undefined>
}>()

/** The row a where chip sits in; undefined outside one. */
export function useChipRow() {
  return useContext(ChipRowContext)
}

export function SignatureChipRow(props: {
  model: {
    name: string
    /** No model is chosen: the name asks for one, in the accent colour. */
    missing?: boolean
    /** There is no model to choose from: the chip opens this instead of its picker. */
    onConnect?: () => void
    title: string
    /** A second hover line: zero data retention, while it holds here. */
    note?: string
    keys: string
    selection: ModelSelectorModelState
    /** The providers are still loading, or the chat that has a model of its own: the model and effort chips wait. */
    loading: boolean
    onClose: () => void
  }
  mode: ReturnType<typeof createComposerMode>
  effort: ReturnType<typeof createEffort>
  speed: ReturnType<typeof createSpeed>
  /** The chat is still being read: the speed chip waits, unless its speed is known. */
  coming: boolean
  /** Zero data retention, while it holds here. */
  retention?: Retention
  /** Terminal mode: the model, mode and effort dim and the speed chip leaves. */
  terminal: boolean
  /** The where group's chips. */
  where: JSX.Element
  local?: Local
  /**
   * For a composer in a narrow place that already names the host and project (the floating chat card): no where
   * group, no Codium ring, and the model name at most 96 px wide. The how group keeps to the right.
   */
  compact?: boolean
}) {
  const [row, setRow] = createSignal<HTMLElement>()
  const [where, setWhere] = createStore<WhereLabels>({})
  const account = useRing()
  // Read each time: the chat card over the Browser's full view turns compact and back while the row stays.
  const ring = () => (props.compact ? undefined : account())
  const effort = () => !props.model.loading && props.effort.visible()
  const speed = () => !props.terminal && (!props.coming || props.speed.known())
  const labels = createMemo<ChipLabels>(() => ({
    model: props.model.name,
    mode: props.mode.meta().label,
    effort: effort() ? props.effort.label() : undefined,
    speed: !speed()
      ? undefined
      : {
          label: props.speed.meta().label,
          normal: props.speed.value() === "normal",
          research: props.speed.value() === "research",
        },
    ring: ring() ? `${ring()!.left}%` : undefined,
    retention: !!props.retention,
    project: where.project,
    branch: where.branch,
  }))
  const fit = createChipFit(row, labels, () => !!props.compact)
  return (
    <ChipRowContext.Provider
      value={{ fit, setWhere: (chip, label) => setWhere(chip, label), local: () => props.local }}
    >
      <div
        ref={setRow}
        data-component="vxs-chip-row"
        data-step={fit().step}
        data-tight={fit().tight ? "" : undefined}
        style={{ "--vxs-chips-least": fit().tight && `${fit().tight}px` }}
        data-terminal={props.terminal ? "" : undefined}
        data-compact={props.compact ? "" : undefined}
      >
        <Show when={!props.compact}>
          <div data-part="where">{props.where}</div>
        </Show>
        <div data-part="how">
          {/* Beside the inner group, which dims in terminal mode: what was sent can be read there too. */}
          <Show when={props.retention}>{(retention) => <RetentionChip {...retention()} />}</Show>
          <div data-part="how-inner">
            <ModelChip
              loading={props.model.loading}
              name={props.model.name}
              missing={props.model.missing}
              onConnect={props.model.onConnect}
              title={props.model.title}
              note={props.model.note}
              keys={props.model.keys}
              selection={props.model.selection}
              truncate={fit().model}
              glyph={fit().step >= 5}
              onClose={props.model.onClose}
            />
            <ModeChip mode={props.mode} quiet={fit().step >= 3} dot={!!fit().tight} />
            <Show when={effort()}>
              <EffortChip effort={props.effort} quiet={fit().step >= 3} />
            </Show>
            <Show when={speed()}>
              <SpeedChip speed={props.speed} quiet={fit().step >= 3} dot={fit().step >= 4} cut={!!fit().tight} />
            </Show>
          </div>
          <Show when={ring()}>{(value) => <RingChip ring={value()} compact={fit().step >= 1} />}</Show>
        </div>
      </div>
    </ChipRowContext.Provider>
  )
}
