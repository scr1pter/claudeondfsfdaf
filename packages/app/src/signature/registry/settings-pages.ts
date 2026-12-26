// Settings pages, one file per page in signature/settings/pages/<id>.page.tsx. The Settings place draws the nav from
// this list, and Search's Settings group reads the search index ("Settings › page › section").
import type { Component } from "solid-js"
import type { FrameContext } from "./context"
import { collect, type Glyph, type VxsKey } from "./common"

export type SettingsSearchEntry = {
  section: VxsKey
  /** A row of that section, found by its own name. Its address is the section's. */
  row?: VxsKey
  keywords: string[]
  /** False: no search result, because its page does not draw it for this person (settings/facts.ts). */
  visible?(): boolean
}

export type SettingsPageDefinition = {
  id: string
  label: VxsKey
  /** Nav group heading. Pages of one group sit together, in `order`. */
  group: VxsKey
  order: number
  glyph: Glyph
  component: Component
  search: SettingsSearchEntry[]
  /**
   * False: no row, no search result, and its address opens General. `settingsEntry(id)` brings the rule of the account,
   * the computer and the engine (settings/facts.ts); a page adds its own only when it needs more.
   */
  visible?(ctx: FrameContext): boolean
}

export function defineSettingsPage(def: SettingsPageDefinition): SettingsPageDefinition {
  return def
}

/** The pages this person has now. The navigation, Search and the route all ask this. */
export function visibleSettingsPages(pages: readonly SettingsPageDefinition[], ctx: FrameContext) {
  return pages.filter((page) => page.visible?.(ctx) ?? true)
}

/** What of a page this person can find. Search and the navigation's filter both ask this. */
export const searchable = (page: SettingsPageDefinition) => page.search.filter((entry) => entry.visible?.() ?? true)

export type SettingsNavGroup = { group: VxsKey; pages: SettingsPageDefinition[] }

/** Pages grouped for the nav. Groups appear in the order of their first page. */
export function settingsNav(pages: readonly SettingsPageDefinition[]): SettingsNavGroup[] {
  const groups = new Map<VxsKey, SettingsNavGroup>()
  for (const page of pages) {
    const group = groups.get(page.group) ?? { group: page.group, pages: [] }
    group.pages.push(page)
    groups.set(page.group, group)
  }
  return [...groups.values()]
}

/** A query's words, split as the texts are: "Always-allowed apps" is three. */
export const searchWords = (query: string) =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

export type SettingsSearchHit = { page: string; label: VxsKey; section: VxsKey; score: number }

/**
 * Settings sections matching a query: every word must start a word of the page label, section label or a keyword.
 * `t` resolves copy keys, so matching follows the user's language. Best matches first.
 */
export function searchSettings(
  pages: readonly SettingsPageDefinition[],
  query: string,
  t: (key: VxsKey) => string,
): SettingsSearchHit[] {
  const words = searchWords(query)
  if (!words.length) return []
  const hits: SettingsSearchHit[] = []
  for (const page of pages) {
    for (const entry of searchable(page)) {
      const haystack = searchWords(
        [t(page.label), t(entry.section), entry.row ? t(entry.row) : "", ...entry.keywords].join(" "),
      )
      if (!words.every((word) => haystack.some((token) => token.startsWith(word)))) continue
      const exact = words.filter((word) => haystack.includes(word)).length
      hits.push({ page: page.id, label: page.label, section: entry.section, score: exact * 2 + words.length })
    }
  }
  return hits.sort((a, b) => b.score - a.score)
}

export type SettingsPageRegistry = ReturnType<typeof createSettingsPageRegistry>

export function createSettingsPageRegistry(defs: readonly SettingsPageDefinition[]) {
  const list = collect("settings page", defs)
  return {
    list: () => list,
    get: (id: string) => list.find((page) => page.id === id),
    nav: () => settingsNav(list),
    search: (query: string, t: (key: VxsKey) => string) => searchSettings(list, query, t),
  }
}
