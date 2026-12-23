// Where things are: the one list behind Getting started's guide and the Help drawer's documentation, so the two never
// disagree. Each line names a control as this version of the app draws it. The plan and artifacts panes and the
// Automations place come with later files: their lines change by themselves once those are registered.
import { hasDoor } from "../../frame/doors"
import type { VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import { shortcut } from "../../sidebar/keys"

/** The guide's order (More board; its Deploy row is not part of the app). */
export const SPOTS = [
  "newSession",
  "agents",
  "editor",
  "panels",
  "changes",
  "rewind",
  "terminal",
  "automations",
  "tools",
  "push",
  "host",
] as const

export type Spot = (typeof SPOTS)[number]

const KEYS: Partial<Record<Spot, [mac: string, other: string]>> = {
  newSession: ["⌘N", "Ctrl+N"],
  changes: ["⇧⌘R", "Ctrl+Shift+R"],
  terminal: ["⌃`", "Ctrl+`"],
}

/** `panes`: the plan and artifacts panes are there, so the Panels button offers what the board's words say. */
export function spotTitle(ctx: FrameContext, spot: Spot, panes: boolean) {
  return ctx.t(spot === "panels" && !panes ? "vxs.where.panels.today" : `vxs.where.${spot}`)
}

export function spotPlace(ctx: FrameContext, spot: Spot) {
  const key: VxsKey =
    spot === "automations" && !hasDoor("automations") ? "vxs.where.automations.today" : `vxs.where.${spot}.at`
  const keys = KEYS[spot]
  return ctx.t(key, keys && { keys: shortcut(ctx, keys[0], keys[1]) })
}
