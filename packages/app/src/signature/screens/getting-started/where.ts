// Where things are: the one list behind Getting started's guide and the Help drawer's documentation, so the two never
// disagree. Each line names a control as this version of the app draws it. The plan and artifacts panes and the
// Automations place come with later files: their lines change by themselves once those are registered.
import { hasDoor } from "../../frame/doors"
import type { VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import { panels } from "../../registry/load.glob"
import { shortcut } from "../../sidebar/keys"

export type Spot = "newSession" | "agents" | "editor" | "panels" | "changes" | "rewind" | "terminal" | "automations" | "tools" | "push" | "host"

/** The guide's order (More board; its Deploy row is not part of the app). */
export const SPOTS: Spot[] = [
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
]

const KEYS: Partial<Record<Spot, [mac: string, other: string]>> = {
  newSession: ["⌘N", "Ctrl+N"],
  changes: ["⇧⌘R", "Ctrl+Shift+R"],
  terminal: ["⌃`", "Ctrl+`"],
}

const allPanes = () => panels.get("plan") !== undefined && panels.get("artifacts") !== undefined

export function spotTitle(ctx: FrameContext, spot: Spot) {
  return ctx.t(spot === "panels" && !allPanes() ? "vxs.where.panels.today" : `vxs.where.${spot}`)
}

export function spotPlace(ctx: FrameContext, spot: Spot) {
  const key: VxsKey =
    spot === "automations" && !hasDoor("automations") ? "vxs.where.automations.today" : `vxs.where.${spot}.at`
  const keys = KEYS[spot]
  return ctx.t(key, keys && { keys: shortcut(ctx, keys[0], keys[1]) })
}
