import type { DiffLineAnnotation, SelectedLineRange } from "@pierre/diffs"
import { useI18n } from "@vectordevai/ui/context/i18n"
import { Icon } from "@vectordevai/ui/icon"
import { TooltipV2 } from "@vectordevai/ui/v2/tooltip-v2"
import { createMemo, createRoot, createSignal, getOwner, onCleanup, Show, type Accessor, type JSX } from "solid-js"
import { insert } from "solid-js/web"
import type { ViewDiff } from "../../components/session-diff"
import { getViewerRoot } from "../../pierre/file-runtime"
import { formatSelectedLineLabel } from "../../pierre/selection-bridge"
import {
  reviewBlockAnchor,
  reviewBlockAt,
  reviewBlockPart,
  reviewBlocks,
  type ReviewBlock,
  type ReviewBlockPart,
} from "./session-review-blocks"
import "./session-review-blocks-v2.css"

/** What the owner of the reader does with a block. Without it the reader offers nothing on blocks. */
export type SessionReviewBlockActions = {
  /** Why nothing can be undone at the moment, which the undo button then says. Pressed all the same, it still asks. */
  blocked?: string
  /** Settles once the file was changed, or was not and the user was told. */
  onUndo: (input: { file: string; block: Pick<ReviewBlock, "line" | "before" | "after"> }) => Promise<void>
  /** Puts the part in the composer; none where the conversation takes no message. */
  onRedo?: (input: ReviewBlockPart & { file: string }) => void
}

type BlockAnnotation = DiffLineAnnotation<{ block: string }>

const LEAVE_MS = 140
// As session-review-blocks-v2.css draws the group.
const GROUP_HEIGHT = 22
const LABEL = {
  added: "ui.sessionReviewV2.block.removeFile",
  deleted: "ui.sessionReviewV2.block.restoreFile",
  modified: "ui.sessionReviewV2.block.undo",
} as const

/**
 * The actions of the reader's blocks: one group at the top right of each, drawn as an annotation of its first row so Tab
 * meets it where the block is, and shown while the pointer is on the block or the focus in it. A block scrolled past its
 * first row shows its group at the reader's top edge instead (`pinned`).
 */
export function createReviewBlocksV2(props: {
  file: Accessor<string>
  view: Accessor<ViewDiff>
  splitView: Accessor<boolean>
  actions: Accessor<SessionReviewBlockActions | undefined>
  /** The lines a comment is being written on, which can be asked to redo instead. */
  commenting: Accessor<SelectedLineRange | null>
  onCommentClose: VoidFunction
  scroll: Accessor<HTMLElement | undefined>
}) {
  const i18n = useI18n()
  const owner = getOwner()
  const [hovered, setHovered] = createSignal(-1)
  const [pinned, setPinned] = createSignal(false)
  const [working, setWorking] = createSignal(false)
  const nodes = new Map<string, { host: HTMLElement; dispose: VoidFunction }>()
  let leaving: ReturnType<typeof setTimeout> | undefined
  // The pointer is on the buttons. Pierre says it left the line only after they heard it arrive.
  let within = false

  // The actions change whenever an agent starts or stops; the diff is drawn again only when they come or go.
  const offered = createMemo(() => props.actions() !== undefined)
  const blocks = createMemo(() => (offered() ? reviewBlocks(props.view().fileDiff) : []))
  const total = () => props.view().fileDiff.additionLines.length
  // Of a deleted file there is nothing left to write again; it can only come back.
  const redo = () => (props.view().status === "deleted" ? undefined : props.actions()?.onRedo)
  const selected = createMemo(() => {
    const range = props.commenting()
    if (!range || !redo()) return
    return blocks()
      .map((block) => reviewBlockPart(block, total(), range))
      .find((part) => part !== undefined)
  })

  const enter = (index: number) => {
    clearTimeout(leaving)
    setHovered(index)
    follow()
  }
  const leave = () => {
    if (within) return
    clearTimeout(leaving)
    leaving = setTimeout(() => setHovered(-1), LEAVE_MS)
  }
  // The group stands on the row above its block, so it hides none of the lines it is about; a file's first line has none
  // above. Returns where that is on screen, or nothing for a row a very long block has not rendered.
  const place = (index: number) => {
    const scroll = props.scroll()
    const block = blocks()[index]
    if (!scroll || !block) return
    const row = getViewerRoot(scroll)?.querySelector(`[data-line][data-line-index^="${block.row},"]`)
    if (!row) return
    const box = row.getBoundingClientRect()
    const above = block.row > 0
    nodes.get(`${index}`)?.host.style.setProperty("--review-block-lift", `${above ? box.height + 1 : -1}px`)
    return above ? box.top - GROUP_HEIGHT : box.top
  }
  const follow = () => {
    const top = place(hovered())
    const edge = props.scroll()?.getBoundingClientRect().top
    setPinned(top === undefined || edge === undefined || top < edge)
  }

  const undo = (block: ReviewBlock) => {
    const actions = props.actions()
    if (!actions || working()) return
    setWorking(true)
    void actions
      .onUndo({ file: props.file(), block: { line: block.line, before: block.before, after: block.after } })
      .finally(() => {
        setWorking(false)
        within = false
        setHovered(-1)
        // The button that had the focus goes with its block, or stands for the next one now and leaves the page when the
        // diff is drawn again. The reader keeps the keys.
        requestAnimationFrame(() => {
          const active = document.activeElement
          if (active && active !== document.body && !active.closest("[data-review-block]")) return
          props.scroll()?.querySelector<HTMLElement>('[data-component="file"]')?.focus({ preventScroll: true })
        })
      })
  }

  const range = (block: ReviewBlock) => {
    const status = props.view().status
    const part = status === "added" || status === "deleted" ? undefined : reviewBlockPart(block, total())
    if (!part) return props.file()
    return formatSelectedLineLabel(part.lines, i18n.t)
  }

  const group = (index: Accessor<number>, options: { pinned: boolean }) => (
    <Show when={blocks()[index()]}>
      {(block) => {
        const label = () => i18n.t(LABEL[props.view().status ?? "modified"])
        const shown = () => hovered() === index() && pinned() === options.pinned
        return (
          <div
            data-component="review-block-actions"
            data-shown={shown() ? "" : undefined}
            data-pinned={options.pinned ? "" : undefined}
            // The pinned copy is for the pointer; the block's own group is the one Tab and screen readers meet.
            aria-hidden={options.pinned}
            role="group"
            aria-label={i18n.t("ui.sessionReviewV2.block.label", { lines: range(block()) })}
            onFocusIn={() => place(index())}
            onPointerEnter={() => {
              within = true
              enter(index())
            }}
            onPointerLeave={() => {
              within = false
              leave()
            }}
          >
            <TooltipV2 placement="top" value={props.actions()?.blocked} inactive={!props.actions()?.blocked}>
              <button
                type="button"
                data-action="undo"
                tabIndex={options.pinned ? -1 : undefined}
                aria-disabled={!!props.actions()?.blocked || working()}
                aria-label={[`${label()}, ${range(block())}`, props.actions()?.blocked].filter(Boolean).join(". ")}
                // One press, one block: held down, the key would go on with the block that takes this one's place.
                onKeyDown={(event) => event.repeat && event.preventDefault()}
                onClick={() => undo(block())}
              >
                <Icon name="arrow-undo-down" size="small" />
                {label()}
              </button>
            </TooltipV2>
            <Show when={redo()}>
              <button
                type="button"
                data-action="redo"
                tabIndex={options.pinned ? -1 : undefined}
                aria-label={`${i18n.t("ui.sessionReviewV2.block.redo")}, ${range(block())}`}
                onClick={() => {
                  const part = reviewBlockPart(block(), total())
                  if (part) redo()?.({ ...part, file: props.file() })
                }}
              >
                <Icon name="comment" size="small" />
                {i18n.t("ui.sessionReviewV2.block.redo")}
              </button>
            </Show>
          </div>
        )
      }}
    </Show>
  )

  const selection = () => (
    <Show when={selected()}>
      {(part) => (
        <div data-component="review-selection-actions">
          <button
            type="button"
            data-action="redo"
            onClick={() => {
              const next = { ...part(), file: props.file() }
              props.onCommentClose()
              redo()?.(next)
            }}
          >
            <Icon name="comment" size="small" />
            {i18n.t(
              part().diff.split("\n").length > 2
                ? "ui.sessionReviewV2.block.redoLines"
                : "ui.sessionReviewV2.block.redoLine",
            )}
          </button>
        </div>
      )}
    </Show>
  )

  // Pierre moves an annotation's element around as it renders, so each lives in a root of its own.
  const mount = (key: string, view: () => JSX.Element) => {
    const host = document.createElement("div")
    host.setAttribute("data-prevent-autofocus", "")
    host.setAttribute("data-review-block", "")
    // Pressed inside the diff, but not on a line of it: no selection starts here.
    host.addEventListener("pointerdown", (event) => event.stopPropagation())
    host.addEventListener("mousedown", (event) => event.stopPropagation())
    const dispose = createRoot((dispose) => {
      insert(host, view)
      return dispose
    }, owner)
    nodes.set(key, { host, dispose })
    return host
  }

  const annotations = createMemo<BlockAnnotation[]>(() => {
    const range = selected() ? props.commenting() : null
    return [
      ...blocks().map((block, index) => ({
        ...reviewBlockAnchor(block, props.splitView()),
        metadata: { block: `${index}` },
      })),
      ...(range
        ? [
            {
              side: range.endSide ?? range.side ?? "additions",
              lineNumber: Math.max(range.start, range.end),
              metadata: { block: "selection" },
            } satisfies BlockAnnotation,
          ]
        : []),
    ]
  })

  onCleanup(() => {
    clearTimeout(leaving)
    nodes.forEach((node) => node.dispose())
    nodes.clear()
  })

  return {
    annotations,
    /** The element of a block's annotation; undefined for any other, which is the comments'. */
    renderAnnotation: (annotation: { metadata: unknown }) => {
      const meta = annotation.metadata
      if (!meta || typeof meta !== "object" || !("block" in meta) || typeof meta.block !== "string") return
      const key = meta.block
      return (
        nodes.get(key)?.host ??
        mount(key, key === "selection" ? selection : () => group(() => Number(key), { pinned: false }))
      )
    },
    onLineEnter: (line: { lineNumber: number; annotationSide?: "additions" | "deletions" }) => {
      const index = reviewBlockAt(blocks(), line.annotationSide ?? "additions", line.lineNumber)
      within = false
      if (index < 0) return leave()
      enter(index)
    },
    onLineLeave: leave,
    onScroll: () => {
      if (hovered() >= 0) follow()
    },
    /** Goes first in the scrolling element. */
    pin: () => <div data-slot="review-block-pin">{group(hovered, { pinned: true })}</div>,
    /** Goes under a file that shows no block. */
    note: () => (
      <Show when={offered() && blocks().length === 0}>
        <p data-slot="review-block-note">{i18n.t("ui.sessionReviewV2.block.none")}</p>
      </Show>
    ),
  }
}
