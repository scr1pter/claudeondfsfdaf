import { Effect } from "effect"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { ModelPlans } from "@vectordevai/core/model-plans"
import { VectorAccount } from "@vectordevai/core/vector-account"
import { Auth } from "@/auth"
import { effectCmd } from "../effect-cmd"
import { UI } from "../ui"
import { tokenMarked } from "../vector-account"

/**
 * The roadmap vote line (WP A34): only when the signed-in account's status lists the vote and its plan includes it, as
 * the desktop's Roadmap vote tab shows (roadmapTab); nothing otherwise. vectordev.ai still decides every vote.
 */
export function codiumVoteLine(status: ModelPlanStatus.Status) {
  if (!status.signedIn || status.error || !status.plan) return undefined
  if (!status.listed?.includes("vote") || status.entitlements?.vote !== true) return undefined
  return "Your plan includes the roadmap vote: open Settings › Roadmap vote in Vector."
}

/** Public Actions logs never contain account status, plan names or usage notices. */
export const codiumStatus = Effect.fn("Cli.codium")(function* (
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (env.GITHUB_ACTIONS === "true") return
  const auth = yield* Auth.Service
  const stored = yield* auth.get("vector").pipe(Effect.orElseSucceed(() => undefined))
  // The same account token Codium model requests use. It is sent only to vectordev.ai and never printed.
  const environment = env.VECTOR_CLI_TOKEN
  const token = yield* Effect.promise(() =>
    VectorAccount.resolveVectorToken({
      environment,
      stored: async () => (stored?.type === "api" ? stored.key : undefined),
    }).catch(() => undefined),
  )
  const status = yield* Effect.promise(() => ModelPlanStatus.fetchStatus(token, ModelPlans.plansCatalog))
  // While sales are off the purchase page only says Codium is coming soon, so it is not offered.
  const open = status.signedIn
    ? status.enabled
    : yield* Effect.promise(() => ModelPlanStatus.salesOpen(ModelPlans.plansCatalog))
  UI.println(UI.Style.TEXT_NORMAL_BOLD + "Vector Codium" + UI.Style.TEXT_NORMAL)
  for (const line of ModelPlanStatus.describe(status)) UI.println(line)
  const vote = codiumVoteLine(status)
  if (vote) UI.println(vote)
  if (!status.signedIn && open) UI.println(`See plans: ${ModelPlanStatus.PURCHASE_URL}`)
  if (!status.signedIn && open === false) UI.println("Vector Codium is not available right now.")
  // Codium accepts only a grant minted for a Vector client; a token copied from the website reads status but
  // cannot use Codium models.
  if (token && !tokenMarked(token))
    UI.println(
      environment
        ? "VECTOR_CLI_TOKEN holds a copied token, which works with free models only. Unset it and run vector login to use Codium models in this terminal."
        : "Run vector login to use Codium models in this terminal.",
    )
  if (status.signedIn && status.enabled && !status.error && token && tokenMarked(token))
    UI.println(UI.Style.TEXT_DIM + 'Codium models are listed by "vector models vector-plan".' + UI.Style.TEXT_NORMAL)
  if (!status.signedIn || status.error) process.exitCode = 1
})

export const CodiumCommand = effectCmd({
  command: "codium",
  aliases: ["credits"],
  describe: "show your Vector Codium plan and usage",
  instance: false,
  handler: () => codiumStatus(),
})
