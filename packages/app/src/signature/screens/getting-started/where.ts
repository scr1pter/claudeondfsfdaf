// Where things are: the one list behind Getting started's guide and the Help drawer's documentation, so the two never
// disagree. Each line names a control as this version of the app draws it. The plan pane and the Automations place come
// with later files: the one's line changes and the other's appears by itself once they are registered.
import { hasDoor } from "../../frame/doors"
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
  agents: ["⇧⌘W", "Ctrl+Shift+W"],
  changes: ["⇧⌘R", "Ctrl+Shift+R"],
  terminal: ["⌃`", "Ctrl+`"],
}

/** Whether there is anything to point at yet. */
export const spotThere = (spot: Spot) => spot !== "automations" || hasDoor("automations")

/** `plan`: the plan pane is there, so the Panels button offers what the board's words say. */
export function spotTitle(ctx: FrameContext, spot: Spot, plan: boolean) {
  return ctx.t(spot === "panels" && !plan ? "vxs.where.panels.today" : `vxs.where.${spot}`)
}

export function spotPlace(ctx: FrameContext, spot: Spot) {
  const keys = KEYS[spot]
  return ctx.t(`vxs.where.${spot}.at`, keys && { keys: shortcut(ctx, keys[0], keys[1]) })
}
