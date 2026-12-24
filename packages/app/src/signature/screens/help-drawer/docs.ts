// The documentation behind the Help drawer: today's entries (features/help/help-retrieval.ts) with the places as the
// redesign draws them. The Documentation tab lists them and the assistant answers from them, so it can never name a
// control the person cannot also read about. Left out: Vector Cloud, which is not part of the redesign, and the entries
// about places it does not have (Overview, agent tabs) or has twice (the editor).
import { findRelevantDocs, helpDocs, renderDocsContext, type HelpDoc } from "@/features/help/help-retrieval"
import type { VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import type { OwnKeys } from "../getting-started/own-keys"
import { spotPlace, spotThere, withKeys, type Spot } from "../getting-started/where"

type Entry = {
  /** Today's entry. */
  id: string
  at: Spot | ((ctx: FrameContext, ownKeys: OwnKeys) => string)
  title?: VxsKey
  /** Only where today's text describes a control that moved. */
  body?: VxsKey
}

export const ENTRIES: Entry[] = [
  { id: "Start here::New session", at: "newSession" },
  { id: "Start here::Work with one agent", at: (ctx) => ctx.t("vxs.where.message.at") },
  { id: "Start here::Manual, Plan and Full access", at: (ctx) => ctx.t("vxs.where.mode.at") },
  { id: "Start here::Work with multiple agents", at: "agents", title: "vxs.help.doc.severalAgents" },
  { id: "Agents::Scheduled runs", at: "automations", body: "vxs.help.doc.automations.body" },
  { id: "Agents::MCP", at: "tools", title: "vxs.help.doc.tools" },
  { id: "Repository tools::Code editor", at: "editor" },
  { id: "Repository tools::Browser", at: "panels", body: "vxs.help.doc.browser.body" },
  { id: "Repository tools::Review changes", at: "changes" },
  { id: "Repository tools::Rewind code + chat", at: "rewind", title: "vxs.where.rewind" },
  { id: "Repository tools::Terminal", at: "terminal", body: "vxs.help.doc.terminal.body" },
  { id: "Everyday flow::Dictation", at: (ctx) => ctx.t("vxs.where.mic.at") },
  { id: "Everyday flow::Push to GitHub or GitLab", at: "push", body: "vxs.help.doc.push.body" },
  { id: "Everyday flow::Vector Local", at: "host", title: "vxs.where.host" },
  {
    id: "Everyday flow::Settings",
    at: (ctx, ownKeys) => withKeys(ctx, ctx.t("vxs.where.settings.at"), ownKeys("settings.open", "mod+comma")),
  },
]

export function drawerDocs(ctx: FrameContext, ownKeys: OwnKeys): HelpDoc[] {
  return ENTRIES.flatMap((entry) => {
    const doc = helpDocs.find((item) => item.id === entry.id)
    if (!doc || (typeof entry.at === "string" && !spotThere(entry.at))) return []
    return [
      {
        ...doc,
        title: entry.title ? ctx.t(entry.title) : doc.title,
        where: typeof entry.at === "function" ? entry.at(ctx, ownKeys) : spotPlace(ctx, entry.at, ownKeys),
        body: entry.body ? ctx.t(entry.body) : doc.body,
      },
    ]
  })
}

/** What the assistant may answer one question from. Empty when nothing matches: it then says so instead of guessing. */
export function contextFor(question: string, docs: HelpDoc[]) {
  return renderDocsContext(
    findRelevantDocs(question, helpDocs.length)
      .flatMap((found) => docs.find((doc) => doc.id === found.id) ?? [])
      .slice(0, 5),
  )
}
