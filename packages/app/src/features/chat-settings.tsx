import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useOptionalServerSDK } from "@/context/server-sdk"
import { useHostName } from "@/signature/composer/where-chips"
import { openDoor } from "@/signature/frame/doors"
import { showToast } from "@/utils/toast"

/**
 * Opens the Settings page of a rule that holds in this chat. Settings shows the server selected in the app, and a chat
 * may run on another one: a switch pressed there would change the wrong computer, so this says whose setting it is.
 */
export function useChatSettings() {
  const dialog = useDialog()
  const language = useLanguage()
  const server = useServer()
  const sdk = useOptionalServerSDK()
  const hostName = useHostName()
  // Two engines of this computer are not told apart by "This computer".
  const name = (conn: ServerConnection.Any, other?: ServerConnection.Any) =>
    ServerConnection.local(conn) && !(other && ServerConnection.local(other)) ? hostName(conn).label : serverName(conn)
  /** `rest`: the part of the page. `today`: how today's design opens it, when not by its section alone. */
  return (page: "zdr" | "local" | "memory", part?: { rest: string; today?: () => void }) => {
    const chat = sdk?.().server
    if (chat && ServerConnection.key(chat) !== server.key)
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
          void dialog.show(() => <DialogSettings section={page} />)
        }),
    )
  }
}
