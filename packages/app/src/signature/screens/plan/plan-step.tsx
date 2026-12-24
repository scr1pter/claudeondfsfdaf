// One step of the plan as the person reads it: its marker, words, files and sub-steps, and the one comment it can hold.
import { getFilename } from "@vectordevai/core/util/path"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { For, Index, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useFrameContext } from "../../frame/frame-context"
import { CommentGlyph, FileGlyph, OrbitGlyph, StepMark, SubstepMark } from "./plan-glyphs"
import { substepLook, type StepLook } from "./plan-model"

/** A file of a step. While the plan is edited it opens nothing. */
export function FileChip(props: { file: SessionPlan.File; onOpen?: () => void }) {
  const ctx = useFrameContext()
  return (
    <Dynamic
      component={props.onOpen ? "button" : "span"}
      type={props.onOpen ? "button" : undefined}
      data-component="vxs-plan-file"
      title={props.file.path}
      onClick={props.onOpen}
    >
      <span aria-hidden="true" data-slot="glyph">
        <FileGlyph />
      </span>
      <span data-slot="name">{getFilename(props.file.path)}</span>
      <Show when={props.file.isNew}>
        <span data-slot="new">{ctx.t("vxs.plan.file.new")}</span>
      </Show>
    </Dynamic>
  )
}

export function PlanStep(props: {
  step: SessionPlan.Step
  number: number
  look: StepLook
  reached?: number
  /** The file Vector edits now, in the step that runs. */
  editing?: string
  comment?: string
  canComment: boolean
  /** The words in the comment editor; undefined while it is closed. */
  draft?: string
  onOpenFile(path: string): void
  onOpenNote(): void
  onTypeNote(text: string): void
  onSaveNote(): void
  onCancelNote(): void
  onDeleteNote(): void
}) {
  const ctx = useFrameContext()
  const paths = () => props.step.files.map((file) => file.path)
  return (
    <li
      data-component="plan-step"
      data-step={props.step.id}
      data-look={props.look}
      aria-current={props.look === "running" ? "step" : undefined}
    >
      <div data-slot="lead">
        <StepMark
          look={props.look}
          number={props.number}
          label={ctx.t(`vxs.plan.step.${props.look}`, { step: props.number })}
        />
      </div>
      <div data-slot="main">
        <div data-slot="title">{props.step.title}</div>
        <Show when={props.step.description}>
          <div data-slot="about" title={props.step.description}>
            {props.step.description}
          </div>
        </Show>
        <Show when={props.step.files.length > 0}>
          <div data-slot="files">
            <For each={paths()}>
              {(path) => (
                <FileChip
                  file={props.step.files.find((file) => file.path === path) ?? { path, isNew: false }}
                  onOpen={() => props.onOpenFile(path)}
                />
              )}
            </For>
          </div>
        </Show>
        <Show when={props.step.substeps.length > 0}>
          <ul role="list" data-slot="substeps">
            <Index each={props.step.substeps}>
              {(item, index) => {
                const look = () => substepLook(props.look, index, props.reached)
                return (
                  <li data-look={look()} data-command={item().command ? "" : undefined}>
                    <SubstepMark look={look()} />
                    <span data-slot="text">{item().text}</span>
                  </li>
                )
              }}
            </Index>
          </ul>
        </Show>
        <Show when={props.look === "running" && props.editing}>
          {(path) => (
            <div data-slot="now" title={path()}>
              <span aria-hidden="true" data-slot="glyph">
                <OrbitGlyph size={10} />
              </span>
              {ctx.t("vxs.plan.step.editing", { file: getFilename(path()) })}
            </div>
          )}
        </Show>
        <Show when={props.comment && props.draft === undefined}>
          <div data-slot="comment">
            <span aria-hidden="true" data-slot="glyph">
              <CommentGlyph size={12} />
            </span>
            <span data-slot="text">{props.comment}</span>
            <Show when={props.canComment}>
              <span data-slot="actions">
                <VxsButton kind="ghost" size={20} onClick={props.onOpenNote}>
                  {ctx.t("vxs.plan.comment.edit")}
                </VxsButton>
                <VxsButton kind="ghost" size={20} onClick={props.onDeleteNote}>
                  {ctx.t("vxs.plan.comment.delete")}
                </VxsButton>
              </span>
            </Show>
          </div>
        </Show>
        <Show when={props.canComment && props.draft !== undefined}>
          <NoteEditor
            label={ctx.t("vxs.plan.comment.on", { step: props.number })}
            text={props.draft ?? ""}
            onType={props.onTypeNote}
            onSave={props.onSaveNote}
            onCancel={props.onCancelNote}
          />
        </Show>
      </div>
      <div data-slot="end">
        <Show when={props.comment}>
          <span
            data-slot="count"
            role="img"
            aria-label={ctx.t("vxs.plan.comment.count")}
            title={ctx.t("vxs.plan.comment.count")}
          >
            <CommentGlyph size={11} />1
          </span>
        </Show>
        <Show when={props.canComment}>
          <VxsIconButton
            data-slot="add-comment"
            label={ctx.t("vxs.plan.comment.on", { step: props.number })}
            title={ctx.t("vxs.plan.comment.add")}
            onClick={props.onOpenNote}
          >
            <CommentGlyph size={14} />
          </VxsIconButton>
        </Show>
      </div>
    </li>
  )
}

function NoteEditor(props: {
  label: string
  text: string
  onType(text: string): void
  onSave(): void
  onCancel(): void
}) {
  const ctx = useFrameContext()
  return (
    <div
      data-slot="note"
      onKeyDown={(event) => {
        if (event.isComposing) return
        const save = event.key === "Enter" && (event.metaKey || event.ctrlKey)
        if (event.key !== "Escape" && !save) return
        event.preventDefault()
        event.stopPropagation()
        if (save) return props.onSave()
        props.onCancel()
      }}
    >
      <textarea
        ref={(el) => queueMicrotask(() => el.isConnected && el.focus({ preventScroll: true }))}
        rows={2}
        maxLength={SessionPlan.LIMITS.text}
        aria-label={props.label}
        placeholder={ctx.t("vxs.plan.comment.placeholder")}
        value={props.text}
        onInput={(event) => props.onType(event.currentTarget.value)}
      />
      <div data-slot="actions">
        <VxsButton kind="ghost" size={24} onClick={props.onCancel}>
          {ctx.t("vxs.plan.comment.cancel")}
        </VxsButton>
        <VxsButton kind="tint" size={24} onClick={props.onSave}>
          {ctx.t("vxs.plan.comment.save")}
        </VxsButton>
      </div>
    </div>
  )
}

/** A step that is not written yet. */
export function PlanSkeletonStep(props: { number: number; widths: readonly [string, string] }) {
  const ctx = useFrameContext()
  return (
    <li data-component="plan-step" data-look="writing">
      <div data-slot="lead">
        <span data-slot="mark" aria-hidden="true">
          {props.number}
        </span>
      </div>
      <div data-slot="main">
        <div role="img" aria-label={ctx.t("vxs.plan.writing")} data-slot="skeleton">
          <span style={{ width: props.widths[0] }} />
          <span style={{ width: props.widths[1] }} />
        </div>
      </div>
    </li>
  )
}
