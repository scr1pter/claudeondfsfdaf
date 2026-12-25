// What the Memory page works out on its own, without Solid or the app: ages, inline code, and the words the engine's
// data has no sentence for. Everything else comes from the memory-*-model.ts files under components/settings-v2.

const DAY = 86_400_000

/** Whole days since `at`, never negative. */
export function days(at: number, now = Date.now()) {
  return Math.max(0, Math.floor((now - at) / DAY))
}

/** Typographic apostrophes and quotes, for sentences written before the boards used them. */
export function typographic(text: string) {
  return text
    .replace(/"(?=\S)([^"]*[^"\s])"/g, "“$1”")
    .replace(/(\w)'(\w)/g, "$1’$2")
    .replace(/(^|[\s(“])'(?=\w)/g, "$1‘")
    .replace(/(\w)'(?=\s|$|[.,;:!?)”])/g, "$1’")
}

/** Text split at its backticks, so commands draw in the code font. An unpaired backtick stays text. */
export function codeParts(text: string): { text: string; code: boolean }[] {
  const parts = text.split("`")
  if (parts.length % 2 === 0) return [{ text, code: false }]
  return parts.map((part, index) => ({ text: part, code: index % 2 === 1 })).filter((part) => part.text !== "")
}

export type MemorySource = "typed" | "session" | "failing" | "passing"

/** Which of the page's sources an item's evidence names. Nothing when it names none of them. */
export function memorySource(
  entry: { origin: string; kind: string },
  evidence: readonly { type: string; quote?: string }[],
): MemorySource | undefined {
  if (entry.origin !== "agent") return undefined
  if (evidence.some((item) => item.type === "check")) return entry.kind === "failure" ? "failing" : "passing"
  if (evidence.some((item) => item.type === "user" || (item.type === "message" && item.quote?.trim()))) return "typed"
  if (evidence.some((item) => item.type === "message")) return "session"
  return undefined
}

/** The memory groups of the In use list, in the order the page shows them. */
export function memoryGroups<T extends { pinned: boolean; origin: string; createdAt?: number; updatedAt: number }>(
  entries: readonly T[],
) {
  const newest = entries.toSorted((a, b) => (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt))
  return {
    pinned: newest.filter((entry) => entry.pinned),
    learned: newest.filter((entry) => !entry.pinned && entry.origin !== "file"),
    files: newest.filter((entry) => !entry.pinned && entry.origin === "file"),
  }
}

/** The step a key moves to in a row of tabs, or undefined for a key that moves nothing. */
export function tabStep(key: string, index: number, count: number) {
  if (key === "ArrowRight") return (index + 1) % count
  if (key === "ArrowLeft") return (index - 1 + count) % count
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return undefined
}

/** "Nov 3", as the lists show a day. */
export function shortDate(at: number) {
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}
