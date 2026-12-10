// The rename and delete dialogs behind session-actions.ts: today's dialogs (message-timeline.tsx), lifted so any
// surface can open them. The Signature dialog recipe replaces their look in U35.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { createMemo, createSignal, For, onMount, type Accessor } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { sessionTitle } from "@/utils/session-title"

export function DialogRenameSession(props: {
  sessionID: string
  setTitle: (sessionID: string, title: string) => Promise<boolean>
  pending: Accessor<boolean>
}) {
  const sync = useSync()
  const dialog = useDialog()
  const language = useLanguage()
  const current = sessionTitle(sync().session.get(props.sessionID)?.title) ?? language.t("command.session.new")
  const [value, setValue] = createSignal(current)
  let input: HTMLInputElement | undefined

  onMount(() => {
    input?.focus()
    input?.select()
  })

  const submit = async (event?: Event) => {
    event?.preventDefault()
    const next = value().trim()
    if (!next || next === current) return dialog.close()
    if (await props.setTitle(props.sessionID, next)) dialog.close()
  }

  return (
    <DialogV2 fit>
      <DialogHeader>
        <DialogTitleGroup title={language.t("common.rename")} description="Give this session a clear name." />
      </DialogHeader>
      <form class="flex min-w-[360px] flex-col gap-4 self-stretch px-5 pb-2" onSubmit={submit}>
        <input
          ref={input}
          value={value()}
          onInput={(event) => setValue(event.currentTarget.value)}
          class="vector-dialog-field h-10 w-full px-3 text-sm text-[color:var(--vx-text)] outline-none"
          aria-label={language.t("common.rename")}
        />
      </form>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2 variant="contrast" disabled={!value().trim() || props.pending()} onClick={() => void submit()}>
          {language.t("common.rename")}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}

export function DialogDeleteSession(props: {
  sessionID: string
  deleteSession: (sessionID: string, acknowledge?: boolean) => Promise<boolean | { links: readonly string[] }>
}) {
  const sync = useSync()
  const dialog = useDialog()
  const language = useLanguage()
  const name = createMemo(
    () => sessionTitle(sync().session.get(props.sessionID)?.title) ?? language.t("command.session.new"),
  )
  const [warning, setWarning] = createStore({ links: [] as string[] })
  const handleDelete = async () => {
    const result = await props.deleteSession(props.sessionID, warning.links.length > 0)
    if (result && result !== true) return setWarning("links", [...result.links])
    if (result) dialog.close()
  }
  const description = () =>
    warning.links.length
      ? language.t("session.delete.publicShare.warning")
      : language.t("session.delete.confirm", { name: name() })
  const label = () =>
    warning.links.length ? language.t("session.delete.publicShare.confirm") : language.t("session.delete.button")

  return (
    <DialogV2 fit>
      <DialogHeader hideClose>
        <DialogTitleGroup title={language.t("session.delete.title")} description={description()} />
        <For each={warning.links}>{(url) => <code class="block break-all text-12-regular select-text">{url}</code>}</For>
      </DialogHeader>
      <DialogFooter>
        <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
          {language.t("common.cancel")}
        </ButtonV2>
        <ButtonV2 variant="danger" onClick={handleDelete}>
          {label()}
        </ButtonV2>
      </DialogFooter>
    </DialogV2>
  )
}
