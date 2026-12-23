// The Rename and Delete dialogs of a session, opened by session-actions.ts. They take their work as callbacks, so the
// transcript header, the Signature session menu and later the sidebar row menu show the same dialogs.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { Button } from "@vectordevai/ui/button"
import { Dialog } from "@vectordevai/ui/dialog"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@vectordevai/ui/v2/dialog-v2"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useSignature } from "@/signature/flag"
import { DeleteDialog } from "@/signature/screens/session-dialogs/delete"
import { RenameDialog } from "@/signature/screens/session-dialogs/rename"
import { sessionTitle } from "@/utils/session-title"

/** What deleting answers: done, failed, or the public links the user has to acknowledge first. */
export type DeleteSessionResult = boolean | { links: readonly string[] }

type DeleteProps = {
  sessionID: string
  onDelete: (sessionID: string, acknowledgePublicShares: boolean) => Promise<DeleteSessionResult>
}

/** Every opener of the delete dialog comes through here; the Signature shell draws its own. */
export function DialogDeleteSession(props: DeleteProps) {
  const signature = useSignature()
  const name = useSessionName(props)
  return (
    <Show when={signature()} fallback={<DeleteSession {...props} />}>
      <DeleteDialog {...props} name={name()} />
    </Show>
  )
}

function useSessionName(props: { sessionID: string }) {
  const language = useLanguage()
  const sync = useSync()
  return createMemo(
    () => sessionTitle(sync().session.get(props.sessionID)?.title) ?? language.t("command.session.new"),
  )
}

function DeleteSession(props: DeleteProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const settings = useSettings()
  const name = useSessionName(props)
  const [warning, setWarning] = createStore({ links: [] as string[] })
  const handleDelete = async () => {
    const result = await props.onDelete(props.sessionID, warning.links.length > 0)
    if (result && result !== true) {
      setWarning("links", [...result.links])
      return
    }
    if (result) dialog.close()
  }
  const description = () =>
    warning.links.length
      ? language.t("session.delete.publicShare.warning")
      : language.t("session.delete.confirm", { name: name() })
  const label = () =>
    warning.links.length ? language.t("session.delete.publicShare.confirm") : language.t("session.delete.button")

  if (settings.general.newLayoutDesigns())
    return (
      <DialogV2 fit>
        <DialogHeader hideClose>
          <DialogTitleGroup title={language.t("session.delete.title")} description={description()} />
          <For each={warning.links}>
            {(url) => <code class="block break-all text-12-regular select-text">{url}</code>}
          </For>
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

  return (
    <Dialog title={language.t("session.delete.title")} fit>
      <div class="flex flex-col gap-4 pl-6 pr-2.5 pb-3">
        <div class="flex flex-col gap-1">
          <span class="text-14-regular text-text-strong">{description()}</span>
          <For each={warning.links}>
            {(url) => <code class="block break-all text-12-regular select-text">{url}</code>}
          </For>
        </div>
        <div class="flex justify-end gap-2">
          <Button variant="ghost" size="large" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </Button>
          <Button variant="primary" size="large" onClick={handleDelete}>
            {label()}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

type RenameProps = {
  sessionID: string
  /** Rejects when the rename fails; the failure is already shown as a toast. */
  onRename: (sessionID: string, title: string) => Promise<unknown>
  pending: () => boolean
}

/** Every opener of the rename dialog comes through here; the Signature shell draws its own. */
export function DialogRenameSession(props: RenameProps) {
  const signature = useSignature()
  const name = useSessionName(props)
  return (
    <Show when={signature()} fallback={<RenameSession {...props} />}>
      <RenameDialog {...props} name={name()} />
    </Show>
  )
}

function RenameSession(props: RenameProps) {
  const dialog = useDialog()
  const language = useLanguage()
  const current = useSessionName(props)()
  const [value, setValue] = createSignal(current)
  let input: HTMLInputElement | undefined

  onMount(() => {
    input?.focus()
    input?.select()
  })

  const submit = async (event?: Event) => {
    event?.preventDefault()
    const next = value().trim()
    if (!next || next === current) {
      dialog.close()
      return
    }
    try {
      await props.onRename(props.sessionID, next)
      dialog.close()
    } catch {
      // The mutation reports the actionable error through the shared toast.
    }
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
