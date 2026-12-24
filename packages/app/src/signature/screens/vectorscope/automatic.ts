// Automatic reviews in one line: what the repository's workflow does now (features/github-agents). Pure words.
import type { AgentsStatus } from "@/features/github-agents/agents-model"
import type { VxsKey } from "../../i18n"

export function automaticReviews(status: AgentsStatus): { on: boolean; words: VxsKey } {
  if (status.workflow === "current")
    return {
      on: true,
      words: status.options?.autoReview ? "vxs.vectorscope.automatic.every" : "vxs.vectorscope.automatic.comment",
    }
  if (status.workflow === "old") return { on: true, words: "vxs.vectorscope.automatic.old" }
  if (status.workflow === "cli-too-old") return { on: false, words: "vxs.vectorscope.automatic.cli" }
  if (!status.canDispatch) return { on: false, words: "vxs.vectorscope.automatic.noAccess" }
  return { on: false, words: "vxs.vectorscope.automatic.off" }
}

/** The repository's Actions secrets on GitHub, or nothing for a name that is not "owner/name". */
export function secretsUrl(repo: string | undefined) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return undefined
  return new URL(`/${repo}/settings/secrets/actions`, "https://github.com").href
}
