// The Signature frame's own parts inside NewLayout (build plan 1.3, seam 3): the sidebar, the overlays, the
// feeds, the toasts and the commands. NewLayout renders <SignatureFrame/> in place of WorkspaceNavigation (and of the spotlight tour) while the
// flag is on, and keeps every controller duty itself.
import { makeEventListener } from "@solid-primitives/event-listener"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { menuButton } from "@vectordevai/ui/signature/recipes/menu-button"
import { VxsToastRegion } from "@vectordevai/ui/signature/recipes/toast"
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, on, onCleanup } from "solid-js"
import { keydownCommand, useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { givenFocus } from "../composer/given-focus"
import { commands, places } from "../registry/load.glob"
import { surface } from "../screens/browser/control-store"
import { giveFocusBack } from "../settings/pages/give-focus-back"
import { SidebarUpdate } from "../sidebar/footer/update"
import { SignatureSidebar } from "../sidebar/sidebar"
import { SignatureFeeds } from "./feeds"
import { SessionTabs } from "./session-tabs"
import { useFrameContext } from "./frame-context"
import { HiddenSidebarChrome } from "./hidden-chrome"
import { MESSAGE_BOX } from "./toast-focus"
import { createToastPlace } from "./toast-place"
import { keyStays, overrideKeymap, recordedKeys, recordsKeys } from "./override-keys"
import { SignatureOverlays } from "./overlays"
import { setStageLeft, stageLeft } from "./stage-left"
import { useShellSidebar } from "./stores"
import { coverColumn, followQuestion, setWindowCovered, windowCovered } from "./window-cover"
import { useWindowMaterialAttribute } from "./window-material"

/** Registers every command file once, and lets `override` keybinds beat legacy ones (B12). */
export function useSignatureCommands() {
  const command = useCommand()
  const dialog = useDialog()
  const ctx = useFrameContext()
  const settings = useSettings()
  command.register("vector-signature", () => commands.options(ctx))

  const overrides = createMemo(() =>
    overrideKeymap(
      commands.overrides().map((def) => ({
        id: def.id,
        title: def.id,
        keybind: def.keybind,
        replaces: def.replaces,
        disabled: def.when ? !def.when(ctx) : false,
        onSelect: (source) => def.run(ctx, source),
      })),
      settings.current.keybinds,
    ),
  )
  // Capture phase on window runs before CommandProvider's document listener, so a legacy command bound to the same keys
  // (⌘⇧E prompt mode, ⌘⇧L add selection, ⌘B home) does not also fire while the shell is on.
  const onKeyDown = (event: KeyboardEvent) => {
    if (command.suspended() || dialog.active || recordsKeys(event)) return
    const target = keydownCommand(event, { palette: new Set(), keymap: overrides() })
    if (!target || target === "palette") return
    if (keyStays(event) && recordedKeys(target, settings.current.keybinds) === undefined) return
    event.preventDefault()
    event.stopImmediatePropagation()
    target.onSelect?.("keybind")
  }
  globalThis.addEventListener("keydown", onKeyDown, true)
  onCleanup(() => globalThis.removeEventListener("keydown", onKeyDown, true))
}

/** The message box, or the page of Settings, which has none. */
const SETTINGS = '[data-vxs-settings="content"]'
const FALLBACK = `[data-component="prompt-input"], ${SETTINGS}`

/**
 * Nowhere the keyboard goes back to: today's dialogs, those of the new design, where a question is an alertdialog, and
 * a menu, whose rows are gone with it.
 */
const PASSING = '[role="dialog"], [role="alertdialog"], [data-dialog-layer], [role="menu"]'

/**
 * A closed dialog gives the keyboard back to what opened it, or to the message box when that is gone or hidden. Dialogs
 * opened with `dialog.show` have no trigger, so nothing else does (packages/ui/src/context/dialog.tsx).
 */
function useDialogFocus() {
  const dialog = useDialog()
  const focus = {
    last: undefined as HTMLElement | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    /** A key or the pointer was used since the last dialog closed. */
    used: false,
  }
  makeEventListener(window, "pointerdown", () => (focus.used = true), { capture: true })
  makeEventListener(window, "keydown", (event) => event.repeat || (focus.used = true), { capture: true })
  makeEventListener(document, "focusin", (event) => {
    if (!(event.target instanceof HTMLElement) || event.target === givenFocus.button) return
    // What a menu's row opens gives the keyboard back to the menu's button, which a pointer opens without focusing it.
    const place = menuButton(event.target)
    if (place && !place.closest(PASSING)) focus.last = place
  })
  // More than one look: the dialog itself can give the keyboard to a menu that is still closing, and takes it along.
  // What was said yes to can still be saved, which disables the control that asked, or takes it away in the end. The
  // page of Settings has the keyboard meanwhile (`resting`) and hands it on, unless the person has gone elsewhere or
  // reads on there: scrolling with the keys or a click on its text leaves the focus where it is.
  const restore = (last: HTMLElement | undefined, looks: number, wait: number, resting?: Element) => {
    focus.timer = setTimeout(() => {
      // An ask that came up meanwhile put the keyboard on its first button. Nobody chose that, so it does not stay there.
      const nobody = () =>
        document.activeElement === document.body ||
        (!!document.activeElement && document.activeElement === givenFocus.button && !focus.used)
      const free = () => nobody() || (document.activeElement === resting && !focus.used)
      if (free() && last?.isConnected) last.focus({ preventScroll: true })
      const fallback = nobody() && document.querySelector<HTMLElement>(FALLBACK)
      if (fallback) fallback.focus({ preventScroll: true })
      const rests = fallback && fallback.matches(SETTINGS) ? fallback : resting
      if (looks > 1) return restore(last, looks - 1, 50, rests)
      if (rests && last?.matches(":disabled"))
        giveFocusBack(last, () => !focus.used && document.activeElement === rests)
    }, wait)
  }
  createEffect(
    on(
      () => dialog.active,
      (open, before) => {
        clearTimeout(focus.timer)
        if (open || !before) return
        focus.used = false
        // One that only holds (a modal of the redesign's own) gives the focus back itself, as far as it knows where to.
        restore(focus.last, before === true ? 1 : 10, 0)
      },
    ),
  )
  onCleanup(() => clearTimeout(focus.timer))
}

/**
 * An Escape held down is one press. Its repeats would reach what is under the dialog, list or shell mode that the first
 * one closed, and there stop the run, turn down the agent's question or leave Settings. A terminal's program gets all of
 * a press that began there.
 */
function useSingleEscape() {
  const inTerminal = (event: KeyboardEvent) =>
    event.target instanceof Element && !!event.target.closest('[data-component="terminal"]')
  const press = { terminal: false }
  makeEventListener(
    window,
    "keydown",
    (event) => {
      if (event.key !== "Escape") return
      if (!event.repeat) press.terminal = inTerminal(event)
      if (!event.repeat || (press.terminal && inTerminal(event))) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    { capture: true },
  )
}

/** A place with `cover: "window"` stands alone in the window (window-cover.ts). */
function useWindowCover() {
  const location = useLocation()
  createEffect(() => {
    const cover = places.match(location.pathname)?.cover
    setWindowCovered(cover === "window")
    if (cover) return void document.documentElement.setAttribute("data-vxs-cover", cover)
    document.documentElement.removeAttribute("data-vxs-cover")
  })
  createEffect(() => {
    const shell = windowCovered() && document.querySelector("[data-vxs-shell]")
    if (shell) onCleanup(followQuestion(shell))
  })
  onCleanup(() => {
    setWindowCovered(false)
    document.documentElement.removeAttribute("data-vxs-cover")
  })
}

export function SignatureFrame() {
  useSignatureCommands()
  useWindowMaterialAttribute()
  useDialogFocus()
  useSingleEscape()
  useWindowCover()
  const sidebar = useShellSidebar()
  const language = useLanguage()
  const dialog = useDialog()

  createEffect(() =>
    setStageLeft(document.documentElement.dataset.vxsSurface ? 0 : windowCovered() ? coverColumn() : sidebar.column()),
  )
  // The see-through material paints the window's own background from here on (window-material.css).
  createEffect(() => document.documentElement.style.setProperty("--vxs-toast-left", `${stageLeft()}px`))
  onCleanup(() => document.documentElement.style.removeProperty("--vxs-toast-left"))

  const toasts = createToastPlace()

  return (
    <>
      {/* A copy of the app draws one part of its session: no sidebar, which would read every repository, nor its keys. */}
      {surface() ? null : (
        <SidebarUpdate>
          <SignatureSidebar />
          <HiddenSidebarChrome />
        </SidebarUpdate>
      )}
      <SignatureOverlays />
      <SignatureFeeds />
      {surface() ? null : <SessionTabs />}
      <VxsToastRegion
        ref={toasts.ref}
        label={language.t("vxs.frame.toasts")}
        dismissLabel={language.t("common.dismiss")}
        rest={() => (dialog.active ? undefined : document.querySelector<HTMLElement>(MESSAGE_BOX[0]))}
        onShown={toasts.shown}
      />
    </>
  )
}
