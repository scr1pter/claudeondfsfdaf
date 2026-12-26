// Settings > Memory (U29A). The page itself loads when it opens; this file is read at start.
import { createEffect, createSignal, lazy, onCleanup } from "solid-js"
import { useGlobal } from "@/context/global"
import { useServer } from "@/context/server"
import { defineSettingsPage } from "../../registry/settings-pages"
import { changes } from "../../screens/brain/count"
import { BRAIN_SECTIONS } from "../../screens/brain/tabs"
import { provideSettingsCount, useSettingsFolder } from "../page-data"
import { settingsEntry } from "../search-index"

// What waits for the user's review: memory and skill drafts together, as the page's two tabs count them.
provideSettingsCount("memory", () => {
  const global = useGlobal()
  const server = useServer()
  const folder = useSettingsFolder()
  const [count, setCount] = createSignal<number>()
  createEffect(() => {
    changes()
    if (!server.current || folder.state() === "loading") return
    const dir = folder.folder()
    const current = { live: true }
    onCleanup(() => (current.live = false))
    void global
      .ensureServerCtx(server.current)
      .sdk.createClient(dir ? { directory: dir } : {})
      .memory.list({ filter: "review" }, { throwOnError: false })
      .then(
        (result) => {
          if (current.live)
            setCount(result.data?.stats?.skills && result.data.stats.review + result.data.stats.skills.review)
        },
        // Settings opens without the number when the engine cannot be reached; the page itself says so.
        () => undefined,
      )
  })
  return count
})

export default defineSettingsPage({
  ...settingsEntry("memory"),
  component: lazy(() => import("../../screens/brain/page")),
  search: BRAIN_SECTIONS.flatMap((item) => [
    { section: item.section, keywords: item.keywords, visible: item.visible },
    ...(item.rows ?? []).map((row) => ({
      section: item.section,
      row,
      keywords: item.keywords,
      visible: item.visible,
    })),
  ]),
})
