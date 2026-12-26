// Where things are: the one list behind Getting started's guide and the Help drawer's documentation, so the two never
// disagree. Each line names a control as this version of the app draws it. The plan pane and the Automations place come
// with later files: the one's line changes and the other's appears by itself once they are registered.
import { hasDoor } from "../../frame/doors"
import type { FrameContext } from "../../registry/context"
import type { OwnKeys } from "./own-keys"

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

/** The command that does the same, and its default keys. */
const COMMANDS: Partial<Record<Spot, [command: string, standard: string]>> = {
  newSession: ["session.new", "mod+n"],
  agents: ["workspace.new", "mod+shift+w"],
  changes: ["review.toggle", "mod+shift+r"],
  terminal: ["terminal.toggle", "ctrl+`"],
}

/** Whether there is anything to point at yet. */
export const spotThere = (spot: Spot) => spot !== "automations" || hasDoor("automations")

/** `plan`: the plan pane is there, so the Panels button offers what the board's words say. */
export function spotTitle(ctx: FrameContext, spot: Spot, plan: boolean) {
  return ctx.t(spot === "panels" && !plan ? "vxs.where.panels.today" : `vxs.where.${spot}`)
}

export function spotPlace(ctx: FrameContext, spot: Spot, ownKeys: OwnKeys) {
  const command = COMMANDS[spot]
  return withKeys(ctx, ctx.t(`vxs.where.${spot}.at`), command ? ownKeys(command[0], command[1]) : "")
}

/** A place, and the keys that lead there too, if there are any. */
export const withKeys = (ctx: FrameContext, place: string, keys: string) =>
  keys ? ctx.t("vxs.where.orKeys", { place, keys }) : place
