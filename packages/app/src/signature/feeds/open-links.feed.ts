// Sends a link clicked in the transcript to Vector's browser beside the chat, when Settings › Browser › Links (or the
// ⌘ key) says so. Everywhere else, and without the desktop app, the click goes on as before.
import { useParams } from "@solidjs/router"
import { onCleanup } from "solid-js"
import { browserAgentApi } from "@/features/browser-agent/types"
import { usePlatform } from "@/context/platform"
import { linkTarget, useShellLinks } from "../frame/link-store"
import { defineFeed } from "../registry/feeds"
import { openInBrowser } from "../screens/browser/open-link"

export default defineFeed({
  id: "open-links",
  run(ctx) {
    const platform = usePlatform()
    const links = useShellLinks()
    const params = useParams()
    const click = (event: MouseEvent) => {
      const session = params.id
      if (
        !browserAgentApi() ||
        !session ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.shiftKey ||
        event.altKey
      )
        return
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
      // The browser takes the page over from Vector first and opens the link in front. Where it has no room, below
      // 768 px, and when the page cannot be opened, the link goes to the default browser.
      const href = link.href
      openInBrowser(ctx, session, href, () => platform.openLink(href))
    }
    document.addEventListener("click", click, true)
    onCleanup(() => document.removeEventListener("click", click, true))
  },
})
