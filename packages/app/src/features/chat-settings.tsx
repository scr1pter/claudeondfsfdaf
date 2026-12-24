import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName, useServer } from "@/context/server"
import { useOptionalServerSDK } from "@/context/server-sdk"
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
  return (page: "zdr" | "local") => {
    const chat = sdk?.().server
    if (!signature() && chat && ServerConnection.key(chat) !== server.key)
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
