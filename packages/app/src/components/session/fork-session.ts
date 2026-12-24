// Forking a session from one of the user's messages. Both fork dialogs use it: today's (components/dialog-fork.tsx) and
// the Signature one (signature/screens/session-dialogs/fork.tsx).
import { createMemo, onCleanup } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { useSync } from "@/context/sync"
import { useSDK } from "@/context/sdk"
import { usePrompt } from "@/context/prompt"
import { showToast } from "@/utils/toast"
import { takenBack } from "@/utils/prompt"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { base64Encode } from "@vectordevai/core/util/encode"
import { useLanguage } from "@/context/language"
import type { Message, Part, TextPart } from "@vectordevai/sdk/v2/client"

interface ForkableMessage {
  id: string
  text: string
  time: string
  created: number
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { timeStyle: "short" })
}

export function createForkSession() {
  const params = useParams()
  const navigate = useNavigate()
  const sync = useSync()
  const sdk = useSDK()
  const prompt = usePrompt()
  const language = useLanguage()
  const dialogGone = { value: false }
  onCleanup(() => (dialogGone.value = true))

  const messages = createMemo(() => (params.id ? userMessages(sync().data, params.id) : []))

  /**
   * Forks before this message and opens the new session, on its own server, with the message's text in the message box.
   * Whoever went to another session while the server answered stays there: the fork is in the sidebar.
   */
  const fork = (item: ForkableMessage | undefined, close: () => void, done?: () => void) => {
    if (!item) return

    const sessionID = params.id
    if (!sessionID) return

    const parts = sync().data.part[item.id] ?? []
    const restored = takenBack(parts, {
      directory: sdk().directory,
      attachmentName: language.t("common.attachment"),
    })
    const directory = sdk().directory
    const dir = base64Encode(directory)
    const server = params.serverKey

    return sdk()
      .client.session.fork({ sessionID, messageID: item.id })
      .then((forked) => {
        if (!forked.data) {
          showToast({ title: language.t("common.requestFailed") })
          return
        }
        // Closed by hand meanwhile, there can be another dialog in its place.
        if (!dialogGone.value) close()
        const id = forked.data.id
        prompt.set(restored, undefined, { dir, id })
        if (params.id === sessionID && params.serverKey === server)
          navigate(server ? sessionHref(requireServerKey(server), id) : legacySessionHref(directory, id))
        done?.()
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  return { messages, fork }
}

/** What the user wrote in a session, newest first. */
function userMessages(
  data: { message: Record<string, Message[] | undefined>; part: Record<string, Part[] | undefined> },
  sessionID: string,
): ForkableMessage[] {
  return (data.message[sessionID] ?? [])
    .flatMap((message) => {
      if (message.role !== "user") return []
      const text = data.part[message.id]?.find(
        (part): part is TextPart => part.type === "text" && !part.synthetic && !part.ignored,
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
