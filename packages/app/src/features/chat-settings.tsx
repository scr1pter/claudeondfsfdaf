import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useOptionalServerSDK } from "@/context/server-sdk"
import { useHostName } from "@/signature/composer/where-chips"
import { useSignature } from "@/signature/flag"
import { openDoor } from "@/signature/frame/doors"
import { showToast } from "@/utils/toast"

/**
 * Opens the Settings page of a rule that holds in this chat. The new design's Settings goes to the chat's own server.
 * Today's shows the one selected in the app: a switch pressed there would change the wrong computer, so for a chat on
 * another server this says whose setting it is.
 */
export function useChatSettings() {
  const dialog = useDialog()
  const language = useLanguage()
  const server = useServer()
  const sdk = useOptionalServerSDK()
  const signature = useSignature()
  const hostName = useHostName()
  // Two engines of this computer are not told apart by "This computer".
  const name = (conn: ServerConnection.Any, other?: ServerConnection.Any) =>
    ServerConnection.local(conn) && !(other && ServerConnection.local(other)) ? hostName(conn).label : serverName(conn)
  /** `rest`: the part of the page. `today`: how today's design opens it, when not by its section alone. */
  return (page: "zdr" | "local" | "memory", part?: { rest: string; today?: () => void }) => {
    const chat = sdk?.().server
    if (!signature() && chat && ServerConnection.key(chat) !== server.key)
      return void showToast({
        title: language.t("vxs.composer.settings.elsewhere", { server: name(chat, server.current) }),
        description: language.t("vxs.composer.settings.elsewhere.about", {
          selected: server.current ? name(server.current, chat) : server.name,
        }),
      })
    openDoor(
      "settings",
      { rest: part?.rest ?? page },
      part?.today ??
        (async () => {
          const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
          // Pushed, so closing it gives the keyboard back to what opened it.
          void dialog.push(() => <DialogSettings section={page} />)
        }),
    )
  }
}
