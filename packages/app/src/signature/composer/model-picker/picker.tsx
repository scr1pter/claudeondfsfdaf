// The Signature model picker's two surfaces (Models board, U24). The popover is what every model chip and field opens
// (ModelSelectorPopoverV2 draws it while the Signature shell is on); the dialog is for "Choose model" where no model
// chip is on the page. body.tsx draws the inside of both.

import { Dialog } from "@kobalte/core/dialog"
import { Popover } from "@kobalte/core/popover"
import { VxsPopover, VxsPopoverContent } from "@vectordevai/ui/signature/recipes/popover"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createMemo, createRenderEffect, createSignal, onCleanup, untrack, type ComponentProps } from "solid-js"
import type { ModelSelectorModelState, ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { useNotZdr } from "@/components/model-picker-parts"
import { registerModelPickerOpener } from "@/components/model-picker-state"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { ModelPickerBody, usePickerDirectory } from "./body"

const WIDTH = 360
/** As on the board; model-picker.css has the same. */
const HEIGHT = 520
/** What stays free between the picker and the box, and between it and the window's edge. */
const GAP = 8
/** The z-index a popover has by itself. */
const LAYER = 40
/** Under this many pixels above the composer the picker looks for room below it. */
const ROOM = 320

// In the composer the picker stands above the box, over the chip's left edge: the board leaves 8 px between them.
const BOX = '[data-vxs-composer="box"]'
const ROW = '[data-component="vxs-chip-row"]'

function composerBox(trigger: HTMLElement | undefined) {
  return trigger?.closest(ROW)?.parentElement?.querySelector<HTMLElement>(BOX) ?? undefined
}

/** The highest layer the trigger lies in: the agent launcher covers the page, and the picker has to open over it. */
function layerOf(element: HTMLElement | null | undefined): number {
  if (!element) return 0
  return Math.max(Number(getComputedStyle(element).zIndex) || 0, layerOf(element.parentElement))
}

export function SignatureModelPicker(props: ComponentProps<typeof ModelSelectorPopoverV2>) {
  const model = props.model ?? useLocal().model
  const language = useLanguage()
  const command = useCommand()
  const dialog = useDialog()
  // This belongs to the trigger, which stays, so the rows are there before the picker opens.
  const directory = usePickerDirectory()
  const zdr = useNotZdr(directory, { wait: false, started: () => model.started?.() === true })
  const [own, setOwn] = createSignal(false)
  const [trigger, setTrigger] = createSignal<HTMLElement>()
  const [surface, setSurface] = createSignal<HTMLElement>()
  // Kobalte places a popover on whole pixels; the chip can start between two, and the picker's edge follows the chip's.
  const [nudge, setNudge] = createSignal(0)
  // Above the box, as on the board, unless that leaves few rows and there is more room under the chip.
  const [below, setBelow] = createSignal(false)
  const [room, setRoom] = createSignal(HEIGHT)
  const open = () => props.open ?? own()
  const layer = createMemo(() => (open() ? layerOf(trigger()) : 0))
  // What to do once the popover has gone from the page: a dialog opened earlier would lose the focus to its closing.
  // `returning` is the frame in which the message box takes the focus after that, `chosen` that a row or a button of the
  // picker was pressed and is not done yet.
  const after: { run?: () => void; returning?: boolean; chosen?: boolean } = {}
  const toSearch = () => {
    const search = surface()?.querySelector("input")
    search?.focus({ preventScroll: true })
    return !!search && document.activeElement === search
  }
  const change = (value: boolean) => {
    // The trigger has the focus again while the picker fades out: a second Enter must not take back what was chosen.
    if (value && after.chosen) return
    if (value) after.run = undefined
    setOwn(value)
    props.onOpenChange?.(value)
    // The next key can come before the timer in which Kobalte gives the search the focus.
    if (value) toSearch()
  }
  const leave = (run: () => void) => {
    after.run = run
    change(false)
  }
  const choose = (run: () => void) => {
    after.chosen = true
    leave(run)
  }
  // The composer's chip is the one that "Choose model" opens: its host holds the open state.
  const chip = () => props.open !== undefined && !!trigger()?.closest(ROW)
  const measure = (anchor: HTMLElement) => {
    const from = anchor.getBoundingClientRect()
    const box = chip() ? composerBox(anchor)?.getBoundingClientRect() : undefined
    const top = Math.min(from.top, box?.top ?? from.top)
    const over = top - (document.querySelector("[data-vector-native-window-chrome]")?.clientHeight ?? 0)
    const under = window.innerHeight - from.bottom
    setNudge(chip() ? from.left - Math.round(from.left) : 0)
    setBelow(over < ROOM && under > over)
    setRoom((below() ? under : over) - 2 * GAP)
    return { x: from.left, y: top, width: from.width, height: from.bottom - top }
  }
  // Kobalte places the picker by the height it has before its anchor is asked for: the height is there first.
  createRenderEffect(() => {
    const anchor = trigger()
    if (open() && anchor) untrack(() => measure(anchor))
  })
  onCleanup(
    registerModelPickerOpener(
      () => change(true),
      () => chip() && !!trigger()?.isConnected,
    ),
  )
  return (
    <VxsPopover
      open={open()}
      onOpenChange={change}
      placement={chip() ? (below() ? "bottom-start" : "top-start") : (props.placement ?? "top-start")}
      gutter={chip() ? GAP : 6}
      flip={!chip()}
      overflowPadding={GAP}
      getAnchorRect={(anchor) => anchor && measure(anchor)}
    >
      <Popover.Trigger
        as={props.triggerAs ?? "div"}
        {...props.triggerProps}
        ref={setTrigger}
        onKeyDown={(event: KeyboardEvent) => {
          const arrow = event.key === "ArrowDown" || event.key === "ArrowUp"
          if (!arrow && event.key !== "Enter" && event.key !== " ") return
          // The trigger has the focus as soon as the list closes, and a pick is told once the list has gone. A second
          // Enter before that would open the list again and lose the pick.
          if (after.run && surface()?.isConnected) return event.preventDefault()
          if (!arrow) return
          event.preventDefault()
          change(true)
        }}
      >
        {props.children}
      </Popover.Trigger>
      <Popover.Portal mount={props.portalMount}>
        <VxsPopoverContent
          ref={setSurface}
          portal={false}
          data-vxs-picker="popover"
          // A dialog of today's takes Escape before anything in it: this leaves the key to a picker opened from there.
          data-dialog-keys="capture"
          width={WIDTH}
          aria-label={language.t("vxs.models.title")}
          style={{
            "margin-left": `${nudge()}px`,
            "max-height": chip() ? `${Math.min(HEIGHT, room())}px` : undefined,
            "z-index": props.overlayZIndex ?? (layer() > LAYER ? layer() + 1 : undefined),
          }}
          // The search has the focus at once: Kobalte's timer would take it back from whatever was pressed since.
          onOpenAutoFocus={(event: Event) => toSearch() && event.preventDefault()}
          onCloseAutoFocus={() => {
            // The focus is back on the trigger first, so whatever comes next has a place to return it to. A picker that
            // was opened again meanwhile keeps the focus: without it, it would close at once.
            const run = after.run
            after.run = undefined
            if (!run) return
            requestAnimationFrame(() => {
              after.chosen = false
              if (open()) return
              run()
              after.returning = true
              requestAnimationFrame(() => (after.returning = false))
            })
          }}
          // Opened again meanwhile, the picker stays and keeps the focus.
          onFocusOutside={(event: Event) => {
            if (!after.returning) return
            event.preventDefault()
            requestAnimationFrame(() => surface()?.querySelector("input")?.focus())
          }}
        >
          <ModelPickerBody
            model={model}
            provider={props.provider}
            fixed={props.fixedCatalog}
            keys={chip() ? command.keybind("model.choose") : undefined}
            directory={directory}
            zdr={zdr}
            // Over a dialog that is open (Settings), so closing the new one comes back to it.
            show={(element) => (dialog.active ? dialog.push(element) : dialog.show(element))}
            leave={choose}
            onEscape={() => (props.onClose ? leave(props.onClose) : change(false))}
            onPicked={() => props.onClose?.()}
          />
        </VxsPopoverContent>
      </Popover.Portal>
    </VxsPopover>
  )
}

/** "Choose model" where no model chip is on the page to open its popover. */
export function SignatureModelDialog(props: { provider?: string; model?: ModelSelectorModelState }) {
  const model = props.model ?? useLocal().model
  const language = useLanguage()
  const dialog = useDialog()
  const directory = usePickerDirectory()
  const zdr = useNotZdr(directory, { wait: false, started: () => model.started?.() === true })
  return (
    <Dialog.Content
      data-vxs="popover"
      data-vxs-picker="dialog"
      style={{ width: `${WIDTH}px` }}
      aria-label={language.t("vxs.models.title")}
    >
      <ModelPickerBody
        model={model}
        provider={props.provider}
        directory={directory}
        zdr={zdr}
        show={dialog.show}
        leave={(next) => {
          dialog.close()
          next()
        }}
        onEscape={() => dialog.close()}
      />
    </Dialog.Content>
  )
}
