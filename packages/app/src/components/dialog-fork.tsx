import { useDialogContext } from "@kobalte/core/dialog"
import { Show, type Component } from "solid-js"
import { Dialog } from "@vectordevai/ui/dialog"
import { List } from "@vectordevai/ui/list"
import { useLanguage } from "@/context/language"
import { useSignature } from "@/signature/flag"
import { ForkDialog } from "@/signature/screens/session-dialogs/fork"
import { createForkSession } from "./session/fork-session"

/** Every opener of the fork dialog comes through here; the Signature shell draws its own. */
export const DialogFork: Component = () => {
  const signature = useSignature()
  return (
    <Show when={signature()} fallback={<ForkSession />}>
      <ForkDialog />
    </Show>
  )
}

function ForkSession() {
  const language = useLanguage()
  // Its own way to close, so that it never closes another dialog opened meanwhile.
  const dialog = useDialogContext()
  const session = createForkSession()

  return (
    <Dialog title={language.t("command.session.fork")}>
      <List
        class="flex-1 px-3 min-h-0 [&_[data-slot=list-scroll]]:flex-1 [&_[data-slot=list-scroll]]:min-h-0"
        search={{ placeholder: language.t("common.search.placeholder"), autofocus: true }}
        emptyMessage={language.t("dialog.fork.empty")}
        key={(x) => x.id}
        items={session.messages}
        filterKeys={["text"]}
        onSelect={(item) => void session.fork(item, dialog.close)}
      >
        {(item) => (
          <div class="w-full flex items-center gap-2">
            <span class="truncate flex-1 min-w-0 text-left font-normal">{item.text}</span>
            <span class="text-text-weak shrink-0 font-normal">{item.time}</span>
          </div>
        )}
      </List>
    </Dialog>
  )
}
