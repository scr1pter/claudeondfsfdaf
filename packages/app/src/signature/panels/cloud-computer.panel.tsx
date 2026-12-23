// Cloud computer: the screen of the run this chat started (U49; Codium board, view=watch and view=control). Offered
// while that run is live; an open tab stays after it, to say how it ended. The Codium board gives it no shortcut.
import { CLOUD_PANE } from "@/features/cloud/hosted/signature-hosted-bar"
import { hostedRunFor } from "@/features/cloud/hosted/hosted-composer"
import { requireServerKey } from "@/utils/session-route"
import { definePanel } from "../registry/panels"
import type { PanelContext } from "../registry/context"
import { CloudComputerPane } from "../screens/cloud-computer/pane"

// A chat's address names its server; an older address names none, and then the chat's id decides.
const run = (ctx: PanelContext) =>
  hostedRunFor(ctx.session?.server ? requireServerKey(ctx.session.server) : undefined, ctx.session?.id)

export default definePanel({
  id: CLOUD_PANE,
  label: "vxs.cloud.title",
  glyph: () => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M2.5 4.25A1.25 1.25 0 0 1 3.75 3h8.5a1.25 1.25 0 0 1 1.25 1.25v5.5A1.25 1.25 0 0 1 12.25 11h-8.5A1.25 1.25 0 0 1 2.5 9.75v-5.5ZM6 13.5h4M8 11v2.5" />
    </svg>
  ),
  order: 60,
  // The chip shows the orbit in the glyph's place (cloud.css).
  badge: (ctx) => {
    const session = run(ctx)
    return session && session.state !== "takeover" ? { orbit: true } : undefined
  },
  canOpen: (ctx) => run(ctx) !== undefined,
  render: () => <CloudComputerPane />,
})
