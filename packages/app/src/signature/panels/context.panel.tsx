// Context: how full the model's context is (U34A, screens/session-tools/context.tsx), opened from the ring in row 2, from
// the pop-up at the ring and from the Panels menu (no shortcut on the boards).
// The icon set has no ring with an arc, so the glyph is the boards' own drawing (FRAME 4.6; Simulator 320).
import { definePanel } from "../registry/panels"
import { ContextPane } from "../screens/session-tools/context"

export default definePanel({
  id: "context",
  label: "vxs.panels.context",
  glyph: () => (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="5.5" opacity="0.4" />
      <path d="M7 1.5a5.5 5.5 0 0 1 4.6 2.5" />
    </svg>
  ),
  order: 80,
  canOpen: (ctx) => !!ctx.session,
  render: () => <ContextPane />,
})
