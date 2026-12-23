// Fork from a message (SessionTools board, overlay=fork): the user's messages, oldest first, the newest one chosen.
// Forking itself is today's (components/session/fork-session.ts).
import { useDialogContext } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import fuzzysort from "fuzzysort"
import { createMemo, createSignal, createUniqueId, For, onMount, Show } from "solid-js"
import { createForkSession } from "@/components/session/fork-session"
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { CloseButton, LabelledField, moveRadio, radioStop, SessionDialog } from "./frame"

export function ForkDialog() {
  const language = useLanguage()
  const dialog = useDialogContext()
  const session = createForkSession()
  const id = createUniqueId()
  const [query, setQuery] = createSignal("")
  const [picked, setPicked] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  let search: HTMLInputElement | undefined
  let list: HTMLDivElement | undefined

  const messages = createMemo(() => session.messages().toReversed())
  const shown = createMemo(() => {
    if (!query().trim()) return messages()
    const found = new Set(fuzzysort.go(query().trim(), messages(), { keys: ["text"] }).map((hit) => hit.obj))
    return messages().filter((message) => found.has(message))
  })
  // The user's own choice while it is listed; else the newest message.
  const chosen = createMemo(() => shown().find((message) => message.id === picked()) ?? shown().at(-1))
  const fork = async () => {
    if (busy() || !chosen()) return
    setBusy(true)
    await session.fork(
      chosen(),
      () => showToast({ variant: "success", icon: "circle-check", title: language.t("vxs.dialogs.fork.done") }),
      dialog.close,
    )
    setBusy(false)
  }
  onMount(() =>
    queueMicrotask(() => list?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" })),
  )

  return (
    <SessionDialog
      name="fork"
      width={520}
      title={language.t("vxs.dialogs.fork.title")}
      description={language.t("vxs.dialogs.fork.description")}
      initialFocus={() => search}
    >
      <div data-part="fork-search">
        <LabelledField
          id={id}
          ref={(el) => (search = el)}
          type="search"
          label={language.t("vxs.dialogs.fork.search")}
          hideLabel
          placeholder={language.t("vxs.dialogs.fork.placeholder")}
          value={query()}
          onValue={setQuery}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.isComposing) return moveRadio(event, list, false)
            event.preventDefault()
            void fork()
          }}
        />
      </div>
      <div
        ref={list}
        role="radiogroup"
        aria-label={language.t("vxs.dialogs.fork.list")}
        data-part="fork-list"
        onKeyDown={(event) => moveRadio(event, list)}
      >
        {/* By id: the session makes new message objects while it works, and a row that keeps its id keeps the focus. */}
        <For
          each={shown().map((message) => message.id)}
          fallback={<div data-part="fork-empty">{language.t("vxs.dialogs.fork.empty")}</div>}
        >
          {(id, index) => (
            <button
              type="button"
              role="radio"
              data-component="vxs-dialog-row"
              aria-checked={id === chosen()?.id}
              tabIndex={radioStop(id === chosen()?.id, !chosen(), index())}
              onClick={() => setPicked(id)}
              onDblClick={() => void fork()}
            >
              <span data-part="text">{shown()[index()]?.text}</span>
              <span data-part="time">
                {new Date(shown()[index()]?.created ?? 0).toLocaleTimeString(language.intl(), {
                  hour: "2-digit",
                  minute: "2-digit",
                  hourCycle: "h23",
                })}
              </span>
            </button>
          )}
        </For>
      </div>
      <VxsDialogFooter>
        <CloseButton>{language.t("vxs.dialogs.cancel")}</CloseButton>
        <VxsButton kind="primary" disabled={!chosen() || busy()} onClick={() => void fork()}>
          {language.t("vxs.dialogs.fork.go")}
        </VxsButton>
      </VxsDialogFooter>
    </SessionDialog>
  )
}
