// The automations of this computer, read while their screen is closed: the sidebar's row shows the next run.
import { createSignal, onCleanup } from "solid-js"
import { useAutomations } from "@/features/scheduled/use-automations"
import { provideAutomations } from "../data/automations"
import { provideSidebarFacts } from "../data/sidebar-facts"
import { doorOpen } from "../frame/doors"
import { defineFeed } from "../registry/feeds"
import { allPaused, nextRunMeta } from "../screens/automations/model"

export default defineFeed({
  id: "automations",
  run() {
    const list = useAutomations({ open: () => doorOpen("automations"), here: true })
    const [now, setNow] = createSignal(new Date())
    const timer = setInterval(() => setNow(new Date()), 30_000)
    onCleanup(() => clearInterval(timer))

    provideAutomations({ ...list, now })
    provideSidebarFacts(() => ({
      automationsNext: nextRunMeta(list.records(), now()),
      automationsPaused: allPaused(list.records(), now()),
    }))
  },
})
