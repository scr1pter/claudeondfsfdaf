// Sources: deep research's sources, offered only once the session has a research run (B16).
import { createEffect, createRoot, createSignal, onCleanup } from "solid-js"
import { useSync } from "@/context/sync"
import { useRunGroups } from "@/features/research/research-rows"
import { definePanel } from "../registry/panels"
import { PanelSlot, panelFacts } from "../session/panel-slots"

// The session's newest run is at work: the chip shows the orbit in the glyph's place (features/research/signature.css).
const [working, setWorking] = createRoot(() => createSignal(false))

export default definePanel({
  id: "sources",
  label: "vxs.panels.sources",
  glyph: "globe",
  order: 90,
  badge: () => (working() ? { orbit: true } : undefined),
  hold: (ctx) => {
    const sync = useSync()
    const groups = useRunGroups(() => ctx.session?.id ?? "")
    createEffect(() => {
      const id = ctx.session?.id
      const run = groups().at(-1)
      const busy = (session?: string) => !!session && sync().data.session_working(session)
      setWorking(
        !!run && (run.tasks.some((task) => busy(task.session)) || (!run.reported && run.current !== false && busy(id))),
      )
    })
    onCleanup(() => setWorking(false))
  },
  canOpen: (ctx) => !!ctx.session && panelFacts.research,
  render: () => <PanelSlot id="sources" />,
})
