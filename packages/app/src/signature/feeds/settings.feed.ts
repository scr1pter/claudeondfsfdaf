// Which Settings pages there are (settings/facts.ts). Loaded after the first paint: it brings today's page rules along.
import { getOwner, onCleanup, runWithOwner } from "solid-js"
import { defineFeed } from "../registry/feeds"
import { provideSettingsFacts } from "../settings/facts"

export default defineFeed({
  id: "settings",
  run: () => {
    const owner = getOwner()
    const life = { over: false }
    onCleanup(() => (life.over = true))
    void import("../settings/available").then((module) => {
      if (!life.over) runWithOwner(owner, () => provideSettingsFacts(module.useSettingsAvailable()))
    })
  },
})
