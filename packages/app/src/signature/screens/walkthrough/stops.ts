// The quick tour's stops, in order: what each one says and where its card sits beside the place it lights.
import type { VxsKey } from "../../i18n"

export type StopId = "welcome" | 1 | 2 | 3 | 4

export type Stop = {
  id: Exclude<StopId, "welcome">
  title: VxsKey
  body: VxsKey
  /** Which side of the lit place the card is on. */
  side: "above" | "right" | "below"
  /** How the card lines up with the lit place along that side. */
  align: "center" | "end"
}

export const STOPS: readonly Stop[] = [
  { id: 1, title: "vxs.walkthrough.ask.title", body: "vxs.walkthrough.ask.body", side: "above", align: "center" },
  { id: 2, title: "vxs.walkthrough.work.title", body: "vxs.walkthrough.work.body", side: "right", align: "center" },
  { id: 3, title: "vxs.walkthrough.changes.title", body: "vxs.walkthrough.changes.body", side: "below", align: "end" },
  { id: 4, title: "vxs.walkthrough.find.title", body: "vxs.walkthrough.find.body", side: "right", align: "center" },
]

const ORDER: readonly StopId[] = ["welcome", ...STOPS.map((stop) => stop.id)]

export const nextStop = (id: StopId): StopId | "done" => ORDER[ORDER.indexOf(id) + 1] ?? "done"

/** The stop before. Stop 1 stays: the welcome card is left for good. */
export const previousStop = (id: StopId): StopId => ORDER[Math.max(ORDER.indexOf(id) - 1, id === "welcome" ? 0 : 1)]!
