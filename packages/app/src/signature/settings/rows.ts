// The Settings pages this person has and the rows that lead to them. The navigation and the search palette both read
// this, so they never disagree.
import { signatureSample } from "../data/sample"
import type { FrameContext } from "../registry/context"
import { settingsPages } from "../registry/load.glob"
import { visibleSettingsPages } from "../registry/settings-pages"
import { settingsShown } from "./facts"
import { settingsRows } from "./search-index"

export const shownSettingsPages = (ctx: FrameContext) => visibleSettingsPages(settingsPages.list(), ctx)

export function shownSettingsRows(ctx: FrameContext) {
  return settingsRows(
    shownSettingsPages(ctx),
    // A page nobody has built yet has a row too: it opens today's dialog.
    (id) => !settingsPages.get(id) && settingsShown(id),
    // The boards' sample draws the finished navigation.
    (id) => !!signatureSample().settings || !!settingsPages.get(id),
  )
}
