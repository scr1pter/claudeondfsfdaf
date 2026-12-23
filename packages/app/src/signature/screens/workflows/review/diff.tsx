// The two ways a review draws a diff: files beside one file's changes with a tick for each (the review sheet and the
// selective review), and everything in one read-only column (Main and Side-by-side).
import { createMemo, createSignal, createUniqueId, For, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import type { ReviewDiffRow } from "@/utils/unified-diff"
import { ApprovedGlyph, CheckGlyph, FileGlyph } from "./glyphs"
import { approvalOf, reviewFiles, type Changes, type ReviewFile, type ReviewPart } from "./model"

export function DiffStat(props: { added: number; removed: number }) {
  return (
    <span class="vxs-rv-stat">
      <span data-tone="add">+{props.added}</span>
      <span data-tone="del">−{props.removed}</span>
    </span>
  )
}

function Row(props: { row: ReviewDiffRow }) {
  const side = (text: string | undefined, tone: "add" | "del") =>
    text === undefined ? "empty" : props.row.kind === "context" ? "context" : tone
  const sign = { add: "+", del: "−", context: " ", empty: "" }
  const before = () => side(props.row.oldText, "del")
  const after = () => side(props.row.newText, "add")
  return (
    <div class="vxs-rv-row">
      <span class="vxs-rv-num" data-tone={before()}>
        {props.row.oldLine ?? ""}
      </span>
      <span class="vxs-rv-code" data-tone={before()} data-side="before">
        <span aria-hidden="true">{sign[before()]}</span>
        {props.row.oldText ?? ""}
      </span>
      <span class="vxs-rv-num" data-tone={after()}>
        {props.row.newLine ?? ""}
      </span>
      <span class="vxs-rv-code" data-tone={after()}>
        <span aria-hidden="true">{sign[after()]}</span>
        {props.row.newText ?? ""}
      </span>
    </div>
  )
}

function Rows(props: { part: ReviewPart }) {
  const language = useLanguage()
  return (
    <>
      <div class="vxs-rv-sides">
        <div>{language.t("vxs.review.before")}</div>
        <div>{language.t("vxs.review.after")}</div>
      </div>
      <For each={props.part.rows}>{(row) => <Row row={row} />}</For>
    </>
  )
}

/** A rename or a new file mode, which no hunk shows. */
function About(props: { file: ReviewFile }) {
  const language = useLanguage()
  return (
    <Show when={props.file.renamedFrom || props.file.mode}>
      <div class="vxs-rv-about">
        <Show when={props.file.renamedFrom}>
          {(path) => <div>{language.t("vxs.review.renamed", { path: path() })}</div>}
        </Show>
        <Show when={props.file.mode}>{(mode) => <div>{language.t("vxs.review.mode", mode())}</div>}</Show>
        <Show when={!props.file.whole}>
          <div>{language.t("vxs.review.withAny")}</div>
        </Show>
      </div>
    </Show>
  )
}

/** In place of the changes of a file that has none to draw. */
function NoRows(props: { file: ReviewFile }) {
  const language = useLanguage()
  return (
    <Show when={!(props.file.renamedFrom || props.file.mode) || props.file.binary}>
      <div class="vxs-rv-binary">{language.t(props.file.unseen ? "vxs.review.unseen" : "vxs.review.binary")}</div>
    </Show>
  )
}

export function SelectiveDiff(props: {
  files: ReviewFile[]
  approved: ReadonlySet<string>
  onToggle: (key: string) => void
  locked: boolean
}) {
  const language = useLanguage()
  const [picked, setPicked] = createSignal("")
  const file = createMemo(() => props.files.find((item) => item.path === picked()) ?? props.files[0])
  const filesLabel = () =>
    language.t(props.files.length === 1 ? "vxs.review.fileOne" : "vxs.review.fileMany", { count: props.files.length })
  const mark = (item: ReviewFile) => approvalOf(item, props.approved)

  const Approve = (approve: { value: string; whole?: boolean }) => (
    <button
      type="button"
      role="checkbox"
      class="vxs-rv-approve"
      aria-checked={props.approved.has(approve.value)}
      aria-disabled={props.locked || undefined}
      onClick={() => !props.locked && props.onToggle(approve.value)}
    >
      <span class="vxs-rv-box" aria-hidden="true">
        <Show when={props.approved.has(approve.value)}>
          <CheckGlyph />
        </Show>
      </span>
      {language.t(approve.whole ? "vxs.review.approveFile" : "vxs.review.approve")}
    </button>
  )

  return (
    <div class="vxs-rv-split">
      <div class="vxs-rv-files">
        <div class="vxs-rv-files-label">{filesLabel()}</div>
        <For each={props.files}>
          {(item) => (
            <button
              type="button"
              class="vxs-rv-file"
              title={item.path}
              aria-current={item === file() ? "true" : "false"}
              aria-label={`${item.name}, +${item.added} −${item.removed}, ${language.t(`vxs.review.mark.${mark(item)}`)}`}
              onClick={() => setPicked(item.path)}
            >
              <FileGlyph />
              <span class="vxs-rv-file-name">{item.name}</span>
              <DiffStat added={item.added} removed={item.removed} />
              <span class="vxs-rv-mark" data-mark={mark(item)} aria-hidden="true">
                <Show when={mark(item) === "approved"} fallback={<span />}>
                  <ApprovedGlyph size={12} />
                </Show>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={file()} keyed>
        {(shown) => (
          <div class="vxs-rv-pane">
            <div class="vxs-rv-path">
              <span title={shown.path}>
                <span>{shown.dir}</span>
                <span>{shown.name}</span>
              </span>
              <DiffStat added={shown.added} removed={shown.removed} />
            </div>
            <div
              class="vxs-rv-changes"
              role="group"
              tabIndex={0}
              aria-label={language.t("vxs.review.changesOf", { file: shown.name })}
            >
              <Show when={shown.whole}>
                <div class="vxs-rv-hunk">
                  <code>{language.t(shown.preview ? "vxs.review.preview" : "vxs.review.wholeFile")}</code>
                  <Approve value={shown.keys[0]!} whole />
                </div>
              </Show>
              <About file={shown} />
              <Show when={shown.parts.length} fallback={<NoRows file={shown} />}>
                <For each={shown.parts}>
                  {(part) => (
                    <>
                      <Show when={part.header}>
                        <div class="vxs-rv-hunk">
                          <code title={part.header}>{part.header}</code>
                          <Show when={part.key}>{(key) => <Approve value={key()} />}</Show>
                        </div>
                      </Show>
                      <Rows part={part} />
                    </>
                  )}
                </For>
              </Show>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}

export function ReadOnlyDiff(props: { changes: Changes; label: string }) {
  const language = useLanguage()
  const id = createUniqueId()
  const files = createMemo(() => reviewFiles(props.changes))
  return (
    <section class="vxs-rv-card vxs-rv-readonly" aria-labelledby={id}>
      <div class="vxs-rv-readonly-head">
        <h3 id={id}>{props.label}</h3>
        <p>{language.t("vxs.review.readOnly")}</p>
      </div>
      <Show when={files().length} fallback={<Nothing>{language.t("vxs.review.noDiff")}</Nothing>}>
        <div class="vxs-rv-column" role="group" tabIndex={0} aria-label={props.label}>
          <For each={files()}>
            {(file) => (
              <>
                <div class="vxs-rv-column-file">
                  <span title={file.path}>{file.path}</span>
                  <DiffStat added={file.added} removed={file.removed} />
                </div>
                <About file={file} />
                <Show when={file.parts.length} fallback={<NoRows file={file} />}>
                  <For each={file.parts}>
                    {(part) => (
                      <>
                        <div class="vxs-rv-hunk" data-read-only="">
                          <code title={part.header}>
                            {part.header || language.t(file.preview ? "vxs.review.preview" : "vxs.review.wholeFile")}
                          </code>
                        </div>
                        <Rows part={part} />
                      </>
                    )}
                  </For>
                </Show>
              </>
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

export const Nothing = (props: { children: JSX.Element; card?: boolean; role?: "status" | "alert" }) => (
  <div class="vxs-rv-nothing" classList={{ "vxs-rv-card": props.card }} role={props.role}>
    {props.children}
  </div>
)
