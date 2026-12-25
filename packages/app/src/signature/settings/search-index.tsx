// Every Settings page's place in the navigation: its label, group, order, glyph and the words that find it. Pure, so
// the navigation, the search palette and the tests read the same list. A page file (settings/pages/<id>.page.tsx)
// spreads its entry into defineSettingsPage, so a label or an order is written here once.
import type { Glyph, VxsKey } from "../registry/common"
import { settingsShown } from "./facts"
import { searchSettings, searchWords, type SettingsPageDefinition } from "../registry/settings-pages"

const personal = "vxs.settings.group.personal" as const
const agents = "vxs.settings.group.agents" as const
const workspace = "vxs.settings.group.workspace" as const
const more = "vxs.settings.group.more" as const

type CatalogueEntry = {
  id: string
  label: VxsKey
  group: VxsKey
  order: number
  glyph: Glyph
  keywords: string
  /** A page with no row of its own: the row of this page is selected while it is open. */
  within?: string
}

/** The board's rows in the board's order (Settings-More, which has every row). */
export const settingsCatalogue = [
  {
    id: "account",
    label: "vxs.settings.page.account",
    group: personal,
    order: 100,
    glyph: "user",
    keywords: "profile email plan billing codium usage sign in sign out invoices subscription delete",
  },
  {
    id: "roadmap",
    label: "vxs.settings.page.roadmap",
    group: personal,
    order: 110,
    glyph: "settings-roadmap",
    keywords: "roadmap vote ballot ideas nominate features what vector builds next",
  },
  {
    id: "remote",
    label: "vxs.settings.page.remote",
    group: personal,
    order: 120,
    glyph: "settings-remote",
    keywords: "remote phone mobile pair access qr passkey devices",
  },
  {
    id: "everywhere",
    label: "vxs.settings.page.everywhere",
    group: personal,
    order: 125,
    glyph: "branch",
    keywords: "vector everywhere jobs slack linear jira issues allowed repositories this computer takes jobs",
  },
  {
    id: "production",
    label: "vxs.settings.page.production",
    group: personal,
    order: 130,
    glyph: "settings-production",
    keywords: "production release guard on call ship desk incidents rollback domains health checks monitors",
  },
  {
    id: "general",
    label: "vxs.settings.page.general",
    group: personal,
    order: 140,
    glyph: "sliders",
    keywords:
      "steer queue follow-up stop crash diagnostics usage counts restore defaults judge routing verified terminal shell privacy second opinion",
  },
  {
    id: "memory",
    label: "vxs.settings.page.memory",
    group: personal,
    order: 150,
    glyph: "brain",
    keywords:
      "memory documents remember forget rules skills learned workflow insights research backup vault recovery code",
  },
  {
    id: "local",
    label: "vxs.settings.page.local",
    group: personal,
    order: 160,
    glyph: "settings-server",
    keywords: "local model server offline roles jobs network log web access company policy",
  },
  {
    id: "usage",
    label: "vxs.settings.page.usage",
    group: personal,
    order: 170,
    glyph: "status",
    keywords: "usage streak codium activity heatmap notify percent month",
  },
  {
    id: "spend",
    label: "vxs.settings.page.spend",
    group: personal,
    order: 180,
    glyph: "shield",
    keywords: "spend limit budget cost cap ceiling",
  },
  {
    id: "github",
    label: "vxs.settings.page.github",
    group: agents,
    order: 200,
    glyph: "settings-github",
    keywords: "github actions workflow vector mentions schedules repository bindings",
  },
  {
    id: "subagents",
    label: "vxs.settings.page.subagents",
    group: agents,
    order: 210,
    glyph: "settings-agents",
    keywords:
      "subagents and subagent specialists explore review test debug security performance workflows playbooks limits parallel connected tools",
  },
  {
    id: "playbooks",
    label: "vxs.settings.page.playbooks",
    group: agents,
    order: 215,
    glyph: "settings-agents",
    keywords: "subagents and subagent specialists playbooks workflows saved workflows",
    within: "subagents",
  },
  {
    id: "hands",
    label: "vxs.settings.page.hands",
    group: agents,
    order: 220,
    glyph: "hands",
    keywords:
      "hands computer use my computer desktop control screen recording screenshots mouse allowed blocked apps keep my screen from models that may train on it training",
  },
  {
    id: "providers",
    label: "vxs.settings.page.providers",
    group: agents,
    order: 230,
    glyph: "providers",
    keywords: "provider api key connect custom base url credentials",
  },
  {
    id: "zdr",
    label: "vxs.settings.page.zdr",
    group: agents,
    order: 235,
    glyph: "shield",
    keywords:
      "use zero data retention for everything let the agent use the web zdr retention agreements addendum attestation providers",
  },
  {
    id: "models",
    label: "vxs.settings.page.models",
    group: agents,
    order: 240,
    glyph: "models",
    keywords: "model picker codium auto review vectorscope jobs routing",
  },
  {
    id: "review",
    label: "vxs.settings.page.review",
    group: agents,
    order: 245,
    glyph: "vectorscope",
    keywords: "vectorscope reviews code review model",
    within: "models",
  },
  {
    id: "servers",
    label: "vxs.settings.page.servers",
    group: agents,
    order: 250,
    glyph: "settings-server",
    keywords: "environment variables servers ports connection wsl",
  },
  {
    id: "trust",
    label: "vxs.settings.page.trust",
    group: workspace,
    order: 300,
    glyph: "circle-check",
    keywords: "decide what a repository may run trust repository permissions security project settings vector.json",
  },
  {
    id: "permissions",
    label: "vxs.settings.page.permissions",
    group: workspace,
    order: 305,
    glyph: "shield",
    keywords: "allow always approvals tool permissions ask deny",
  },
  {
    id: "shortcuts",
    label: "vxs.settings.page.shortcuts",
    group: workspace,
    order: 310,
    glyph: "keyboard",
    keywords: "keyboard shortcuts keys bindings hotkeys",
  },
  {
    id: "notifications",
    label: "vxs.settings.page.notifications",
    group: workspace,
    order: 320,
    glyph: "status",
    keywords: "notifications sound alerts phone push quiet hours",
  },
  {
    id: "accessibility",
    label: "vxs.settings.page.accessibility",
    group: workspace,
    order: 330,
    glyph: "glasses",
    keywords: "readable by default accessibility motion contrast scale focus screen reader",
  },
  {
    id: "appearance",
    label: "vxs.settings.page.appearance",
    group: workspace,
    order: 340,
    glyph: "settings-appearance",
    keywords: "appearance frame flush inset density translucent sidebar tabs rail",
  },
  {
    id: "browser",
    label: "vxs.settings.page.browser",
    group: workspace,
    order: 350,
    glyph: "settings-browser",
    keywords: "browser sites cookies sign-ins links local servers checks",
  },
  {
    id: "about",
    label: "vxs.settings.page.about",
    group: more,
    order: 400,
    glyph: "settings-updates",
    keywords: "update version about restart release changelog license",
  },
] as const satisfies readonly CatalogueEntry[]

export type SettingsPageId = (typeof settingsCatalogue)[number]["id"]

const catalogue: readonly CatalogueEntry[] = settingsCatalogue
const byId = new Map(catalogue.map((entry) => [entry.id, entry]))

/** What a page file spreads into defineSettingsPage: `defineSettingsPage({ ...settingsEntry("general"), ... })`. */
export function settingsEntry(id: SettingsPageId) {
  const entry = byId.get(id)!
  return {
    id: entry.id,
    label: entry.label,
    group: entry.group,
    order: entry.order,
    glyph: entry.glyph,
    visible: () => settingsShown(entry.id),
  }
}

/** Names other surfaces use for a page: today's `computer` tab, and the ids on the boards. */
const aliases: Record<string, SettingsPageId | undefined> = {
  computer: "hands",
  env: "servers",
  keys: "shortcuts",
  notify: "notifications",
  a11y: "accessibility",
  updates: "about",
  agents: "subagents",
  vectorscope: "review",
}

/** `/place/settings/<page>/<section>`: the page and section the rest of the address names. No page is General. */
export function parseSettingsRest(rest: string) {
  const [page = "", ...section] = rest.split("/")
  // Ids and copy keys need no escapes, so nothing is decoded (a stray "%" would throw).
  const id = page || "general"
  return { page: aliases[id] ?? id, section: section.join("/") || undefined }
}

/** The rest of the address for a page, or for one section of it (the section's copy key, as in the page's `search`). */
export function settingsRest(page: string, section?: VxsKey) {
  return section ? `${page}/${section}` : page
}

/** The row that is selected while `page` is open: its own, or the one of the page it sits in. */
export const settingsRow = (page: string, rows: readonly { id: string }[] = []) =>
  rows.some((row) => row.id === page) ? page : (byId.get(page)?.within ?? page)

/** The navigation beside the page: as wide as the sidebar starts (Settings-General shell=takeover). */
const NAV = { width: 300, min: 224, rail: 52, page: 560 }

/** Whether the navigation is the icon rail in a window this wide: a page and the narrowest navigation no longer fit. */
export const settingsRail = (window: number) => window < 744

/** The navigation's width. In a narrow window it gives way before the page does. No board draws one. */
export const settingsNavWidth = (window: number) =>
  settingsRail(window) ? NAV.rail : Math.min(NAV.width, Math.max(NAV.min, window - NAV.page))

export type SettingsRow = Pick<SettingsPageDefinition, "id" | "label" | "group" | "order" | "glyph">

/**
 * The navigation's rows: the pages given, with the catalogue's label, group and order. `unbuilt` says whether a row of the
 * catalogue with no page file shows; it opens today's dialog. A page that sits in another one (Playbooks in Agents) has
 * no row, but until that other page is there (`there`) it has its own, or nothing would lead to it.
 */
export function settingsRows(
  pages: readonly SettingsPageDefinition[],
  unbuilt: (id: string) => boolean = () => false,
  there: (id: string) => boolean = () => true,
): SettingsRow[] {
  const built = new Set(pages.map((page) => page.id))
  return [
    ...catalogue.filter((entry) =>
      entry.within ? built.has(entry.id) && !there(entry.within) : built.has(entry.id) || unbuilt(entry.id),
    ),
    ...pages.filter((page) => !byId.has(page.id)),
  ].sort((a, b) => a.order - b.order)
}

/**
 * The rows a query leaves, grouped. A row stays when its label, group or keywords contain the query (as on the board),
 * or when one of its page's sections matches (the page's own `search` list, as in the search palette).
 */
export function filterSettingsRows(
  rows: readonly SettingsRow[],
  pages: readonly SettingsPageDefinition[],
  query: string,
  t: (key: VxsKey) => string,
): { group: VxsKey; pages: SettingsRow[] }[] {
  const text = query.trim().toLowerCase()
  const asked = searchWords(text)
  const hits = new Set(searchSettings(pages, text, t).map((hit) => settingsRow(hit.page, rows)))
  const groups = new Map<VxsKey, SettingsRow[]>()
  for (const row of rows) {
    const words = `${t(row.label)} ${t(row.group)} ${byId.get(row.id)?.keywords ?? ""}`.toLowerCase()
    const named = asked.length > 0 && asked.every((word) => searchWords(words).some((item) => item.startsWith(word)))
    if (text && !words.includes(text) && !named && !hits.has(row.id)) continue
    groups.set(row.group, [...(groups.get(row.group) ?? []), row])
  }
  return [...groups].map(([group, pages]) => ({ group, pages }))
}
