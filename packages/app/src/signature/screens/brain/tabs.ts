// The Memory page's tabs, and the parts of each that Search and the address can open. Pure: the page file reads it at
// start, before the page itself is loaded.
import type { VxsKey } from "../../i18n"
import { settingsShown } from "../../settings/facts"

export type BrainTab = "memory" | "skills" | "insights" | "documents" | "backup"

export const BRAIN_TABS: readonly { value: BrainTab; label: VxsKey }[] = [
  { value: "memory", label: "vxs.brain.tab.memory" },
  { value: "skills", label: "vxs.brain.tab.skills" },
  { value: "insights", label: "vxs.brain.tab.insights" },
  { value: "documents", label: "vxs.brain.tab.documents" },
  { value: "backup", label: "vxs.brain.tab.backup" },
]

export const BRAIN_SECTIONS: readonly {
  section: VxsKey
  tab: BrainTab
  keywords: string[]
  /** The settings of the section, each found by its own name. */
  rows?: VxsKey[]
  /** False: the page does not draw it for this person, and Search does not find it. */
  visible?(): boolean
}[] = [
  {
    section: "vxs.brain.section.memory",
    tab: "memory",
    keywords: [
      "remember",
      "learn",
      "lesson",
      "decision",
      "preference",
      "fact",
      "pinned",
      "archived",
      "about you",
      "formats",
      "workflow",
      "what you mean",
      "tools",
      "sources",
      "style",
    ],
    rows: ["vxs.brain.memory.learn", "vxs.brain.about.model"],
  },
  {
    section: "vxs.brain.section.review",
    tab: "memory",
    keywords: ["review memory", "vectorscope", "checks"],
    visible: () => settingsShown("reviewMemory"),
  },
  { section: "vxs.brain.section.transfer", tab: "memory", keywords: ["export", "import", "markdown", "json"] },
  { section: "vxs.brain.section.erase", tab: "memory", keywords: ["tidy", "erase", "duplicates", "forget"] },
  { section: "vxs.brain.section.skills.review", tab: "skills", keywords: ["skill", "draft", "approve", "learned"] },
  { section: "vxs.brain.section.skills.used", tab: "skills", keywords: ["skill", "loads", "versions"] },
  {
    section: "vxs.brain.section.insights.sizes",
    tab: "insights",
    keywords: ["workflow", "defaults", "effort", "subagents", "explore", "light", "standard", "thorough"],
  },
  {
    section: "vxs.brain.section.documents",
    tab: "documents",
    keywords: ["documents", "spec", "runbook", "pdf", "docs folder", "requirements"],
  },
  {
    section: "vxs.brain.section.helpers",
    tab: "documents",
    keywords: ["helpers", "bootstrap", "suggest records", "codium"],
  },
  { section: "vxs.brain.section.research", tab: "documents", keywords: ["deep research", "report", "sources"] },
  {
    section: "vxs.brain.section.search",
    tab: "documents",
    keywords: ["search by meaning", "search model", "download", "embedding"],
  },
  {
    section: "vxs.brain.section.backup",
    tab: "backup",
    keywords: ["backup", "vault", "nightly", "github"],
    rows: ["vxs.brain.backup.where", "vxs.brain.backup.repository", "vxs.brain.backup.nightly"],
  },
  { section: "vxs.brain.section.versions", tab: "backup", keywords: ["restore", "versions"] },
  { section: "vxs.brain.section.code", tab: "backup", keywords: ["recovery code", "delete the vault"] },
]

/** The tab a section of the address is on: a section's copy key, or a tab's name, as a session's chips ask for it. */
export function sectionTab(section: string | undefined) {
  return BRAIN_SECTIONS.find((item) => item.section === section)?.tab ?? requestedTab(section)
}

/** The tab today's names for the page's sections open. */
export function requestedTab(tab: string | undefined): BrainTab | undefined {
  if (tab === "about") return "memory"
  if (tab === "workflow") return "insights"
  if (tab === "research" || tab === "model") return "documents"
  return BRAIN_TABS.find((item) => item.value === tab)?.value
}
