import { parseDiffFromFile, type FileDiffMetadata, type FileDiffOptions } from "@pierre/diffs"
import { Icon, type IconProps } from "@vectordevai/ui/icon"
import { Show, type JSX } from "solid-js"
import { reviewDiffOptions, reviewTokenTint } from "../../pierre"

/** The reader's look under the Signature shell (the board's). Today's reader takes none of this. */

const GLYPHS = {
  back: "M8.33464 4.58398L2.91797 10.0007L8.33464 15.4173M3.33464 10.0007H17.0846",
  previous: "M6.6665 11.6667L9.99984 8.33341L13.3332 11.6667",
  next: "M6.6665 8.33325L9.99984 11.6666L13.3332 8.33325",
  open: "M7.91602 2.91406H2.91602V17.0807H17.0827V12.0807M12.0827 2.91406H17.0827V7.91406M9.58268 10.4141L16.666 3.33073",
  more: "M2.08398 9.16602H3.75065V10.8327H2.08398V9.16602ZM10.834 9.16602H9.16732V10.8327H10.834V9.16602ZM16.2507 9.16602H17.9173V10.8327H16.2507V9.16602Z",
  forward: "M11.6654 4.58398L17.082 10.0007L11.6654 15.4173M16.6654 10.0007H2.91536",
}

/** The board's own drawing of a header icon under the Signature shell, today's icon otherwise. */
export function ReviewGlyph(props: {
  signature?: boolean
  glyph: keyof typeof GLYPHS
  name: IconProps["name"]
  style?: JSX.CSSProperties
}) {
  return (
    <Show when={props.signature} fallback={<Icon name={props.name} size="small" style={props.style} />}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 20 20"
        fill={props.glyph === "more" ? "currentColor" : "none"}
        stroke="currentColor"
        stroke-width={props.glyph === "more" ? "0.6" : "1.3"}
        stroke-linecap="square"
        aria-hidden="true"
      >
        <path d={GLYPHS[props.glyph]} />
      </svg>
    </Show>
  )
}

/** Lines a fold bar opens on each side of itself at one click. */
const STEP = 20

const folded = new WeakMap<FileDiffMetadata, FileDiffMetadata>()

/** One line of context around each change, as the board draws it. The engine sends whole files, so the fold
 * is made here; a partial patch has no other lines to fold and is left as it came. The same diff gives the same
 * answer: the viewer starts over, with its bars closed, for a new one. */
export function signatureFileDiff(diff: FileDiffMetadata) {
  if (diff.isPartial) return diff
  const known = folded.get(diff)
  if (known) return known
  const value = parseDiffFromFile(
    { name: diff.prevName ?? diff.name, contents: diff.deletionLines.join("") },
    { name: diff.name, contents: diff.additionLines.join("") },
    { context: 1 },
  )
  folded.set(diff, value)
  return value
}

export const signatureDiffOptions = {
  // A gap that would hide one or two lines is shown instead of a bar.
  collapsedContextThreshold: 2,
  expansionLineCount: STEP,
  unsafeCSS:
    reviewDiffOptions.unsafeCSS +
    `
/* The line number, the sign in its own column, then the code. The sign is two characters of the line itself, as the
 * board sets it, so every glyph lands on the board's pixel; wrapped lines hang under the code. */
[data-diff][data-overflow='wrap'] [data-line] {
  padding-inline-start: 4ch;
  text-indent: -2ch;
  word-break: break-all;
}

[data-diff] [data-line]::before {
  content: '  ';
  position: static !important;
  display: inline !important;
  width: auto !important;
  white-space: pre;
}

[data-diff] [data-line][data-line-type='change-addition']::before {
  content: '+ ';
}

[data-diff] [data-line][data-line-type='change-deletion']::before {
  content: '\\2212  ';
}

[data-diff] [data-column-number] {
  min-width: 53px;
  box-sizing: border-box;
}

/* The board colours a name as a name, whatever declares it. */
[data-diff] [data-line] {
  --syntax-variable-constant: var(--syntax-variable);
  --syntax-member: var(--syntax-variable);
  --syntax-function: var(--syntax-variable);
}

/* A changed row's colours lean toward its own, by the board's amounts. */
[data-diff] [data-line-type='change-addition']:is([data-line], [data-no-newline]) {
  ${reviewTokenTint(30, "#a8e2bf", "srgb")}
}

[data-diff] [data-line-type='change-deletion']:is([data-line], [data-no-newline]) {
  ${reviewTokenTint(45, "#f0b0b3", "srgb")}
}

/* A commented line keeps its own colours; a violet mark beside its number says it has a comment. */
[data-diff] [data-line][data-comment-selected]:not([data-selected-line]) {
  box-shadow: none;
}

/* The number cell the card hangs under. Read from the rows themselves: the diff is drawn again on a fold, and the
 * commented-line marks are not put back then. */
[data-diff][data-diff-type='single'] [data-column-number]:has(+ [data-gutter-buffer='annotation']:not([data-review-block])) {
  background-color: var(--vr-bg);
  color: rgba(135, 133, 144, 0.6);
  box-shadow: inset -2px 0 0 #9274ec;
}

[data-diff][data-diff-type='single']
  [data-column-number][data-line-type='change-addition']:has(+ [data-gutter-buffer='annotation']:not([data-review-block])) {
  background-color: var(--vr-add-num);
  color: rgba(101, 199, 142, 0.75);
  box-shadow:
    inset 2px 0 0 #65c78e,
    inset -2px 0 0 #9274ec;
}

[data-diff][data-diff-type='single']
  [data-column-number][data-line-type='change-deletion']:has(+ [data-gutter-buffer='annotation']:not([data-review-block])) {
  background-color: var(--vr-del-num);
  color: rgba(230, 120, 125, 0.66);
  box-shadow:
    inset 2px 0 0 #e6787d,
    inset -2px 0 0 #9274ec;
}

/* The comment card spans the number column too. */
[data-diff] [data-gutter-buffer='annotation'] {
  box-shadow: none;
}

[data-diff][data-diff-type='single'] [data-line-annotation] {
  z-index: 4;
}

[data-diff][data-diff-type='single'] [data-annotation-content] {
  margin-left: -53px;
  width: calc(100% + 53px);
}

[data-diff] [data-column-number]:focus-visible {
  outline: 2px solid var(--v2-border-border-focus);
  outline-offset: -2px;
}

[data-diff] [data-separator='custom'] {
  background: #191721;
  box-shadow:
    inset 0 1px 0 rgba(226, 213, 237, 0.06),
    inset 0 -1px 0 rgba(226, 213, 237, 0.06);
}
`,
}

/** Tells the row that only holds a block's buttons from a comment's, which marks the line above it. The rows are drawn
 * anew on every fold, and what is slotted into them cannot be read from the diff's own styles. */
export function markBlockRows(node: HTMLElement) {
  node.shadowRoot?.querySelectorAll<HTMLElement>("[data-line-annotation]").forEach((row) => {
    const slotted = [...row.querySelectorAll("slot")].flatMap((slot) => slot.assignedElements())
    if (slotted.length === 0 || !slotted.every((item) => item.querySelector(":scope > [data-review-block]"))) return
    const gutter = row.closest("[data-code]")?.querySelector("[data-gutter]")
    gutter?.children[[...(row.parentElement?.children ?? [])].indexOf(row)]?.setAttribute("data-review-block", "")
  })
}

type Labels = {
  lines: (range: string) => string
}

type Separator = Extract<NonNullable<FileDiffOptions<undefined>["hunkSeparators"]>, (...args: never[]) => unknown>

/** The board's fold bar: one button with both arrows in the number column, opening both sides. */
export function signatureFoldBar(props: {
  diff: () => FileDiffMetadata
  /** The comments' anchor lines. A line on the deleted side is numbered as the old file has it. */
  commented: () => { old: boolean; line: number }[]
  labels: Labels
}): Separator {
  return (hunk, instance) => {
    const range = hiddenRange(props.diff(), hunk.hunkIndex, hunk.lines)
    const expand = (count: number) => instance.expandHunk(hunk.hunkIndex, "both", count)
    const trailing = hunk.hunkIndex === props.diff().hunks.length
    // A comment is never left folded away. The bar opens no further than that takes, in whole steps, so that a bar
    // opened by hand comes back as it was and the comment stays near its place.
    const before = oldOffset(props.diff(), hunk.hunkIndex)
    const deepest = Math.max(
      0,
      ...props
        .commented()
        .map((item) => (item.old ? item.line + before : item.line))
        .filter((line) => line >= range.start && line <= range.end)
        .map((line) => Math.min(line - range.start, trailing ? Infinity : range.end - line) + 1),
    )
    if (deepest > 0) queueMicrotask(() => expand(steps(deepest, hunk.lines, trailing)))

    const button = document.createElement("button")
    button.type = "button"
    button.dataset.slot = "session-review-v2-fold"
    const title = props.labels.lines(opened(range, hunk.lines, trailing))
    button.title = title
    const text = `${hunk.lines} unmodified line${hunk.lines === 1 ? "" : "s"}`
    button.setAttribute("aria-label", `${title}, ${text}`)
    button.innerHTML = `<span data-slot="session-review-v2-fold-icon"><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3"></path></svg></span><span data-slot="session-review-v2-fold-text">${text}</span>`
    button.addEventListener("click", () => {
      const root = button.closest('[data-component="session-review-v2"]')
      const focused = document.activeElement === button
      expand(steps(1, hunk.lines, trailing))
      if (!focused) return
      // The bar is drawn again (or is gone): keep the keyboard where it was.
      requestAnimationFrame(() => {
        const next =
          root?.querySelector<HTMLElement>(`[slot="${hunk.slotName}"] button`) ??
          root?.querySelector<HTMLElement>('[data-component="file"]')
        next?.focus({ preventScroll: true })
      })
    })
    return button
  }
}

/** How many lines to open at each end so that the one `deepest` from its end shows. The bar after the last change opens
 * from its top only, so it takes both steps there. One or two lines are never left behind a bar. */
export function steps(deepest: number, lines: number, trailing: boolean) {
  const step = trailing ? STEP * 2 : STEP
  const count = Math.ceil(deepest / step) * step
  return lines <= (trailing ? count : count * 2) + 2 ? lines : count
}

/** The lines a bar still hides, in the new file's numbering. */
function hiddenRange(diff: FileDiffMetadata, index: number, lines: number) {
  const hunk = diff.hunks[index]
  if (!hunk) {
    const last = diff.hunks[diff.hunks.length - 1]
    const end = diff.additionLines.length
    return { start: Math.max(end - lines + 1, last ? last.additionStart + last.additionCount : 1), end }
  }
  // A bar above a change has opened the same number of lines at both of its ends.
  const shift = Math.floor((hunk.collapsedBefore - lines) / 2)
  const start = hunk.additionStart - hunk.collapsedBefore + shift
  return { start, end: start + lines - 1 }
}

/** How much further down an unchanged line beside this bar stands in the new file than in the old one. */
function oldOffset(diff: FileDiffMetadata, index: number) {
  const hunk = diff.hunks[index]
  if (hunk) return hunk.additionStart - hunk.deletionStart
  return diff.additionLines.length - diff.deletionLines.length
}

/** The lines one click opens, for the bar's tooltip. */
function opened(range: { start: number; end: number }, lines: number, trailing: boolean) {
  if (lines <= STEP * 2 + 2) return `${range.start}–${range.end}`
  if (trailing) return `${range.start}–${range.start + STEP * 2 - 1}`
  return `${range.start}–${range.start + STEP - 1}, ${range.end - STEP + 1}–${range.end}`
}
