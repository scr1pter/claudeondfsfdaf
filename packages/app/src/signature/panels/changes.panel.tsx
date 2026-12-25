// Changes: today's review panel, kept (BLEND 5). The id stays `review`, the tab today's sessions persist.
import { createEffect, onCleanup } from "solid-js"
import { useChangedFiles } from "@/components/session/use-session-header-state"
import { definePanel } from "../registry/panels"
import { PanelSlot, panelFacts, setPanelFacts } from "../session/panel-slots"

export default definePanel({
  id: "review",
  label: "vxs.panels.changes",
  glyph: "review",
  shortcut: "mod+shift+r",
  order: 10,
  width: 537,
  chat: 600,
  // The header's own count, there before the panel was ever open.
  hold: (ctx) => {
    const files = useChangedFiles(() => ctx.session?.id)
    createEffect(() => setPanelFacts("changes", files() || undefined))
    onCleanup(() => setPanelFacts("changes", undefined))
  },
  // The chip counts what the list shows; the Panels menu says the header's number, the working tree's count.
  badge: (_, place) => {
    const count = (place === "chip" ? panelFacts.listed : undefined) ?? panelFacts.changes
    return count ? { text: String(count) } : undefined
  },
  canOpen: (ctx) => !!ctx.session && panelFacts.review,
  render: () => <PanelSlot id="review" />,
})
