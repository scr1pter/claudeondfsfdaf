import type { MarkdownToken } from "./markdown-worker-protocol"

export type RenderedCodeState = {
  language: string
  generation: number
  stableCount: number
  unstable: MarkdownToken[]
  raw: string
}

export function shouldResetCodeTokens(
  previous: RenderedCodeState | undefined,
  next: { language: string; generation: number; stableCount: number; raw: string },
) {
  return (
    !previous ||
    previous.language !== next.language ||
    previous.generation !== next.generation ||
    next.stableCount < previous.stableCount ||
    !next.raw.startsWith(previous.raw)
  )
}

/** Joins each space to the word after it, as the highlighter does when it writes HTML itself. */
export function joinSpaces(tokens: MarkdownToken[]) {
  const joined: MarkdownToken[] = []
  const held: MarkdownToken[] = []
  for (const token of tokens) {
    if (/^[^\S\n]+$/.test(token[0])) {
      held.push(token)
      continue
    }
    if (token[0] === "\n") joined.push(...held, token)
    if (token[0] !== "\n") joined.push([held.map((space) => space[0]).join("") + token[0], token[1]])
    held.length = 0
  }
  return [...joined, ...held]
}
