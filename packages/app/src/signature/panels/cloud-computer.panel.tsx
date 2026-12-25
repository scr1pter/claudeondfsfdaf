// Cloud computer: the screen of the run this chat started (U49; Codium board, view=watch and view=control). Offered
// while that run is live; an open tab stays after it, to say how it ended. The Codium board gives it no shortcut.
import { hostedRunFor } from "@/features/cloud/hosted/hosted-composer"
import { CLOUD_PANE } from "@/features/cloud/hosted/hosted-pane-model"
import { requireServerKey } from "@/utils/session-route"
import { definePanel } from "../registry/panels"
import type { PanelContext } from "../registry/context"
import { CloudGlyph } from "../screens/cloud-computer/glyph"
import { CloudComputerPane } from "../screens/cloud-computer/pane"

// A chat's address names its server; an older address names none, and then the chat's id decides.
const run = (ctx: PanelContext) =>
  hostedRunFor(ctx.session?.server ? requireServerKey(ctx.session.server) : undefined, ctx.session?.id)

export default definePanel({
  id: CLOUD_PANE,
  label: "vxs.cloud.title",
  glyph: () => <CloudGlyph />,
  order: 60,
  // The chip shows the orbit in the glyph's place (cloud.css).
  badge: (ctx) => {
    const session = run(ctx)
    return session && session.state !== "takeover" ? { orbit: true } : undefined
  },
  canOpen: (ctx) => run(ctx) !== undefined,
  render: () => <CloudComputerPane />,
})
