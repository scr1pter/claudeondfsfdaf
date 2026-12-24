import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useOptionalServerSDK } from "@/context/server-sdk"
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
  return (page: "zdr" | "local") => {
    const chat = sdk?.().server
    if (chat && ServerConnection.key(chat) !== server.key)
      return void showToast({
        title: language.t("vxs.composer.settings.elsewhere", { server: serverName(chat) }),
        description: language.t("vxs.composer.settings.elsewhere.about", {
          server: serverName(chat),
          selected: server.name,
        }),
      })
    openDoor("settings", { rest: page }, async () => {
      const { DialogSettings } = await import("@/components/settings-v2/dialog-settings-v2")
      void dialog.show(() => <DialogSettings section={page} />)
    })
  }
}
