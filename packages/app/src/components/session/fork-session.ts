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
import type { Message, Part, TextPart as SDKTextPart } from "@vectordevai/sdk/v2/client"
import { base64Encode } from "@vectordevai/core/util/encode"
import { useLanguage } from "@/context/language"

export interface ForkableMessage {
  id: string
  text: string
  time: string
  created: number
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { timeStyle: "short" })
}

/** What the user wrote in a session, newest first. Fork lists it, and Share for the message a copy ends at. */
export function userMessages(
  data: { message: Record<string, Message[] | undefined>; part: Record<string, Part[] | undefined> },
  sessionID: string,
): ForkableMessage[] {
  return (data.message[sessionID] ?? [])
    .flatMap((message) => {
      if (message.role !== "user") return []
      const text = data.part[message.id]?.find(
        (part): part is SDKTextPart => part.type === "text" && !part.synthetic && !part.ignored,
      )?.text
      if (text === undefined) return []
      return [
        {
          id: message.id,
          text: text.replace(/\n/g, " ").slice(0, 200),
          time: formatTime(new Date(message.time.created)),
          created: message.time.created,
        },
      ]
    })
    .reverse()
}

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
