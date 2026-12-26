// One row of chips under the composer box, never wrapping and never scrolling. `chipFit` measures what each compaction
// step saves and applies the fewest steps that fit. `createChipFit` feeds it the real text widths of the row it watches.
//
// The chips are words only: no chevron, and a dot only while the engine has yet to take the mode. Steps: 1 Normal speed
// is its glyph; 2 the context ring drops its percentage (its arc, its card and its pop-up say it), and a Codium plan that
// runs low keeps only its share; 3 the model name truncates (72 px minimum); 4 the model shows only its glyph; 5 the
// price behind the ring goes, last of all: a person wants to see what a session costs for as long as there is room. A
// pane beside the chat in a small window can leave less than that: then the row is `tight`, the Mode shows only its dot
// and the project's, the Effort's and the Speed's names end in an ellipsis, so no chip lies over another.

import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js"

export type ChipStep = 0 | 1 | 2 | 3 | 4 | 5

/** Text widths in px, in each chip's own type (13 px; the branch in mono 12; the ring's words in 12 px). */
export type ChipText = {
  model: number
  mode: number
  /** The engine has yet to take the mode: a ring turns before its name. */
  busy?: boolean
  /** Left out when the model has no effort levels. */
  effort?: number
  /** Left out in terminal mode, where the Speed chip is removed. */
  speed?: { width: number; normal: boolean }
  /** What is left of a Codium plan that runs low: in words, and as the share alone. */
  codium?: { label: number; share: number }
  /** The context ring, a glyph that no step takes away, with the share that is used and the session's price. */
  usage?: { share?: number; price?: number }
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
  /** The widest the model name is drawn before any step: 200 px, or 96 in a compact row. */
  modelMax?: number
}

export type ChipFit = {
  step: ChipStep
  /** Whether the branch chip shows; when it does not, the branch choice moves into the project picker. */
  branch: boolean
  /** The model name's max-width in px while it is truncated (step 3). */
  model?: number
  /** The row is still too long after every step: the names give way (chips.css). The least the how group's chips take. */
  tight?: number
}

/** Both sides of a chip (chips.css draws the same). */
const PAD = 14
const GAP = 4
/** A chip that is a glyph alone, the ring without its words too. */
const GLYPH = 28
const CHIP_MIN = 24
const MODEL_MIN = 72
export const MODEL_MAX = 200
export const MODEL_MAX_COMPACT = 96
/** Longer project and branch names end in an ellipsis (chips.css draws the same widths). */
export const PROJECT_MAX = 200
export const BRANCH_MAX = 160

/** Chip widths at a step. A shorter model name takes its own width; a longer one is never cut below MODEL_MIN. */
export function chipWidths(step: number, text: ChipText, model: number) {
  const speed = text.speed
  const widths = {
    model: step >= 4 ? GLYPH : PAD + model,
    mode: PAD + text.mode + (text.busy ? 14 : 0),
    effort: text.effort === undefined ? 0 : PAD + text.effort,
    speed: !speed ? 0 : speed.normal && step >= 1 ? GLYPH : PAD + speed.width,
    codium: !text.codium ? 0 : PAD + (step >= 2 ? text.codium.share : text.codium.label),
    usage: usageWidth(step, text.usage),
  }
  const others = (text.effort === undefined ? 0 : 1) + (speed ? 1 : 0)
  const codium = text.codium ? GAP + PAD + text.codium.share : 0
  const ring = text.usage ? GAP + GLYPH : 0
  const retention = text.retention ? GAP + GLYPH : 0
  return {
    ...widths,
    how:
      widths.model +
      widths.mode +
      widths.effort +
      widths.speed +
      widths.codium +
      widths.usage +
      GAP * (1 + others + (codium ? 1 : 0) + (ring ? 1 : 0)) +
      retention,
    /** With the names cut as far as they go: the model's glyph, the plan's share and the ring keep theirs, any other chip has at least 24. */
    least: GLYPH + (GAP + CHIP_MIN) * (1 + others) + codium + ring + retention,
  }
}

/** The context ring, 5 px, the share that is used, then 8 px and the price. */
function usageWidth(step: number, usage: ChipText["usage"]) {
  if (!usage) return 0
  const share = step >= 2 || usage.share === undefined ? 0 : 5 + usage.share
  const price = step >= 5 || usage.price === undefined ? 0 : 8 + usage.price
  return GLYPH + share + price
}

/** The where group: the host button, the project chip, and the branch chip (its glyph and name) when it shows. */
export function whereWidth(project: number, branch?: number) {
  return GLYPH + GAP + PAD + project + (branch === undefined ? 0 : GAP + PAD + 19 + branch)
}

/** The least room between the two groups. */
const APART = 12

export function chipFit(input: ChipFitInput): ChipFit {
  const name = Math.min(input.text.model, input.modelMax ?? MODEL_MAX)
  const where = (branch: boolean) =>
    input.project === undefined ? 0 : whereWidth(input.project, branch ? input.branch : undefined) + APART
  const branch =
    input.branch !== undefined &&
    input.project !== undefined &&
    where(true) + chipWidths(0, input.text, name).how <= input.composer
  const room = input.composer - where(branch)
  const at = (step: number, model: number) => chipWidths(step, input.text, model).how
  if (at(0, name) <= room) return { step: 0, branch }
  if (at(1, name) <= room) return { step: 1, branch }
  if (at(2, name) <= room) return { step: 2, branch }
  const least = Math.min(name, MODEL_MIN)
  if (at(3, least) <= room) return { step: 3, branch, model: name - (at(3, name) - room) }
  if (at(4, 0) <= room) return { step: 4, branch }
  // A row without a price has nothing more to give.
  const last = input.text.usage?.price === undefined ? 4 : 5
  return { step: last, branch, tight: at(last, 0) > room ? chipWidths(last, input.text, 0).least : undefined }
}

export type UsageLabels = { share?: string; price?: string }

export type ChipLabels = {
  model: string
  mode: string
  busy?: boolean
  effort?: string
  speed?: { label: string; normal: boolean }
  codium?: { label: string; share: string }
  usage?: UsageLabels
  retention?: boolean
  project?: string
  branch?: string
}

/** The text widths of a row's labels, measured in the row's own faces. */
export function measureChipText(row: HTMLElement, labels: ChipLabels): Omit<ChipFitInput, "composer"> {
  const style = getComputedStyle(row)
  const context = document.createElement("canvas").getContext("2d")
  const width = (text: string, font: string) => {
    if (!context) return 0
    context.font = font
    return context.measureText(text).width
  }
  const ui = (text: string, weight: number, size = 13) => width(text, `${weight} ${size}px ${style.fontFamily}`)
  const mono = style.getPropertyValue("--vxs-font-mono").trim() || "monospace"
  return {
    text: {
      model: ui(labels.model, 400),
      mode: ui(labels.mode, 400),
      busy: labels.busy,
      effort: labels.effort === undefined ? undefined : ui(labels.effort, 400),
      speed: labels.speed && { ...labels.speed, width: ui(labels.speed.label, 400) },
      codium: labels.codium && { label: ui(labels.codium.label, 400), share: ui(labels.codium.share, 400) },
      usage: labels.usage && {
        share: labels.usage.share === undefined ? undefined : ui(labels.usage.share, 400, 12),
        price: labels.usage.price === undefined ? undefined : ui(labels.usage.price, 400, 12),
      },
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
  /** A compact row: no where group, and the model name at most 96 px wide. */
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
      current.tight === next.tight
        ? current
        : next,
    )
  })
  return fit
}
