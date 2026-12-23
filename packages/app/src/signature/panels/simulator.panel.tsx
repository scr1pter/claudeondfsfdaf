// iOS Simulator beside the chat (Simulator board; build/features/simulator.md). Offered only where the desktop has
// it: a Mac with Xcode and a project whose engine runs on that Mac.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { simulatorFacts } from "@/features/simulator/store"
import { useLanguage } from "@/context/language"
import { definePanel } from "../registry/panels"
import { StateGlyph } from "../screens/simulator/glyph"
import { SimulatorPane } from "../screens/simulator/pane"

// While Vector uses the simulator the pane's chip draws the orbit in the glyph's place; the Panels menus keep the phone
// (simulator.css shows one or the other).
function Glyph() {
  const language = useLanguage()
  return (
    <span data-vxs-simulator-glyph data-using={simulatorFacts.using ? "" : undefined}>
      <VxsIcon name="device-phone" size={14} />
      <span
        data-slot="using"
        role={simulatorFacts.using ? "img" : undefined}
        aria-label={simulatorFacts.using ? language.t("vxs.simulator.using") : undefined}
      >
        <StateGlyph kind="running" size={10} />
      </span>
    </span>
  )
}

export default definePanel({
  id: "simulator",
  label: "vxs.simulator.title",
  glyph: Glyph,
  shortcut: "mod+alt+5",
  order: 50,
  canOpen: (ctx) => !!ctx.session && simulatorFacts.offered,
  render: (ctx) => <SimulatorPane ctx={ctx} />,
})
