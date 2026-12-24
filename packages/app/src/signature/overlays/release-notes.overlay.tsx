// Release notes (More board, menu=notes): what changed, once after an update. context/highlights.tsx reads the notes
// and opens this; a page per note, "Don’t show these in the future" and the reports an update fixed are today's.
//
// The notes arrive whenever the website has answered, so they wait for whatever is open by then: a report half
// written, the quick tour, one of today's dialogs. That is why opening them closes no other overlay, and why they count
// as read only once they show: a window closed before that shows them the next time.
import { Dialog } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { Highlight } from "@/components/dialog-release-notes"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { signatureSample } from "../data/sample"
import { useFrameContext } from "../frame/frame-context"
import { openSignatureOverlays } from "../frame/overlays"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { BoardDialog } from "../screens/dialogs/board-dialog"
import { shortVersion } from "../screens/release-notes/marks"
import { ReleasePicture } from "../screens/release-notes/picture"

function ReleaseNotes(props: OverlayProps<{ highlights: Highlight[]; onShow?: () => void }>) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const settings = useSettings()
  const dialog = useDialog()
  const alone = () => !dialog.active && openSignatureOverlays().every((item) => item.id === "release-notes")
  const [index, setIndex] = createSignal(0)
  let primary: HTMLButtonElement | undefined
  const last = () => index() >= props.highlights.length - 1
  const version = () => signatureSample().settings?.version ?? platform.version

  createEffect(() => {
    if (alone()) props.onShow?.()
  })

  const next = () => {
    if (!last()) setIndex(index() + 1)
  }
  const back = () => {
    if (index() === 0) return
    setIndex(index() - 1)
    // Back leaves on the first page.
    if (index() === 0) primary?.focus()
  }

  return (
    <Show when={alone()}>
      <BoardDialog
        name="release-notes"
        width={560}
        focus={() => primary}
        onClose={() => props.close()}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          if (event.key === "ArrowLeft") return back()
          next()
        }}
      >
        <Show when={props.highlights[index()]}>
          {(note) => (
            <>
              <ReleasePicture note={note()} />
              <Dialog.CloseButton
                data-vxs="dialog-close"
                aria-label={ctx.t("vxs.releaseNotes.close")}
                title={ctx.t("vxs.releaseNotes.closeTip")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
                </svg>
              </Dialog.CloseButton>
              <div data-part="text" aria-live="polite">
                <div data-part="line">
                  <span>
                    <Show when={version()}>
                      {(value) => ctx.t("vxs.releaseNotes.version", { version: shortVersion(value()) })}
                    </Show>
                  </span>
                  <Show when={props.highlights.length > 1}>
                    <span data-part="pager">{`${index() + 1} / ${props.highlights.length}`}</span>
                  </Show>
                </div>
                <Dialog.Title data-part="title">{note().title}</Dialog.Title>
                <Dialog.Description as="p" data-part="description">
                  {note().description}
                </Dialog.Description>
                <Show when={note().reports?.length}>
                  <ul data-component="fixed-reports">
                    <For each={note().reports?.slice(0, 3)}>{(title) => <li>{title}</li>}</For>
                  </ul>
                </Show>
              </div>
            </>
          )}
        </Show>
        <div data-part="buttons">
          <VxsButton
            kind="ghost"
            data-part="never"
            onClick={() => {
              settings.general.setReleaseNotes(false)
              props.close()
            }}
          >
            {ctx.t("vxs.releaseNotes.hide")}
          </VxsButton>
          <span data-part="spacer" />
          <Show when={index() > 0}>
            <VxsButton kind="ghost" onClick={back}>
              {ctx.t("vxs.releaseNotes.back")}
            </VxsButton>
          </Show>
          <VxsButton ref={primary} kind="primary" onClick={() => (last() ? props.close() : next())}>
            {ctx.t(last() ? "vxs.releaseNotes.start" : "vxs.releaseNotes.next")}
          </VxsButton>
        </div>
      </BoardDialog>
    </Show>
  )
}

export default defineOverlay({ id: "release-notes", component: ReleaseNotes, exclusive: false })
