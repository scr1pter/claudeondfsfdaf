// The question before an undo or a restore that would overwrite files changed since the last undo.
import type { SessionRevertChanged } from "@vectordevai/sdk/v2/client"
import { Checkbox } from "@vectordevai/ui/checkbox"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogBody, DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { undoFiles } from "@/pages/session/undo-files"
import { giveToBox } from "@/signature/composer/keep-keyboard"
import { useSignature } from "@/signature/flag"
import { UndoFilesDialog } from "@/signature/screens/session-dialogs/undo-files"

export type UndoFilesProps = {
  changed: SessionRevertChanged
  /** An undo asks, not a restore. */
  undo: boolean
  opener: Element | null
  picked: () => string[]
  onPick: (file: string, picked: boolean) => void
  onCancel: () => void
  onConfirm: () => void
}

/** Asks which changed files get their old version. Undefined when the person cancels: then nothing may change. */
export function useUndoFiles() {
  const dialog = useDialog()
  const signature = useSignature()
  // A second press while the first one still asks is the same press.
  let asking = false
  return async (input: Omit<Parameters<typeof undoFiles>[0], "ask"> & { undo: boolean }) => {
    if (asking) return
    asking = true
    const opener = document.activeElement
    return undoFiles({
      ...input,
      ask: (changed) =>
        new Promise((resolve) => {
          const [picked, setPicked] = createSignal<string[]>([])
          const [confirmed, setConfirmed] = createSignal(false)
          void dialog.show(() => {
            // Answered when the dialog is gone, also when another one replaced it. What opened it may be off until then.
            onCleanup(() =>
              setTimeout(() => {
                resolve(confirmed() ? picked() : undefined)
                setTimeout(() => {
                  if (!(opener instanceof HTMLElement)) return
                  // While the button was off, the keyboard may have gone to the message box. A cancel takes it back.
                  const elsewhere = confirmed()
                    ? document.activeElement !== document.body
                    : document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')
                  if (!elsewhere) opener.focus({ preventScroll: true })
                  // A second Enter was meant for the dialog. From the box it would send the message that came back.
                  const box = document.activeElement
                  if (confirmed() && box instanceof HTMLElement && box.matches('[data-component="prompt-input"]'))
                    giveToBox(box)
                })
              }),
            )
            const props: UndoFilesProps = {
              changed,
              undo: input.undo,
              opener,
              picked,
              onPick: (file, on) =>
                setPicked((files) => [...files.filter((item) => item !== file), ...(on ? [file] : [])]),
              onCancel: () => dialog.close(),
              onConfirm: () => {
                setConfirmed(true)
                dialog.close()
              },
            }
            return (
              <Show when={signature()} fallback={<UndoFiles {...props} />}>
                <UndoFilesDialog {...props} />
              </Show>
            )
          })
        }),
    }).finally(() => {
      asking = false
    })
  }
}

function UndoFiles(props: UndoFilesProps) {
  const language = useLanguage()
  return (
    <DialogV2 fit>
      <DialogHeader hideClose>
        <DialogTitleGroup
          title={language.t("session.undoFiles.title")}
          description={language.t("session.undoFiles.description")}
        />
      </DialogHeader>
      <DialogBody class="gap-3 px-5 pb-1">
        <For each={props.changed.files}>
          {(item) => (
            <Checkbox
              class="[overflow-wrap:anywhere]"
              checked={props.picked().includes(item.file)}
              description={language.t(item.removed ? "session.undoFiles.useNone" : "session.undoFiles.use")}
              onChange={(on) => props.onPick(item.file, on)}
            >
              {item.file}
            </Checkbox>
          )}
        </For>
        <Show when={props.changed.uncovered}>
          <p class="text-12-regular text-text-weak">{language.t("session.undoFiles.uncovered")}</p>
        </Show>
      </DialogBody>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={props.onCancel}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2 variant="contrast" onClick={props.onConfirm}>
          {language.t(props.undo ? "session.undoFiles.undo" : "session.undoFiles.restore")}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
