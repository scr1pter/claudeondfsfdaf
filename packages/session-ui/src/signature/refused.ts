import { vxsNotDone, vxsRefusedBy } from "./copy"

export type Refusal = keyof typeof vxsRefusedBy

const rejected = "The user rejected permission to use this specific tool call"

/** Who refused a tool step its permission. The engine says it only in the step's error (core's `PermissionV1`). */
export function refusal(state: { status: string; error?: unknown }): Refusal | undefined {
  if (state.status !== "error" || typeof state.error !== "string") return
  const error = state.error.replace(/^Error:\s*/, "").trim()
  if (error === `${rejected}.`) return "person"
  // With words for the model: an ask that nobody answered in time is declined this way too.
  if (error.startsWith(`${rejected} with the following feedback:`)) return "unanswered"
  if (error.startsWith("A permission rule denies ")) return "rule"
}

/** What a refused step says in its row, such as "Not read: you denied it". */
export function refusedTitle(tool: string, by: Refusal) {
  return `${vxsNotDone[tool] ?? "Not run"}: ${vxsRefusedBy[by]}`
}
