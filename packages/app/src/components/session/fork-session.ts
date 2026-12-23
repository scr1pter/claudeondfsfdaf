// Forking a session from one of the user's messages. Both fork dialogs use it: today's (components/dialog-fork.tsx) and
// the Signature one (signature/screens/session-dialogs/fork.tsx).
import { createMemo } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { useSync } from "@/context/sync"
import { useSDK } from "@/context/sdk"
import { usePrompt } from "@/context/prompt"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { showToast } from "@/utils/toast"
import { extractPromptFromParts } from "@/utils/prompt"
import { base64Encode } from "@vectordevai/core/util/encode"
import { useLanguage } from "@/context/language"
import { userMessages, type ForkableMessage } from "./user-messages"

export function createForkSession() {
  const params = useParams()
  const navigate = useNavigate()
  const sync = useSync()
  const sdk = useSDK()
  const prompt = usePrompt()
  const dialog = useDialog()
  const language = useLanguage()

  const messages = createMemo(() => (params.id ? userMessages(sync().data, params.id) : []))

  /** Forks before this message and opens the new session with its text in the message box. */
  const fork = (item: ForkableMessage | undefined, done?: () => void, close = () => dialog.close()) => {
    if (!item) return

    const sessionID = params.id
    if (!sessionID) return

    const parts = sync().data.part[item.id] ?? []
    const restored = extractPromptFromParts(parts, {
      directory: sdk().directory,
      attachmentName: language.t("common.attachment"),
    })
    const dir = base64Encode(sdk().directory)

    return sdk()
      .client.session.fork({ sessionID, messageID: item.id })
      .then((forked) => {
        if (!forked.data) {
          showToast({ title: language.t("common.requestFailed") })
          return
        }
        close()
        prompt.set(restored, undefined, { dir, id: forked.data.id })
        navigate(`/${dir}/session/${forked.data.id}`)
        done?.()
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  return { messages, fork }
}
