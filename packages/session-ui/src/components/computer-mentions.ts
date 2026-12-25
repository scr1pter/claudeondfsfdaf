import type { Part } from "@vectordevai/sdk/v2"
import { Hands } from "@vectordevai/core/computer/hands"

/**
 * The visible text of each computer pill a message was sent with ("@Hands", "@Notes"), in order. Only the synthetic
 * marker the composer adds counts; typed "@" text never makes a pill.
 */
export function computerMentions(parts: readonly Part[] | undefined): string[] {
  return (parts ?? []).flatMap((part) => {
    if (part.type !== "text" || part.synthetic !== true || part.text !== "") return []
    const marker: unknown = part.metadata?.[Hands.MARKER]
    if (!marker || typeof marker !== "object" || !("kind" in marker)) return []
    if (marker.kind === "feature") return [`@${Hands.MENTION}`]
    if (marker.kind === "app" && "name" in marker && typeof marker.name === "string" && marker.name)
      return [`@${marker.name}`]
    return []
  })
}

/** Where each mention stands in the text: the next whole-word match no other pill holds. One without is left out. */
export function mentionRanges(
  text: string,
  mentions: readonly string[],
  taken: readonly { start: number; end: number }[],
) {
  return mentions.reduce<{ start: number; end: number }[]>((found, mention) => {
    const next = (from: number): number | undefined => {
      const start = text.indexOf(mention, from)
      if (start === -1) return
      const end = start + mention.length
      const whole = !/[\p{L}\p{N}_]/u.test(text[end] ?? "") && !/[\p{L}\p{N}_]/u.test(text[start - 1] ?? "")
      if (whole && !taken.some((item) => start < item.end && end > item.start)) return start
      return next(start + 1)
    }
    const start = next(found.at(-1)?.end ?? 0)
    return start === undefined ? found : [...found, { start, end: start + mention.length }]
  }, [])
}
