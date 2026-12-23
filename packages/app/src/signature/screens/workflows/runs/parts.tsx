// Small pieces the coordinated runs drawer and the agent launcher share: radio rows and segments the board draws, the
// switch, the state glyphs and the model chip.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js"
import { ModelSelectorPopoverV2, type ModelSelectorModelState } from "@/components/dialog-select-model"
import { useModels } from "@/context/models"
import { useFrameContext } from "../../../frame/frame-context"
import type { Tone } from "./model"

const [kept, setKept] = createSignal("")

/**
 * What went wrong, for the drawer and the launcher. NewLayout reloads the workspaces every 1.5 s and empties its error
 * first, so what the person's own action answered is kept here until they act again.
 */
export function useWorkspaceError() {
  const workspaces = useFrameContext().bridge.workspaces
  const clear = () => {
    setKept("")
    workspaces.clearError()
  }
  return {
    text: () => workspaces.error() || kept(),
    clear,
    during: async (action: () => Promise<void>) => {
      clear()
      await action()
      setKept(workspaces.error())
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
    document
      .querySelector<HTMLElement>('[data-vxs-part="sidebar-verbs"] [aria-haspopup]')
      ?.focus({ preventScroll: true })
  })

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
  const stop = (item: Choice<T>) =>
    props.items.some((entry) => entry.id === props.value) ? item.id === props.value : item === props.items[0]
  return (
    <div
      role="radiogroup"
      aria-label={props.label}
      data-part={props.look}
      data-strong={props.strong ? "" : undefined}
      data-fill={props.fill ? "" : undefined}
      onKeyDown={radioKeys(true)}
    >
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            role="radio"
            aria-checked={item.id === props.value}
            aria-disabled={item.off || undefined}
            tabIndex={stop(item) ? 0 : -1}
            title={item.title}
            onClick={() => props.onChange(item.id)}
          >
            {item.label}
          </button>
        )}
      </For>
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
