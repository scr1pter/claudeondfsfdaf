// Small pieces the coordinated runs drawer and the agent launcher share: radio rows and segments the board draws, the
// switch, the state glyphs and the model chip.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createSignal, For, Match, onCleanup, Show, Switch, type Accessor, type JSX } from "solid-js"
import { ModelSelectorPopoverV2, type ModelSelectorModelState } from "@/components/dialog-select-model"
import { useModels } from "@/context/models"
import { useFrameContext } from "../../../frame/frame-context"
import type { Tone } from "./model"

const MORE = '[data-vxs-part="sidebar-verbs"] [aria-haspopup]'

/** Failures by what they are about: a run's id, or "launcher". */
const [kept, setKept] = createSignal<Record<string, string>>({})

export const forgetErrors = () => setKept({})

/**
 * What went wrong with `about`, for the drawer and the launcher. NewLayout has one error for everything and empties it
 * at each reload, every 1.5 s. So what the person's own action answered is taken over here, kept with its run, and shown
 * there only, until they act on it again.
 */
export function useWorkspaceError(about: () => string | undefined) {
  const workspaces = useFrameContext().bridge.workspaces
  const forget = (id: string | undefined) => {
    if (id) setKept((all) => ({ ...all, [id]: "" }))
    workspaces.clearError()
  }
  return {
    text: () => workspaces.error() || kept()[about() ?? ""],
    clear: () => forget(about()),
    /** The action can also answer with why it did nothing. */
    during: async (action: () => Promise<string | void>) => {
      const id = about()
      forget(id)
      const answer = await action()
      const text = answer || workspaces.error()
      forget(id)
      if (id && text) setKept((all) => ({ ...all, [id]: text }))
    },
  }
}

export type RunAction = "resume" | "discard" | "merge"

const [acting, setActing] = createSignal<Record<string, RunAction | undefined>>({})

/** What the desktop is still doing to a run. Kept by run, so neither another run nor a closed drawer forgets it. */
export function useRunAction(id: () => string) {
  const error = useWorkspaceError(id)
  return {
    now: () => acting()[id()],
    act: async (name: RunAction | "stop", action: (id: string) => Promise<string | void>) => {
      const run = id()
      if (acting()[run]) return
      if (name === "stop") return error.during(() => action(run))
      setActing((all) => ({ ...all, [run]: name }))
      await error.during(() => action(run)).finally(() => setActing((all) => ({ ...all, [run]: undefined })))
    },
  }
}

/**
 * After one of these overlays closed: when nothing else took the keyboard, it goes to More, where the drawer was opened
 * from. The menu row that was pressed there is gone by now, and so is the drawer when it opened the launcher.
 */
export const focusMore = () =>
  setTimeout(() => {
    if (document.activeElement !== document.body) return
    document.querySelector<HTMLElement>(MORE)?.focus({ preventScroll: true })
  })

/**
 * The More menu gives the keyboard back to its button when its closing animation ends, which can be after the overlay
 * opened from it took the focus. The overlay's modal page would then have its focus behind it, so it is taken back.
 */
export function useKeepFocus(panel: () => HTMLElement | undefined) {
  let last: HTMLElement | undefined
  const listen = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (panel()?.contains(target)) {
      last = target
      return
    }
    if (!target.matches(MORE)) return
    const back = last?.isConnected ? last : panel()
    back?.focus({ preventScroll: true })
  }
  document.addEventListener("focusin", listen)
  onCleanup(() => document.removeEventListener("focusin", listen))
}

const STEP: Record<string, number | undefined> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** Arrow keys, Home and End in a radio group. `select` also picks the radio they land on. */
export const radioKeys = (select: boolean) => (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
  const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)')]
  const at = radios.findIndex((radio) => radio === event.target)
  if (at < 0) return
  const step = STEP[event.key]
  const next =
    event.key === "Home"
      ? radios[0]
      : event.key === "End"
        ? radios.at(-1)
        : step && radios[(at + step + radios.length) % radios.length]
  if (!next) return
  event.preventDefault()
  next.focus()
  if (select) next.click()
}

export type Choice<T extends string> = { id: T; label: string; title?: string; off?: boolean }

/**
 * A list whose rows live as long as their id. The reload every 1.5 s hands over new records, and a row drawn again for
 * each of them would drop the keyboard.
 */
export function Keyed<T extends { id: string }>(props: {
  each: readonly T[]
  fallback?: JSX.Element
  children: (item: Accessor<T>, index: Accessor<number>) => JSX.Element
}) {
  return (
    <For each={props.each.map((item) => item.id)} fallback={props.fallback}>
      {(id, index) => (
        <Show when={props.each.find((item) => item.id === id)}>{(item) => props.children(item, index)}</Show>
      )}
    </For>
  )
}

/** A radio group drawn as segments or as chips. An `off` choice can be pressed (the caller says why it is off). */
export function Choices<T extends string>(props: {
  look: "segments" | "chips"
  label: string
  items: readonly Choice<T>[]
  value: T | undefined
  onChange: (value: T) => void
  strong?: boolean
  fill?: boolean
}) {
  const stop = (id: T, index: number) =>
    props.items.some((entry) => entry.id === props.value) ? id === props.value : index === 0
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      data-part={props.look}
      data-strong={props.strong ? "" : undefined}
      data-fill={props.fill ? "" : undefined}
      onKeyDown={radioKeys(true)}
    >
      <Keyed each={props.items}>
        {(item, index) => (
          <button
            type="button"
            role="radio"
            aria-checked={item().id === props.value}
            aria-disabled={item().off || undefined}
            tabIndex={stop(item().id, index()) ? 0 : -1}
            title={item().title}
            onClick={() => props.onChange(item().id)}
          >
            {item().label}
          </button>
        )}
      </Keyed>
    </div>
  )
}

export const RadioMark = (props: { on: boolean }) => (
  <span data-part="radio" data-on={props.on ? "" : undefined} aria-hidden="true" />
)

export function RunSwitch(props: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      data-part="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange()}
    >
      <span data-part="track" aria-hidden="true" />
      <span data-part="thumb" aria-hidden="true" />
    </button>
  )
}

const FailedMark = () => (
  <>
    <circle cx="6" cy="6" r="5.5" fill="currentColor" fill-opacity="0.18" />
    <path
      d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
    />
  </>
)

export const FailedGlyph = (props: { size: number }) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12">
    <FailedMark />
  </svg>
)

export const NeedsGlyph = (props: { size: number }) => (
  <svg width={props.size} height={props.size} viewBox="0 0 12 12">
    <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
  </svg>
)

/** A run's state, 12 px. */
export function RunGlyph(props: { tone: Tone }) {
  return (
    <span data-part="state" data-tone={props.tone} aria-hidden="true">
      <Switch>
        <Match when={props.tone === "running"}>
          <svg width="12" height="12" viewBox="0 0 12 12">
            <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.3" />
            <g data-part="orbit">
              <circle cx="6" cy="1.75" r="1.5" fill="currentColor" />
            </g>
          </svg>
        </Match>
        <Match when={props.tone === "needs"}>
          <NeedsGlyph size={12} />
        </Match>
        <Match when={props.tone === "failed"}>
          <FailedGlyph size={12} />
        </Match>
        <Match when={props.tone === "ready"}>
          <svg width="12" height="12" viewBox="0 0 12 12">
            <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" stroke-width="1.5" />
            <path
              d="M3.9 6.1l1.4 1.4 2.8-2.9"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </Match>
        <Match when={props.tone === "quiet"}>
          <svg width="12" height="12" viewBox="0 0 12 12">
            <rect x="3" y="3" width="6" height="6" rx="1.25" fill="currentColor" />
          </svg>
        </Match>
      </Switch>
    </span>
  )
}

/**
 * The launcher's own model. A pick is also remembered as used last: NewLayout puts the launcher back on the last used
 * model whenever its choice changes, so a pick it does not find there would be undone at once.
 */
export function useLauncherModel(): ModelSelectorModelState {
  const ctx = useFrameContext()
  const models = useModels()
  const model = () => ctx.bridge.launcher.model
  return {
    list: () => model().list(),
    visible: (key) => model().visible(key),
    current: () => model().current(),
    set: (key, options) => {
      if (key && options?.recent) models.recent.push(key)
      model().set(key, options)
    },
  }
}

/** The model chip of the launcher. `host` is an installed agent's own list: fixed, with "Model:" before the name. */
export function LauncherModel(props: {
  model: ModelSelectorModelState
  name: string
  label: string
  title: string
  mount: HTMLElement | undefined
  /** Set for an installed agent: the quiet word before the name. */
  host?: JSX.Element
}) {
  return (
    <ModelSelectorPopoverV2
      model={props.model}
      fixedCatalog={Boolean(props.host)}
      portalMount={props.mount}
      triggerAs="button"
      triggerProps={{
        type: "button",
        "data-part": "chip",
        "data-host": props.host ? "" : undefined,
        "aria-label": props.label,
        title: props.title,
      }}
    >
      <Show
        when={props.host}
        fallback={
          <span data-part="chip-glyph" aria-hidden="true">
            <VxsIcon name="generic-provider" size={14} />
          </span>
        }
      >
        <span data-part="chip-word">{props.host}</span>
      </Show>
      <span data-part="chip-name">{props.name}</span>
      <span data-part="chevron" aria-hidden="true">
        <VxsIcon name="chevron-down" size={12} />
      </span>
    </ModelSelectorPopoverV2>
  )
}
