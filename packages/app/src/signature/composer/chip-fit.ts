// One row of chips under the composer box, never wrapping and never scrolling (FRAME 8.4, BLEND 4.4). `chipFit` is the
// board's own loop (Chat.dc.html script 2094-2133): it measures what each compaction step saves and applies the
// fewest steps that fit. `createChipFit` feeds it the real text widths of the row it watches.
//
// Steps: 1 the Codium ring drops its percentage; 2 the model name truncates (72 px minimum); 3 the Mode, Effort and
// Speed chevrons wait for hover, focus or open (16 px stays free so one can show); 4 Speed shows only its dot while
// Normal; 5 the model shows only its glyph. The model name is 72 px wide at least for as long as it shows. The project
// chip keeps its chevron through all five, as the Chat board draws it; when the row is still too long after them, that
// chevron waits for hover too, as the Research board draws it. A pane beside the chat in a small window leaves less than
// any board draws: then the row is `tight`, the Mode shows only its dot and the project's, the Effort's and the Speed's
// names end in an ellipsis, so no chip lies over another.

import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js"

export type ChipStep = 0 | 1 | 2 | 3 | 4 | 5

/** Text widths in px, in each chip's own type (12 px; the branch in mono 12; the ring's percentage in 11 px). */
export type ChipText = {
  model: number
  mode: number
  /** Left out when the model has no effort levels. */
  effort?: number
  /** Left out in terminal mode, where the Speed chip is removed. */
  speed?: { width: number; normal: boolean; research: boolean }
  /** The ring's percentage; left out when there is no ring. */
  ring?: number
  /** The zero data retention chip shows: a glyph that no step takes away. */
  retention?: boolean
}

export type ChipFitInput = {
  /** The composer's width: the row is as wide as the box above it. */
  composer: number
  text: ChipText
  /** The project name's width; left out when the row has no where group (`compact`). */
  project?: number
  /** New session only: the branch name's width. The chip shows only while the whole row fits with it. */
  branch?: number
  /** The chips sit in the box's bottom bar instead of under it (the `pickers` tweak). */
  inside?: { pad: number; terminal?: boolean; dictating?: boolean; stopMenu?: boolean }
  /** The widest the model name is drawn before any step: 200 px, or 96 in a compact row. */
  modelMax?: number
}

export type ChipFit = {
  step: ChipStep
  /** Whether the branch chip shows; when it does not, the branch choice moves into the project picker. */
  branch: boolean
  /** The model name's max-width in px while it is truncated (steps 2 to 4). */
  model?: number
  /** The row is still too long after every step: the project's chevron waits for hover, focus or open. */
  project?: "quiet"
  /** Not even that is enough: the names give way (chips.css). The width the how group's chips take at the least. */
  tight?: number
}

const CHEVRON = 16
const CHIP_MIN = 24
const MODEL_MIN = 72
export const MODEL_MAX = 200
export const MODEL_MAX_COMPACT = 96
/** Longer project and branch names end in an ellipsis (chips.css draws the same widths). */
export const PROJECT_MAX = 200
export const BRANCH_MAX = 160

/**
 * Chip widths at a step: 6 px sides, 5 px gaps, a 14 px glyph or 6 px dot, a 12 px chevron pulled in by 1. A model name
 * shorter than MODEL_MIN still takes that much (chips.css draws the same minimum).
 */
export function chipWidths(step: number, text: ChipText, model: number) {
  const chevron = step >= 3 ? 0 : CHEVRON
  const speed = text.speed
  const widths = {
    model: step >= 5 ? 26 : 47 + Math.max(MODEL_MIN, model),
    mode: 23 + text.mode + chevron,
    effort: text.effort === undefined ? 0 : 12 + text.effort + chevron,
    speed: !speed
      ? 0
      : step >= 4 && speed.normal
        ? 24
        : Math.min(speed.research ? 184 : 116, 23 + speed.width + (speed.research && step < 3 ? 56 : 0) + chevron),
    ring: text.ring === undefined ? 0 : step >= 1 ? 26 : 31 + text.ring,
  }
  const others = (text.effort === undefined ? 0 : 1) + (speed ? 1 : 0)
  const ring = text.ring === undefined ? 0 : 1
  const retention = text.retention ? 2 + 26 : 0
  return {
    ...widths,
    how: widths.model + widths.mode + widths.effort + widths.speed + widths.ring + 2 * (1 + others + ring) + retention,
    /** With the names cut as far as they go: the model's glyph and the ring are 26 px, any other chip has at least 24,
        and one of them shows its chevron while it is hovered, focused or open. */
    least: 26 + (2 + CHIP_MIN) * (1 + others) + (2 + 26) * ring + retention + CHEVRON,
  }
}

/** The where group: the 24 px host button, the project chip, and the branch chip when it shows. */
export function whereWidth(project: number, branch?: number) {
  return 24 + 2 + (project + 28) + (branch === undefined ? 0 : 2 + (branch + 45))
}

export function chipFit(input: ChipFitInput): ChipFit {
  const name = Math.min(input.text.model, input.modelMax ?? MODEL_MAX)
  const full = chipWidths(0, input.text, name).how
  const where = (branch: boolean) =>
    input.project === undefined ? 0 : whereWidth(input.project, branch ? input.branch : undefined)
  const branch =
    input.branch !== undefined &&
    input.project !== undefined &&
    (input.inside ? where(true) <= input.composer : where(true) + 12 + full <= input.composer)
  const bar = input.inside
  const room = bar
    ? input.composer -
      2 -
      2 * bar.pad -
      (28 + 8 + (bar.terminal ? 67 : 0) + (bar.dictating ? 160 : 28) + (bar.stopMenu ? 28 : 0) + 30) -
      2 * (5 + (bar.terminal ? 1 : 0) + (bar.stopMenu ? 1 : 0) - 1)
    : input.composer - (input.project === undefined ? 0 : where(branch) + 12)
  const fit = { step: 0, model: name }
  const fits = () => chipWidths(fit.step, input.text, fit.model).how + (fit.step >= 3 ? CHEVRON : 0) <= room
  while (fit.step < 5 && !fits()) {
    fit.step += 1
    if (fit.step === 2)
      fit.model = Math.min(name, Math.max(MODEL_MIN, name - (chipWidths(2, input.text, name).how - room)))
    if (fit.step >= 3) fit.model = Math.min(fit.model, MODEL_MIN)
  }
  const quiet = input.project !== undefined && !fits()
  const last = chipWidths(fit.step, input.text, fit.model)
  return {
    step: fit.step as ChipStep,
    branch,
    model: fit.step >= 2 && fit.step < 5 && fit.model < name ? fit.model : undefined,
    project: quiet ? "quiet" : undefined,
    tight: last.how > room + (quiet ? CHEVRON : 0) ? last.least : undefined,
  }
}

export type ChipLabels = {
  model: string
  mode: string
  effort?: string
  speed?: { label: string; normal: boolean; research: boolean }
  ring?: string
  retention?: boolean
  project?: string
  branch?: string
}

/** The text widths of a row's labels, measured in the row's own faces. */
export function measureChipText(row: HTMLElement, labels: ChipLabels): Omit<ChipFitInput, "composer" | "inside"> {
  const style = getComputedStyle(row)
  const context = document.createElement("canvas").getContext("2d")
  const width = (text: string, font: string) => {
    if (!context) return 0
    context.font = font
    return context.measureText(text).width
  }
  const ui = (text: string, weight: number, size = 12) => width(text, `${weight} ${size}px ${style.fontFamily}`)
  const mono = style.getPropertyValue("--vxs-font-mono").trim() || "monospace"
  return {
    text: {
      model: ui(labels.model, 400),
      mode: ui(labels.mode, 500),
      effort: labels.effort === undefined ? undefined : ui(labels.effort, 400),
      speed: labels.speed && { ...labels.speed, width: ui(labels.speed.label, 500) },
      ring: labels.ring === undefined ? undefined : ui(labels.ring, 400, 11),
      retention: labels.retention,
    },
    project: labels.project === undefined ? undefined : Math.min(PROJECT_MAX, ui(labels.project, 400)),
    branch: labels.branch === undefined ? undefined : Math.min(BRANCH_MAX, width(labels.branch, `400 12px ${mono}`)),
  }
}

/**
 * The fit for a row: recomputed when the row's width changes (the composer's width, not the window's), when a label
 * changes, and once the fonts have loaded.
 */
export function createChipFit(
  row: Accessor<HTMLElement | undefined>,
  labels: Accessor<ChipLabels>,
  /** A compact row: no where group, no ring, and the model name at most 96 px wide. */
  compact: Accessor<boolean>,
) {
  const [fit, setFit] = createSignal<ChipFit>({ step: 0, branch: labels().branch !== undefined })
  const [width, setWidth] = createSignal(0)
  const [fonts, setFonts] = createSignal(0)
  createEffect(
    on(row, (element) => {
      if (!element) return
      setWidth(element.getBoundingClientRect().width)
      const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0))
      observer.observe(element)
      onCleanup(() => observer.disconnect())
      void document.fonts?.ready.then(() => setFonts((count) => count + 1))
    }),
  )
  createEffect(() => {
    const element = row()
    fonts()
    // A row that is not laid out yet (width 0) keeps every chip whole.
    if (!element || width() <= 0) return
    const next = chipFit({
      composer: width(),
      modelMax: compact() ? MODEL_MAX_COMPACT : MODEL_MAX,
      ...measureChipText(element, labels()),
    })
    setFit((current) =>
      current.step === next.step &&
      current.branch === next.branch &&
      current.model === next.model &&
      current.project === next.project &&
      current.tight === next.tight
        ? current
        : next,
    )
  })
  return fit
}
