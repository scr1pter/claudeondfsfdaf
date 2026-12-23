// Sends a link clicked in the transcript to Vector's browser beside the chat, when Settings › Browser › Links (or the
// ⌘ key) says so. Everywhere else, and without the desktop app, the click goes on as before.
import { useParams } from "@solidjs/router"
import { onCleanup } from "solid-js"
import { browserAgentApi } from "@/features/browser-agent/types"
import { usePlatform } from "@/context/platform"
import { linkTarget, useShellLinks } from "../frame/link-store"
import { defineFeed } from "../registry/feeds"

export default defineFeed({
  id: "open-links",
  run(ctx) {
    const platform = usePlatform()
    const links = useShellLinks()
    const params = useParams()
    const click = (event: MouseEvent) => {
      const api = browserAgentApi()
      const session = params.id
      if (!api || !session || event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey) return
      const link = (event.target as Element).closest<HTMLAnchorElement>('[data-component="session-turn"] a[href]')
      if (!link || !/^https?:$/.test(link.protocol)) return
      const modifier = platform.os === "macos" ? event.metaKey : event.ctrlKey
      const target = linkTarget(links.target(), modifier)
      // A plain click for the default browser is left to the desktop's own handler, which takes `external-link` only:
      // the links of tool output are sent from here.
      if (target === "system" && !modifier && link.classList.contains("external-link")) return
      event.preventDefault()
      event.stopPropagation()
      if (target === "system") return platform.openLink(link.href)
      ctx.openPanel("preview")
      // A command that fails answers `ok: false` (eight tabs open, say): the link still opens somewhere.
      void api
        .runBrowserAgent({ contextId: session, command: "openTab", url: link.href, allowExternal: true })
        .then((report) => {
          if (report?.ok === false) platform.openLink(link.href)
        })
        .catch(() => platform.openLink(link.href))
    }
    document.addEventListener("click", click, true)
    onCleanup(() => document.removeEventListener("click", click, true))
  },
})
