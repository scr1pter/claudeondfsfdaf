// The Chat board's design tweaks that have no setting in the app (e2e/tools/signature-states/Chat.ts writes them).
// Read in development builds only; production always gets the board's defaults.

const KEY = "vector.signature.tweaks.v1"

export type BoardTweaks = { effort?: boolean; pickers?: "below" | "inside"; attach?: "left" | "right" }

export function boardTweaks(): BoardTweaks {
  if (!import.meta.env.DEV) return {}
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    const value = raw ? (JSON.parse(raw) as unknown) : undefined
    return value && typeof value === "object" ? (value as BoardTweaks) : {}
  } catch {
    return {}
  }
}
