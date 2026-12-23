// Opens a site that did not import in the browser beside the chat, for "Open and sign in" (screens/browser/sign-in.ts).
import { useLocation, useParams } from "@solidjs/router"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createEffect, onCleanup } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { browserAgentApi } from "@/features/browser-agent/types"
import { defineFeed } from "../registry/feeds"
import { panelCommand } from "../registry/panels"
import { parsePlacePath } from "../registry/places"
import { lastSession, rememberSession, wantedSite, wantSite } from "../screens/browser/sign-in"

export default defineFeed({
  id: "sign-in",
  run(ctx) {
    const params = useParams()
    const location = useLocation()
    const server = useServerSDK()
    // A place such as Settings has an id in its address too.
    const session = () => (parsePlacePath(location.pathname) ? undefined : params.id)
    createEffect(() => {
      if (session()) return void rememberSession(location.pathname + location.search)
      // Home, or where Vector goes when a session is deleted: there is no session to go back to.
      if (!parsePlacePath(location.pathname)) rememberSession(undefined)
    })
    // Deleted elsewhere, such as in another window, while Settings is open.
    createEffect(() => {
      const current = server()
      if (!current) return
      onCleanup(
        current.event.listen(({ details }) => {
          if (details.type === "session.deleted" && lastSession()?.includes(details.properties.info.id))
            rememberSession(undefined)
        }),
      )
    })
    createEffect(() => {
      const site = wantedSite()
      if (!site) return
      // A session that does not come back leaves nothing waiting to open by surprise later.
      const limit = setTimeout(() => wantSite(undefined), 10_000)
      onCleanup(() => clearTimeout(limit))
      const api = browserAgentApi()
      const id = session()
      if (!api || !id || !ctx.has(panelCommand("preview"))) return
      wantSite(undefined)
      ctx.openPanel("preview")
      const failed = () =>
        showVxsToast({ title: ctx.t("vxs.browser.import.signIn.failed", { site }), variant: "pill", duration: 4000 })
      void api
        .runBrowserAgent({ contextId: id, command: "openTab", url: `https://${site}/`, allowExternal: true })
        .then((report) => {
          if (report?.ok === false) failed()
        })
        .catch(failed)
    })
  },
})
