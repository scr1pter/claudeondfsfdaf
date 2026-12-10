// Chips-row compaction (FRAME 8.4, BLEND 4.4; the board's loop in Chat.dc.html script 2092-2133). The row never wraps
// and never scrolls: it applies the fewest steps that make the how group fit next to the where group.
//   1 the Codium ring drops its percentage
//   2 the model name truncates (72 px at least)
//   3 the Mode, Effort and Speed chevrons wait for hover, focus or open (16 px kept free for one)
//   4 Speed shows only its dot while Normal
//   5 the model shows only its glyph (not approved by the owner yet, BLEND open decision 11; Chat draws it)
// The pure functions take text widths; createChipFit measures them from the DOM, so the thresholds hold for any copy.

import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"

export type ChipStep = 0 | 1 | 2 | 3 | 4 | 5

export type HowInput = {
  /** Model name text width (12 px chip type). */
  name: number
  /** Mode label text width. */
  mode: number
  /** Effort label text width; undefined when the effort chip is not shown. */
  effort?: number
  /** Speed label text width; undefined when Speed is hidden (terminal mode). */
  speed?: number
  /** Speed is Normal (the only value that can drop to a dot). */
  speedNormal?: boolean
  /** Speed is Deep research (wider cap, Preview pill). */
  research?: boolean
  /** The Codium ring is shown. */
  ring?: boolean
  /** An agent chip is shown first in the how group, at this full width. */
  agent?: number
}

export type HowWidths = {
  model: number
  mode: number
  effort: number
  speed: number
  ring: number
  agent: number
  how: number
}

const CHEVRON = 16
export const MODEL_MIN = 72
export const ROW_GAP = 12
export const CHIP_GAP = 2

/** Chip widths at a step, with the model name span at `nameWidth` (FRAME 8.4 "Chip widths"). */
export function chipWidths(step: number, nameWidth: number, input: HowInput): HowWidths {
  const chev = step >= 3 ? 0 : CHEVRON
  const effortOn = input.effort !== undefined
  const speedOn = input.speed !== undefined
  const dotOnly = step >= 4 && !!input.speedNormal
  const w = {
    model: step >= 5 ? 26 : 47 + nameWidth,
    mode: 23 + input.mode + chev,
    effort: effortOn ? 12 + input.effort! + chev : 0,
    speed: !speedOn
      ? 0
      : dotOnly
        ? 24
        : Math.min(input.research ? 184 : 116, 23 + input.speed! + (input.research ? 56 : 0) + chev),
    ring: input.ring === false ? 0 : step >= 1 ? 26 : 55.5,
    agent: input.agent ?? 0,
    how: 0,
  }
  const gaps = (input.ring === false ? 1 : 2) + (effortOn ? 1 : 0) + (speedOn ? 1 : 0) + (input.agent ? 1 : 0)
  w.how = w.agent + w.model + w.mode + w.effort + w.speed + w.ring + CHIP_GAP * gaps
  return w
}

/** The fewest steps that fit `room`, and the model name width they leave (the board's loop, step for step). */
export function chipSteps(input: HowInput & { room: number }): { step: ChipStep; nameWidth: number } {
  let step = 0
  let nameWidth = input.name
  const fits = () => chipWidths(step, nameWidth, input).how + (step >= 3 ? CHEVRON : 0) <= input.room
  while (step < 5 && !fits()) {
    step += 1
    if (step === 2)
      nameWidth = Math.min(input.name, Math.max(MODEL_MIN, input.name - (chipWidths(2, input.name, input).how - input.room)))
    if (step >= 3) nameWidth = Math.min(nameWidth, MODEL_MIN)
  }
  return { step: step as ChipStep, nameWidth }
}

/** Where group width: host 24, project chip (text + 28), optional branch chip (mono text + 45), 2 px gaps. */
export function whereWidth(project: number, branch?: number) {
  return 24 + CHIP_GAP + project + 28 + (branch === undefined ? 0 : CHIP_GAP + branch + 45)
}

/** Room for the how group with pickers below the box. */
export function rowRoom(composer: number, where: number) {
  return composer - where - ROW_GAP
}

/** The New session branch chip shows only while the row still fits with it at step 0 (FRAME 8.4 `brFits`). */
export function branchFits(input: HowInput & { composer: number; project: number; branch: number }) {
  return whereWidth(input.project, input.branch) + ROW_GAP + chipWidths(0, input.name, input).how <= input.composer
}

// ---------------------------------------------------------------------------------------------------------------
// The measuring hook

export type ChipFit = {
  step: Accessor<ChipStep>
  /** The model name span's max width in px while truncated (step 2 and up), else undefined. */
  nameWidth: Accessor<number | undefined>
  /** Whether the New session branch chip fits. */
  branch: Accessor<boolean>
}

let canvas: CanvasRenderingContext2D | null | undefined
function textWidth(text: string, font: string) {
  if (canvas === undefined) canvas = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d")
  if (!canvas) return text.length * 6.5
  canvas.font = font
  return Math.ceil(canvas.measureText(text).width * 10) / 10
}

export type ChipLabels = {
  model: string
  mode: string
  /** Undefined when the effort chip is not shown. */
  effort?: string
  /** Undefined when Speed is hidden (terminal mode). */
  speed?: string
  /** Undefined when the where group is not shown (compact). */
  project?: string
  /** New session only. */
  branch?: string
  agent?: string
  speedNormal: boolean
  research: boolean
  ring: boolean
  newSession: boolean
}

/**
 * Measures the row (its width is the composer's) and the labels' text in the chips' own type (12 px; Mode and Speed
 * weight 500; branches mono), and re-runs the steps when the row resizes or a label changes.
 */
export function createChipFit(input: { row: Accessor<HTMLElement | undefined>; labels: Accessor<ChipLabels> }): ChipFit {
  const [step, setStep] = createSignal<ChipStep>(0)
  const [nameWidth, setNameWidth] = createSignal<number | undefined>(undefined)
  const [branch, setBranch] = createSignal(true)

  const measure = () => {
    const row = input.row()
    if (!row || !row.isConnected) return
    const composer = row.clientWidth
    if (composer <= 0) return
    const style = getComputedStyle(row)
    const ui = style.getPropertyValue("--vxs-font-ui").trim() || style.fontFamily
    const mono = style.getPropertyValue("--vxs-font-mono").trim() || "monospace"
    const labels = input.labels()
    const w = (text: string | undefined, weight = 400, family = ui) =>
      text === undefined ? undefined : textWidth(text, `${weight} 12px ${family}`)
    const how: HowInput = {
      name: w(labels.model)!,
      mode: w(labels.mode, 500)!,
      effort: w(labels.effort),
      speed: w(labels.speed, 500),
      speedNormal: labels.speedNormal,
      research: labels.research,
      ring: labels.ring,
    }
    const agent = w(labels.agent)
    if (agent !== undefined) how.agent = 12 + agent + CHEVRON
    const project = w(labels.project)
    const branchText = w(labels.branch, 400, mono)
    const withBranch =
      labels.newSession && project !== undefined && branchText !== undefined
        ? branchFits({ ...how, composer, project, branch: branchText })
        : false
    const where = project === undefined ? -ROW_GAP : whereWidth(project, withBranch ? branchText : undefined)
    const result = chipSteps({ ...how, room: rowRoom(composer, where) })
    setBranch(withBranch)
    setStep(result.step)
    setNameWidth(result.step >= 2 && result.step < 5 ? result.nameWidth : undefined)
  }

  createEffect(() => {
    input.labels()
    queueMicrotask(measure)
  })
  createEffect(() => {
    const row = input.row()
    if (!row || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => measure())
    observer.observe(row)
    onCleanup(() => observer.disconnect())
  })
  return { step, nameWidth, branch }
}
