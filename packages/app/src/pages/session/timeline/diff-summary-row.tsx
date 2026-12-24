import { createEffect, createMemo, For, Index, on, onMount, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Dynamic } from "solid-js/web"
import { Accordion } from "@vectordevai/ui/accordion"
import { Icon } from "@vectordevai/ui/icon"
import { StickyAccordionHeader } from "@vectordevai/ui/sticky-accordion-header"
import { useFileComponent } from "@vectordevai/ui/context/file"
import { useSignatureAppearance } from "@vectordevai/ui/signature/appearance"
import { DiagnosticsDisplay } from "@vectordevai/session-ui/message-part"
import type { Diagnostic } from "@vectordevai/session-ui/message-part-diagnostics"
import { normalize, resolveFileDiff } from "@vectordevai/session-ui/session-diff"
import { getDirectory, getFilename } from "@vectordevai/core/util/path"
import type { SummaryDiff } from "./rows"

export type DiffSummaryRowProps = {
  diffs: SummaryDiff[]
  onUndo?: () => Promise<void> | void
  /** Signature: the turn still runs. Rewind stands there, as on the board, but would pull the files from under it. */
  working?: boolean
  /** Opens Changes. Signature rows pass the file whose "Open diff" was pressed. */
  onReview?: (file?: string) => void
  /** Signature: which files show what changed under their row. The timeline keeps it while the row is off screen. */
  open?: (file: string) => boolean
  onOpenChange?: (file: string, open: boolean) => void
  onSizeChange?: () => void
}

/** The Edited-files card at the end of a turn. Legacy markup below, Signature markup in `SignatureDiffSummaryRow`. */
export function TimelineDiffSummaryRow(props: DiffSummaryRowProps) {
  const vxs = useSignatureAppearance()
  return (
    <Show when={vxs()} fallback={<LegacyDiffSummaryRow {...props} />}>
      <SignatureDiffSummaryRow {...props} />
    </Show>
  )
}

const MINUS = "\u2212"
const maxSignatureFiles = 3

function SignatureDiffSummaryRow(props: DiffSummaryRowProps) {
  const files = createMemo(() =>
    props.diffs.map((diff) => ({
      file: diff.file,
      additions: diff.additions ?? 0,
      deletions: diff.deletions ?? 0,
      edits: [diff],
    })),
  )
  return <EditedFilesCard {...props} files={files()} />
}

type EditedFiles = {
  file: string
  additions?: number
  deletions?: number
  edits: readonly { file: string; patch?: string; content?: string; errors?: Diagnostic[] }[]
}

/**
 * FRAME 6.5. Two files or more: an outline card with a 36 px header and 32 px file rows. One file: its row alone, 36 px
 * tall, with Rewind and Review once the pointer or the keyboard is on it. Pressing a file's name opens what changed
 * under it; "Open diff" opens Changes on the file.
 */
export function EditedFilesCard(
  props: Omit<DiffSummaryRowProps, "diffs"> & {
    files: readonly EditedFiles[]
    /** What a file offers besides its diff: a way to its artifact. It lies over the row's icon. */
    extra?: (file: string) => JSX.Element
    /** The parts the card stands for, as every timeline row names its own. */
    partIDs?: readonly string[]
  },
) {
  const [state, setState] = createStore({ showAll: false })
  const total = (key: "additions" | "deletions") =>
    props.files.some((file) => file[key] === undefined)
      ? undefined
      : props.files.reduce((sum, file) => sum + (file[key] ?? 0), 0)
  const alone = () => props.files.length === 1
  const overflow = createMemo(() => Math.max(0, props.files.length - maxSignatureFiles))
  const visible = createMemo(() => (state.showAll ? props.files : props.files.slice(0, maxSignatureFiles)))
  const title = createMemo(() => `Edited ${props.files.length} ${alone() ? "file" : "files"}`)
  const isOpen = (file: string) => props.open?.(file) === true
  // A row that waits for its files to draw is told when there are none to wait for.
  onMount(() => {
    if (!visible().some((file) => isOpen(file.file))) props.onSizeChange?.()
  })
  createEffect(
    on(
      [
        () => state.showAll,
        () =>
          visible()
            .map((file) => isOpen(file.file))
            .join(),
      ],
      () => props.onSizeChange?.(),
      {
        defer: true,
      },
    ),
  )

  return (
    <section
      aria-label={title()}
      data-component="vxs-edited-card"
      data-alone={alone() ? "" : undefined}
      data-timeline-part-ids={props.partIDs?.join(",")}
    >
      <Show when={!alone()}>
        <header data-slot="vxs-edited-head">
          <span data-slot="vxs-edited-title">{title()}</span>
          <EditedCounts additions={total("additions")} deletions={total("deletions")} />
          <span data-slot="vxs-spacer" />
          <EditedActions {...props} />
        </header>
      </Show>
      <For each={visible().map((file) => file.file)}>
        {(name) => {
          const file = createMemo(() => props.files.find((item) => item.file === name))
          const shown = () => (file()?.edits ?? []).filter((edit) => edit.patch || edit.content || edit.errors?.length)
          return (
            <>
              <div data-slot="vxs-edited-row">
                {props.extra?.(name)}
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                  data-slot="vxs-edited-file"
                >
                  <path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z" />
                  <path d="M13.5 3.5v5h5" />
                </svg>
                <button
                  type="button"
                  data-slot="vxs-edited-path"
                  title={name}
                  aria-expanded={isOpen(name)}
                  disabled={shown().length === 0}
                  onClick={() => props.onOpenChange?.(name, !isOpen(name))}
                >
                  <Show when={name.includes("/")}>
                    <span data-slot="vxs-edited-dir">{getDirectory(name)}</span>
                  </Show>
                  <span data-slot="vxs-edited-name">{getFilename(name)}</span>
                </button>
                <Show when={alone()}>
                  <div data-slot="vxs-edited-actions">
                    <EditedActions {...props} alone />
                  </div>
                </Show>
                <EditedCounts additions={file()?.additions} deletions={file()?.deletions} />
                <Show when={props.onReview}>
                  <button
                    type="button"
                    data-slot="vxs-edited-open"
                    aria-label={`Open diff for ${name}`}
                    onClick={() => props.onReview?.(name)}
                  >
                    Open diff {"\u203A"}
                  </button>
                </Show>
              </div>
              <Show when={isOpen(name) && shown().length > 0}>
                <div data-slot="vxs-edited-body">
                  <Index each={shown()}>{(edit) => <EditedBody {...edit()} onRendered={props.onSizeChange} />}</Index>
                </div>
              </Show>
            </>
          )
        }}
      </For>
      <Show when={overflow() > 0 || state.showAll}>
        <button type="button" data-slot="vxs-edited-more" onClick={() => setState("showAll", !state.showAll)}>
          {state.showAll ? "Show fewer files" : `Show ${overflow()} more ${overflow() === 1 ? "file" : "files"}`}
        </button>
      </Show>
    </section>
  )
}

function EditedActions(props: Pick<DiffSummaryRowProps, "onUndo" | "onReview" | "working"> & { alone?: boolean }) {
  return (
    <>
      <Show when={props.onUndo}>
        <button
          type="button"
          data-slot="vxs-edited-rewind"
          title={
            props.working
              ? "Rewind is ready once this turn has ended"
              : "Rewind to before this message, with every change made since"
          }
          aria-disabled={props.working ? "true" : undefined}
          onClick={() => {
            if (!props.working) void props.onUndo?.()
          }}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M4.5 9.5h9a5 5 0 0 1 0 10H9" />
            <path d="M8 6L4.5 9.5 8 13" />
          </svg>
          Rewind
        </button>
      </Show>
      <Show when={props.onReview}>
        <button
          type="button"
          data-slot="vxs-edited-review"
          title={props.alone ? "Open this file in Changes" : "Open these files in Changes"}
          onClick={() => props.onReview?.()}
        >
          Review
        </button>
      </Show>
    </>
  )
}

function EditedCounts(props: { additions?: number; deletions?: number }) {
  return (
    <Show when={props.additions !== undefined && props.deletions !== undefined}>
      <span data-slot="vxs-edited-counts">
        <span data-kind="add">+{props.additions?.toLocaleString()}</span>
        <span data-kind="del">
          {MINUS}
          {props.deletions?.toLocaleString()}
        </span>
      </span>
    </Show>
  )
}

function EditedBody(props: EditedFiles["edits"][number] & { onRendered?: () => void }) {
  const fileComponent = useFileComponent()
  const diff = createMemo(() => (props.patch ? resolveFileDiff({ file: props.file, patch: props.patch }) : undefined))
  // The viewer draws itself anew for a new object, and a growing card merges its edits again.
  const written = createMemo(() => ({ name: props.file, contents: props.content ?? "" }), undefined, {
    equals: (a, b) => a.name === b.name && a.contents === b.contents,
  })
  return (
    <>
      <Show
        when={diff()}
        fallback={
          <Show when={props.content}>
            <Dynamic
              component={fileComponent}
              mode="text"
              file={written()}
              overflow="scroll"
              onRendered={props.onRendered}
            />
          </Show>
        }
      >
        {(fileDiff) => (
          <Dynamic
            component={fileComponent}
            mode="diff"
            virtualize={false}
            fileDiff={fileDiff()}
            hunkSeparators={fileDiff().isPartial ? "simple" : "line-info-basic"}
            onRendered={props.onRendered}
          />
        )}
      </Show>
      <DiagnosticsDisplay diagnostics={props.errors ?? []} />
    </>
  )
}

function LegacyDiffSummaryRow(props: DiffSummaryRowProps) {
  const maxFiles = 3
  const [state, setState] = createStore({
    showAll: false,
    expanded: [] as string[],
  })
  const showAll = () => state.showAll
  const expanded = () => state.expanded
  const additions = createMemo(() => props.diffs.reduce((total, diff) => total + (diff.additions ?? 0), 0))
  const deletions = createMemo(() => props.diffs.reduce((total, diff) => total + (diff.deletions ?? 0), 0))
  const overflow = createMemo(() => Math.max(0, props.diffs.length - maxFiles))
  const visible = createMemo(() => (showAll() ? props.diffs : props.diffs.slice(0, maxFiles)))

  return (
    <section
      data-slot="session-turn-diffs"
      data-component="session-turn-diffs-group"
      data-show-all={showAll() || undefined}
      class="relative overflow-hidden rounded-2xl border border-[#9374ec]/[0.18] bg-[#202024] shadow-[0_18px_54px_rgba(0,0,0,0.28)]"
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 left-0 z-10 w-[2px] bg-gradient-to-b from-[#9374ec]/70 via-[#9374ec]/25 to-transparent"
      />
      <header class="flex items-center gap-3.5 border-b border-[color:var(--vx-line)] px-4 py-3.5">
        <div class="grid size-9 shrink-0 place-items-center rounded-xl border border-[#9374ec]/25 bg-[#9374ec]/[0.13] text-[#c4a6ff]">
          <svg viewBox="0 0 24 24" class="size-[18px]" aria-hidden="true">
            <path
              d="M8 3.75h7.5l3 3v12.5A1.75 1.75 0 0 1 16.75 21h-9.5a1.75 1.75 0 0 1-1.75-1.75V5.5A1.75 1.75 0 0 1 7.25 3.75H8Zm7 0v3.5h3.5M9 12h6m-3-3v6"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </div>
        <div class="min-w-0 flex-1">
          <div class="truncate text-[13.5px] font-semibold tracking-[-0.01em] text-white/90">
            Edited {props.diffs.length} {props.diffs.length === 1 ? "file" : "files"}
          </div>
          <div class="mt-1.5 flex items-center gap-1.5">
            <span class="rounded-md border border-[#65c78e]/25 bg-[#65c78e]/10 px-1.5 py-px font-mono text-[11.5px] font-semibold text-[#7dd8a2]">
              +{additions().toLocaleString()}
            </span>
            <span class="rounded-md border border-[#e6787d]/25 bg-[#e6787d]/10 px-1.5 py-px font-mono text-[11.5px] font-semibold text-[#f2989e]">
              -{deletions().toLocaleString()}
            </span>
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={props.onUndo}>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium text-white/60 transition hover:bg-white/[0.06] hover:text-white"
              onClick={() => void props.onUndo?.()}
            >
              <svg viewBox="0 0 16 16" class="size-3.5" aria-hidden="true">
                <path
                  d="M6.25 4 2.5 7.5 6.25 11M3 7.5h6.25a4 4 0 0 1 0 8"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.35"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              Rewind
            </button>
          </Show>
          <Show when={props.onReview}>
            <button
              type="button"
              class="h-8 rounded-lg border border-[#9374ec]/35 bg-[#9374ec]/[0.14] px-3.5 text-[12.5px] font-semibold text-[#d9cbff] transition hover:border-[#9374ec]/60 hover:bg-[#9374ec]/[0.22] hover:text-white"
              onClick={() => props.onReview?.()}
            >
              Review
            </button>
          </Show>
        </div>
      </header>
      <div data-component="session-turn-diffs-content" class="bg-[#1b1b1e]">
        <Accordion
          multiple
          style={{ "--sticky-accordion-offset": "44px" }}
          value={expanded()}
          onChange={(value) => setState("expanded", Array.isArray(value) ? value : value ? [value] : [])}
        >
          <For each={visible()}>
            {(diff) => {
              const opened = createMemo(() => expanded().includes(diff.file))

              return (
                <Accordion.Item value={diff.file}>
                  <StickyAccordionHeader>
                    <Accordion.Trigger>
                      <div
                        data-slot="session-turn-diff-trigger"
                        class="min-h-12 px-4 transition-colors hover:bg-white/[0.04]"
                      >
                        <span data-slot="session-turn-diff-path">
                          <Show when={diff.file.includes("/")}>
                            <span data-slot="session-turn-diff-directory">{`\u202A${getDirectory(diff.file)}\u202C`}</span>
                          </Show>
                          <span data-slot="session-turn-diff-filename">{getFilename(diff.file)}</span>
                        </span>
                        <div data-slot="session-turn-diff-meta">
                          <span data-slot="session-turn-diff-changes" class="flex items-center gap-1.5">
                            <span class="font-mono text-[11.5px] font-medium text-[#7dd8a2]">
                              +{diff.additions ?? 0}
                            </span>
                            <span class="font-mono text-[11.5px] font-medium text-[#f2989e]">
                              -{diff.deletions ?? 0}
                            </span>
                          </span>
                          <span data-slot="session-turn-diff-chevron">
                            <Icon name="chevron-down" size="small" />
                          </span>
                        </div>
                      </div>
                    </Accordion.Trigger>
                  </StickyAccordionHeader>
                  <Accordion.Content>
                    <Show when={opened()}>
                      <TimelineDiffView diff={diff} />
                    </Show>
                  </Accordion.Content>
                </Accordion.Item>
              )
            }}
          </For>
        </Accordion>
        <Show when={overflow() > 0 || showAll()}>
          <button
            type="button"
            data-slot="session-turn-diffs-more"
            class="flex h-12 w-full items-center gap-2 border-t border-[color:var(--vx-line)] px-5 text-left text-sm font-medium text-white/82 transition hover:bg-white/[0.045] hover:text-white"
            onClick={() => setState("showAll", !showAll())}
          >
            {showAll() ? "Show fewer files" : `Show ${overflow()} more ${overflow() === 1 ? "file" : "files"}`}
            <svg
              viewBox="0 0 16 16"
              class="size-4 transition"
              classList={{ "rotate-180": showAll() }}
              aria-hidden="true"
            >
              <path
                d="m4 6 4 4 4-4"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
        </Show>
      </div>
    </section>
  )
}

function TimelineDiffView(props: { diff: SummaryDiff }) {
  const fileComponent = useFileComponent()
  const view = normalize(props.diff)

  return (
    <div data-slot="session-turn-diff-view" data-scrollable>
      <Dynamic component={fileComponent} mode="diff" virtualize={false} fileDiff={view.fileDiff} />
    </div>
  )
}
