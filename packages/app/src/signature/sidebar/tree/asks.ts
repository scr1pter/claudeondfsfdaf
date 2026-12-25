// The second line of a row whose session waits for the person: what it wants, in the words of the ask (Chat, Browser,
// Brain and Research boards). And of one whose last turn failed.
import type { Part, PermissionRequest, QuestionRequest } from "@vectordevai/sdk/v2/client"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import type { useLanguage } from "@/context/language"
import type { Notification } from "@/context/notification"
import { readable } from "@/context/permission-policy"
import { planCard, planPart } from "@/features/research/research-model"
import { actedSite, askedSite } from "../../composer/asked-site"
import { deniedError } from "../../session/denied-turn"

export function askLine(
  language: Pick<ReturnType<typeof useLanguage>, "t">,
  ask: PermissionRequest | undefined,
  question: QuestionRequest | undefined,
  parts: Record<string, Part[] | undefined>,
) {
  if (ask) {
    const first = ask.patterns?.[0]
    if (ask.permission === "bash" && first)
      return language.t("vxs.tree.row.wants", { command: readable(PermissionPolicy.asked(ask)[0]) })
    // "prompt_source": a file that shapes the agent's own instructions.
    if (["edit", "prompt_source"].includes(ask.permission) && first && ask.patterns.length === 1)
      return language.t("vxs.tree.row.wants.edit", { path: readable(first) })
    const site = askedSite(ask)
    if (site) return language.t("vxs.tree.row.wants.site", { host: site })
    const acted = actedSite(ask)
    return acted ? language.t("vxs.tree.row.wants.act", { host: acted }) : language.t("vxs.tree.row.permission")
  }
  if (!question) return undefined
  const part = planPart(parts[question.tool?.messageID ?? ""], question.tool)
  const plan = part && "metadata" in part.state && planCard(part.state.metadata)
  return language.t(plan ? "vxs.research.plan.waiting" : "vxs.tree.row.question")
}

/** The second line of a row whose last turn failed. One that ended on the person's own Deny did not, as the chat says. */
export function failLine(language: Pick<ReturnType<typeof useLanguage>, "t">, error: unknown) {
  if (!error) return undefined
  const data = typeof error === "object" && "data" in error ? error.data : undefined
  const message = data && typeof data === "object" && "message" in data ? data.message : undefined
  if (typeof message !== "string") return language.t("vxs.tree.row.failed")
  return deniedError(message) ? undefined : message
}

/**
 * The same for a session with unseen notifications: its newest failure, whatever was denied before or after it.
 * `ended` is the error that its last reply ended on.
 */
export function failedLine(
  language: Pick<ReturnType<typeof useLanguage>, "t">,
  unseen: readonly Notification[],
  ended?: unknown,
) {
  return (
    unseen
      .toReversed()
      .flatMap((item) => (item.type === "error" ? (failLine(language, item.error ?? {}) ?? []) : []))[0] ??
    failLine(language, ended)
  )
}
