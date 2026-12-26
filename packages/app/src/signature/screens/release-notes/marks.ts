// Which part of the drawn window a release note is about, read from its own words. A note about anything else gets the
// plain picture.
import type { VxsKey } from "../../i18n"

export type Mark = "sidebar" | "more" | "codium"

const RULES: [mark: Mark, words: RegExp][] = [
  ["codium", /\bring\b[^]*\bCodium\b|\bCodium\b[^]*\bring\b/],
  ["more", /\b(?:under|from|in) More\b/],
  ["sidebar", /\bsidebar\b/i],
]

export const MARK_LABEL: Record<Mark, VxsKey> = {
  sidebar: "vxs.releaseNotes.art.sidebar",
  more: "vxs.releaseNotes.art.more",
  codium: "vxs.releaseNotes.art.codium",
}

export function markFor(note: { title: string; description: string }) {
  const text = `${note.title}\n${note.description}`
  return RULES.find(([, words]) => words.test(text))?.[0]
}

/** "2.0.0" reads "2.0", as the board writes it; a patch keeps its number. */
export const shortVersion = (version: string) => version.replace(/^(\d+\.\d+)\.0$/, "$1")
