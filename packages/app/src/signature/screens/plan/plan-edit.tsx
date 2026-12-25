// The plan's steps while the person edits them: words in fields, files added and removed, and an order changed by
// dragging a step's handle or by the arrow keys on it.
import { getFilename } from "@vectordevai/core/util/path"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { CrossGlyph, HandleGlyph, TrashGlyph } from "./plan-glyphs"
import { dragPlace } from "./plan-model"
import { FileChip } from "./plan-step"
import type { PlanDrafts } from "./use-plan-drafts"

const EDGE = 40

export function PlanEdit(props: { drafts: PlanDrafts; scroller: () => HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const [moved, setMoved] = createSignal("")
  const [dragging, setDragging] = createSignal<string>()
  let list: HTMLOListElement | undefined
  let stop: (() => void) | undefined
  onCleanup(() => stop?.())

  const steps = () => props.drafts.editing()?.steps ?? []
  const place = (id: string) => steps().findIndex((step) => step.id === id)
  const row = (id: string) => list?.querySelector<HTMLElement>(`[data-step="${CSS.escape(id)}"]`)
  const handle = (id: string) => row(id)?.querySelector<HTMLElement>('[data-slot="handle"]')
  const say = (from: number, to: number) => setMoved(ctx.t("vxs.plan.edit.moved", { step: from + 1, place: to + 1 }))

  // Moving a row in the page takes the focus from it, so the handle gets it back.
  const move = (id: string, to: number) => {
    const from = place(id)
    const next = Math.max(0, Math.min(to, steps().length - 1))
    if (from < 0 || from === next) return
    props.drafts.move(from, next)
    handle(id)?.focus({ preventScroll: true })
  }

  const step = (id: string, by: number) => {
    const from = place(id)
    move(id, from + by)
    if (place(id) !== from) say(from, place(id))
    row(id)?.scrollIntoView({ block: "nearest" })
  }

  const drag = (id: string, event: PointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    stop?.()
    handle(id)?.focus({ preventScroll: true })
    const from = place(id)
    const pointer = { y: event.clientY, frame: 0 }
    const follow = () => {
      const middles = steps().map((item) => {
        const box = row(item.id)?.getBoundingClientRect()
        return box ? box.top + box.height / 2 : 0
      })
      move(id, dragPlace(middles, place(id), pointer.y))
    }
    // Near an edge the list scrolls under a pointer that holds still.
    const scroll = () => {
      pointer.frame = requestAnimationFrame(scroll)
      const box = props.scroller()?.getBoundingClientRect()
      if (!box) return
      const by = pointer.y < box.top + EDGE ? -8 : pointer.y > box.bottom - EDGE ? 8 : 0
      if (!by) return
      props.scroller()?.scrollBy({ top: by, behavior: "instant" })
      follow()
    }
    const events = new AbortController()
    stop = () => {
      events.abort()
      cancelAnimationFrame(pointer.frame)
      setDragging(undefined)
      stop = undefined
    }
    const end = (keep: boolean) => {
      if (!keep) move(id, from)
      stop?.()
      if (place(id) !== from) say(from, place(id))
    }
    const mine = (run: (next: PointerEvent) => void) => (next: PointerEvent) => {
      if (next.pointerId === event.pointerId) run(next)
    }
    window.addEventListener(
      "pointermove",
      mine((next) => {
        pointer.y = next.clientY
        follow()
      }),
      { signal: events.signal },
    )
    window.addEventListener(
      "pointerup",
      mine(() => end(true)),
      { signal: events.signal },
    )
    window.addEventListener(
      "pointercancel",
      mine(() => end(false)),
      { signal: events.signal },
    )
    // Escape gives the drag up, and nothing around the plan hears it.
    window.addEventListener(
      "keydown",
      (next) => {
        if (next.key !== "Escape") return
        next.preventDefault()
        next.stopImmediatePropagation()
        end(false)
      },
      { capture: true, signal: events.signal },
    )
    setDragging(id)
    pointer.frame = requestAnimationFrame(scroll)
  }

  const remove = (id: string) => {
    const at = place(id)
    props.drafts.remove(id)
    const next = steps()[Math.min(at, steps().length - 1)]
    const target = next ? handle(next.id) : list?.parentElement?.querySelector<HTMLElement>('[data-slot="add-step"]')
    target?.focus()
  }

  return (
    <>
      <ol role="list" ref={list} data-slot="steps" data-editing="" aria-labelledby="vxs-plan-steps" tabIndex={-1}>
        <For each={steps().map((item) => item.id)}>
          {(id) => (
            <EditStep
              id={id}
              number={place(id) + 1}
              dragging={dragging() === id}
              drafts={props.drafts}
              onDrag={(event) => drag(id, event)}
              onStep={(by) => step(id, by)}
              onRemove={() => remove(id)}
            />
          )}
        </For>
      </ol>
      <VxsButton
        kind="ghost"
        data-slot="add-step"
        onClick={() => {
          const id = props.drafts.add()
          if (id) row(id)?.querySelector("input")?.select()
        }}
      >
        {ctx.t("vxs.plan.edit.addStep")}
      </VxsButton>
      <div role="status" data-slot="said">
        {moved()}
      </div>
    </>
  )
}

function EditStep(props: {
  id: string
  number: number
  dragging: boolean
  drafts: PlanDrafts
  onDrag(event: PointerEvent): void
  onStep(by: number): void
  onRemove(): void
}) {
  const ctx = useFrameContext()
  let add: HTMLButtonElement | undefined
  const step = () => props.drafts.editing()?.steps.find((item) => item.id === props.id)
  const untitled = () => props.drafts.problem()?.step === props.id
  return (
    <li
      data-component="plan-step"
      data-step={props.id}
      data-look="edit"
      data-dragging={props.dragging ? "" : undefined}
    >
      <div data-slot="lead">
        <button
          type="button"
          data-component="vxs-plan-handle"
          data-slot="handle"
          aria-label={ctx.t("vxs.plan.edit.drag", { step: props.number })}
          title={ctx.t("vxs.plan.edit.dragTip")}
          onPointerDown={props.onDrag}
          onKeyDown={(event) => {
            const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
            if (!by || event.metaKey || event.ctrlKey || event.altKey) return
            event.preventDefault()
            props.onStep(by)
          }}
        >
          <HandleGlyph />
        </button>
      </div>
      <div data-slot="main">
        <input
          type="text"
          data-component="vxs-plan-field"
          data-slot="title-field"
          aria-label={ctx.t("vxs.plan.edit.title", { step: props.number })}
          aria-invalid={untitled() ? true : undefined}
          maxLength={SessionPlan.LIMITS.title}
          readOnly={props.drafts.saving()}
          value={step()?.title ?? ""}
          onInput={(event) => props.drafts.write(props.id, { title: event.currentTarget.value })}
        />
        <textarea
          rows={2}
          data-component="vxs-plan-field"
          data-slot="about-field"
          aria-label={ctx.t("vxs.plan.edit.description", { step: props.number })}
          maxLength={SessionPlan.LIMITS.text}
          readOnly={props.drafts.saving()}
          value={step()?.description ?? ""}
          onInput={(event) => props.drafts.write(props.id, { description: event.currentTarget.value })}
        />
        <div data-slot="files">
          <For each={step()?.files.map((file) => file.path)}>
            {(path) => (
              <span data-slot="file">
                <FileChip file={step()?.files.find((file) => file.path === path) ?? { path, isNew: false }} />
                <button
                  type="button"
                  data-component="vxs-plan-remove-file"
                  aria-label={ctx.t("vxs.plan.edit.removeFile", { file: getFilename(path) })}
                  title={ctx.t("vxs.plan.edit.removeFile", { file: getFilename(path) })}
                  onClick={() => {
                    props.drafts.removeFile(props.id, path)
                    add?.focus()
                  }}
                >
                  <CrossGlyph />
                </button>
              </span>
            )}
          </For>
          <VxsButton
            ref={(el: HTMLButtonElement) => (add = el)}
            kind="ghost"
            size={20}
            title={ctx.t("vxs.plan.edit.addFileTip")}
            aria-expanded={!!props.drafts.path(props.id)}
            onClick={() => {
              if (!props.drafts.path(props.id)) return props.drafts.openPath(props.id)
              // Still open on a path that is wrong.
              add?.closest("li")?.querySelector<HTMLElement>('[data-slot="add-file"] input')?.focus()
            }}
          >
            {ctx.t("vxs.plan.edit.addFile")}
          </VxsButton>
        </div>
        <Show when={props.drafts.path(props.id)}>
          {(path) => (
            <AddFile
              path={path()}
              onType={(text) => props.drafts.typePath(props.id, text)}
              onAdd={() => props.drafts.addPath(props.id)}
              onCancel={() => props.drafts.closePath(props.id)}
              onDone={() => add?.focus()}
            />
          )}
        </Show>
      </div>
      <div data-slot="end">
        <VxsIconButton
          label={ctx.t("vxs.plan.edit.remove", { step: props.number })}
          title={ctx.t("vxs.plan.edit.removeTip")}
          onClick={props.onRemove}
        >
          <TrashGlyph />
        </VxsIconButton>
      </div>
    </li>
  )
}

function AddFile(props: {
  path: { text: string; problem?: string }
  onType(text: string): void
  /** False when the path cannot be added; the field then stays and says why. */
  onAdd(): boolean
  onCancel(): void
  /** The field closed by key. */
  onDone(): void
}) {
  const ctx = useFrameContext()
  // Closing the field moves the rows below it up, away from under a click that has only begun.
  let pressed = false
  const press = (event: PointerEvent) => (pressed = event.type === "pointerdown")
  const events = ["pointerdown", "pointerup", "pointercancel"] as const
  onMount(() => events.forEach((name) => window.addEventListener(name, press, true)))
  onCleanup(() => events.forEach((name) => window.removeEventListener(name, press, true)))
  return (
    <div data-slot="add-file">
      <input
        type="text"
        ref={(el) => queueMicrotask(() => el.isConnected && el.focus())}
        data-component="vxs-plan-field"
        spellcheck={false}
        autocomplete="off"
        aria-label={ctx.t("vxs.plan.edit.filePath")}
        placeholder={ctx.t("vxs.plan.edit.filePath")}
        aria-invalid={props.path.problem ? true : undefined}
        value={props.path.text}
        onInput={(event) => props.onType(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return
          event.preventDefault()
          event.stopPropagation()
          if (event.key === "Enter" && !props.onAdd()) return
          if (event.key === "Escape") props.onCancel()
          props.onDone()
        }}
        onBlur={(event) => {
          // Another window took the focus: the person may still be typing.
          if (document.activeElement === event.currentTarget) return
          if (!pressed) return void props.onAdd()
          const landed = new AbortController()
          const add = () => {
            landed.abort()
            setTimeout(() => props.onAdd())
          }
          window.addEventListener("pointerup", add, { signal: landed.signal })
          window.addEventListener("pointercancel", add, { signal: landed.signal })
        }}
      />
      <Show when={props.path.problem}>
        <div role="alert" data-slot="problem">
          {props.path.problem}
        </div>
      </Show>
    </div>
  )
}
