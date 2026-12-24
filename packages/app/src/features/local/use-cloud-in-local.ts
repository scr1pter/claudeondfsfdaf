import { toaster } from "@vectordevai/ui/toast"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName } from "@/context/server"
import type { ServerSDK } from "@/context/server-sdk"
import { showToast } from "@/utils/toast"
import { cloudInLocal } from "./local-model"

/**
 * Asks the chat's own engine, at the moment its words would leave, whether Vector Local keeps them off the cloud
 * computer: a job goes there straight from the app, so no engine stands in between. True, once the person has been told,
 * when nothing may be sent; what cannot be read counts as on. `again` is the same press once more.
 */
export function useCloudInLocal(wait = 5_000) {
  const language = useLanguage()
  return async (sdk: ServerSDK, again: () => void) => {
    const signal = AbortSignal.timeout(wait)
    const read = sdk.client.local
      .get({}, { throwOnError: false, signal })
      .then((result) => {
        const status = result.response?.status
        return status === 401 || status === 403 ? ("guest" as const) : cloudInLocal({ data: result.data, status })
      })
      // An engine from before Vector Local that has its web app built in answers with that page, which the client refuses.
      .catch((cause: unknown) => (String(cause).includes("text/html") ? ("none" as const) : ("unread" as const)))
      .then(async (answer) => {
        if (answer !== "none") return answer
        // No Vector Local there only if that is Vector's engine, and not a page or a proxy that stands in its place.
        const health = await sdk.client.global.health({ throwOnError: false, signal })
        return health.data?.healthy === true ? ("open" as const) : ("unread" as const)
      })
      .catch(() => "unread" as const)
    const slow = await Promise.race([
      read.then(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 300)),
    ])
    const checking = slow
      ? showToast({ title: language.t("vxs.commands.cloud.local.checking"), persistent: true })
      : undefined
    const answer = await read
    if (checking !== undefined) toaster.dismiss(checking)
    if (answer === "open") return false
    const server = ServerConnection.local(sdk.server) ? undefined : serverName(sdk.server)
    if (answer === "unread" || answer === "guest")
      showToast({
        title: server
          ? language.t("vxs.commands.cloud.local.unread.server", { server })
          : language.t("vxs.commands.cloud.local.unread"),
        variant: "error",
        // Only its owner can read it, so trying again never helps a guest.
        actions: answer === "guest" ? [] : [{ label: language.t("vxs.commands.cloud.again"), onClick: again }],
      })
    if (answer === "off")
      showToast({
        title: server
          ? language.t("vxs.commands.cloud.local.server", { server })
          : language.t("vxs.commands.cloud.local"),
        variant: "error",
      })
    return true
  }
}
