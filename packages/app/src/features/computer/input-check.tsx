import { For, Show, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { Button } from "@vectordevai/ui/button"
import { Dialog } from "@vectordevai/ui/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { readSignatureMirror } from "@/signature/flag"
import { HandsCheck } from "@/signature/screens/commands/hands-setup"
import { createInputCheck, type InputCheckState } from "./input-check-controller"

/** What the person does next, by themselves: the check neither sends the message nor resumes the run. */
export type InputCheckNext = "send" | "resume" | "write"

// Someone who only picked Hands goes on writing: nothing was sent yet, so there is nothing to do again.
const NEXT = { send: "computer.inputCheck.sendAgain", resume: "computer.inputCheck.resume", write: undefined } as const

/** Opens only "move the mouse, tap Shift", over a draft or a paused run that stays as it is. */
export function showComputerInputCheck(
  dialog: ReturnType<typeof useDialog>,
  computer: Computer.ComputerPlatform,
  next: InputCheckNext,
) {
  return dialog.show(() => <ComputerInputCheck computer={computer} next={next} />)
}

function ComputerInputCheck(props: { computer: Computer.ComputerPlatform; next: InputCheckNext }) {
  const language = useLanguage()
  const dialog = useDialog()
  const t = (key: Parameters<typeof language.t>[0]) => language.t(key, { name: Hands.NAME })
  const [store, setStore] = createStore<InputCheckState>({ mouse: false, keyboard: false, failed: false })
  const check = createInputCheck(props.computer, {
    onChange: setStore,
    onReady() {
      dialog.close()
      const next = NEXT[props.next]
      showToast({ title: t("computer.inputCheck.done"), description: next && t(next) })
    },
  })
  onCleanup(check.dispose)
  if (readSignatureMirror()) return <HandsCheck state={store} retry={check.retry} />
  return (
    <div data-component="computer-input-check" class="contents">
      <Dialog title={t("computer.action.checkInput")} fit>
        <div class="flex flex-col gap-4 px-6 pb-6 text-14-regular">
          <p>{t("computer.inputCheck.instruction")}</p>
          <div class="flex flex-wrap gap-4">
            <For each={["mouse", "keyboard"] as const}>
              {(kind) => (
                <p data-input-check={kind}>
                  {t(`computer.inputCheck.${kind}`)}:{" "}
                  {t(store[kind] ? "computer.inputCheck.found" : "computer.inputCheck.pending")}
                </p>
              )}
            </For>
          </div>
          <Show when={store.mouse && store.keyboard}>
            <p role="status">{t("computer.inputCheck.finishing")}</p>
          </Show>
          <Show when={store.failed}>
            <p role="alert">{t("computer.inputCheck.failed")}</p>
            <div>
              <Button onClick={check.retry}>{t("computer.inputCheck.retry")}</Button>
            </div>
          </Show>
        </div>
      </Dialog>
    </div>
  )
}
