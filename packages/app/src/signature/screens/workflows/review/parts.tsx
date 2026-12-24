// What the review sheet and the selective review share: the modal they sit in, their buttons and their one status line.
import { Dialog } from "@kobalte/core/dialog"
import { onCleanup, Show, splitProps, type JSX, type ParentProps } from "solid-js"
import { useLayersAbove } from "@vectordevai/ui/context/dialog"
import { VxsButton, type VxsButtonProps } from "@vectordevai/ui/signature/recipes/button"
import { useLanguage } from "@/context/language"
import { readingAgain, reviewNote } from "./actions"
import { CloseGlyph } from "./glyphs"

/** The keyboard starts on the panel itself, so a screen reader reads its title; it goes back where it was on close. */
export function ReviewModal(
  props: ParentProps<{ kind: "sheet" | "dialog"; close: () => void; ref?: (element: HTMLElement) => void }>,
) {
  let panel: HTMLElement | undefined
  useLayersAbove({ panel: () => panel })
  const before = document.activeElement
  onCleanup(() =>
    // After Kobalte's own focus work, which only knows a trigger.
    setTimeout(() => {
      if (document.activeElement !== document.body && document.activeElement) return
      if (before instanceof HTMLElement && before.isConnected && before !== document.body) return before.focus()
      document.querySelector<HTMLElement>('[data-vxs-composer] [contenteditable="true"]')?.focus()
    }, 0),
  )
  return (
    <Dialog open modal onOpenChange={(open) => !open && props.close()}>
      <Dialog.Portal>
        <Dialog.Overlay data-vxs="scrim" />
        <div class="vxs-rv-frame" data-kind={props.kind}>
          <Dialog.Content
            ref={(element: HTMLElement) => {
              panel = element
              props.ref?.(element)
            }}
            data-vxs-review={props.kind}
            tabIndex={-1}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              const target = event.target
              if (target instanceof HTMLElement) setTimeout(() => target.focus({ preventScroll: true }), 0)
            }}
          >
            {props.children}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}

export function ReviewClose(props: { label: string }) {
  const language = useLanguage()
  return (
    <Dialog.CloseButton class="vxs-rv-close" aria-label={props.label} title={language.t("vxs.review.closeTip")}>
      <CloseGlyph />
    </Dialog.CloseButton>
  )
}

/** A held Enter key would press again and again, through the question to the answer. */
export const onePress = (event: KeyboardEvent) => {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault()
}

/** Unavailable, it stays in place for the keyboard (a disabled button would drop the focus) but does nothing. */
export function ActionButton(props: VxsButtonProps & { off?: boolean; press: () => void }) {
  const [local, rest] = splitProps(props, ["off", "press"])
  return (
    <VxsButton
      {...rest}
      aria-disabled={local.off || undefined}
      onKeyDown={onePress}
      onClick={() => !local.off && local.press()}
    />
  )
}

export function ReviewNoteLine(props: { id: string; retry?: () => void; fallback?: JSX.Element }) {
  const language = useLanguage()
  return (
    <Show when={reviewNote(props.id)} fallback={props.fallback}>
      {(note) => {
        const text = () => {
          const value = note()
          return "key" in value ? language.t(value.key) : value.text
        }
        return (
          <div class="vxs-rv-note" data-tone={note().tone} role="alert">
            {text()}
            <Show when={note().unread && props.retry}>
              {(retry) => (
                <VxsButton kind="ghost" size={24} onKeyDown={onePress} onClick={() => retry()()}>
                  {language.t(readingAgain(props.id) ? "vxs.review.refreshingMain" : "vxs.review.tryAgain")}
                </VxsButton>
              )}
            </Show>
          </div>
        )
      }}
    </Show>
  )
}
