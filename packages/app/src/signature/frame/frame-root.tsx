// The Signature frame's own parts inside NewLayout (build plan 1.3, seam 3): the sidebar, the overlays, the
// feeds, the toasts and the commands. NewLayout renders <SignatureFrame/> in place of WorkspaceNavigation (and of the spotlight tour) while the
// flag is on, and keeps every controller duty itself.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsToastRegion } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, createMemo, onCleanup } from "solid-js"
import { commandKeymap, keydownCommand, useCommand, type CommandOption } from "@/context/command"
import { useLanguage } from "@/context/language"
import { commands } from "../registry/load.glob"
import { SignatureSidebar } from "../sidebar/sidebar"
import { SignatureFeeds } from "./feeds"
import { useFrameContext } from "./frame-context"
import { HiddenSidebarChrome } from "./hidden-chrome"
import { SignatureOverlays } from "./overlays"
import { useShellSidebar } from "./stores"

/** Registers every command file once, and lets `override` keybinds beat legacy ones (B12). */
export function useSignatureCommands() {
  const command = useCommand()
  const dialog = useDialog()
  const ctx = useFrameContext()
  command.register("vector-signature", () => commands.options(ctx))

  const overrides = createMemo(() =>
    commandKeymap(
      commands.overrides().map(
        (def): CommandOption => ({
          id: def.id,
          title: def.id,
          keybind: def.keybind,
          disabled: def.when ? !def.when(ctx) : false,
          onSelect: (source) => def.run(ctx, source),
        }),
      ),
    ),
  )
  // Capture phase on window runs before CommandProvider's document listener, so a legacy command bound to the same keys
  // (⌘⇧E prompt mode, ⌘⇧L add selection, ⌘B home) does not also fire while the shell is on.
  const onKeyDown = (event: KeyboardEvent) => {
    if (command.suspended() || dialog.active) return
    const target = keydownCommand(event, { palette: new Set(), keymap: overrides() })
    if (!target || target === "palette") return
    event.preventDefault()
    event.stopImmediatePropagation()
    target.onSelect?.("keybind")
  }
  globalThis.addEventListener("keydown", onKeyDown, true)
  onCleanup(() => globalThis.removeEventListener("keydown", onKeyDown, true))
}

export function SignatureFrame() {
  useSignatureCommands()
  const sidebar = useShellSidebar()
  const language = useLanguage()

  // The toast region sits over the stage (recipes/toast.css reads --vxs-toast-left).
  createEffect(() => document.documentElement.style.setProperty("--vxs-toast-left", `${sidebar.column()}px`))
  onCleanup(() => document.documentElement.style.removeProperty("--vxs-toast-left"))

  return (
    <>
      <SignatureSidebar />
      <HiddenSidebarChrome />
      <SignatureOverlays />
      <SignatureFeeds />
      <VxsToastRegion label={language.t("vxs.frame.toasts")} />
    </>
  )
}
