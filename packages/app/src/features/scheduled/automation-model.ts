import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { useLanguage } from "@/context/language"
import type { ModelKey } from "@/context/models"
import { agentProviders, withheldProviders } from "@/features/agents/agent-models"
import type { AutomationSession } from "./automations-api"

type Provider = Parameters<typeof agentProviders>[0][number] & {
  models: Record<string, Parameters<typeof ModelPlanStatus.isLocked>[0] & { name: string }>
}

/**
 * The model an automation runs on: the one used last that an agent in its own workspace can run, because every run is a
 * session of that engine. `held` is the model used last when that is another one, with the launcher's reason.
 */
export function automationModel(recent: readonly ModelKey[], providers: readonly Provider[]) {
  // A Codium model the plan no longer includes stays in recents, but every unattended run on it would be refused.
  const usable = recent.flatMap((key) => {
    const provider = providers.find((item) => item.id === key.providerID)
    const model = provider?.models[key.modelID]
    if (!provider || !model || ModelPlanStatus.isLocked(model)) return []
    return [{ key, provider, name: model.name.replace("(latest)", "").trim() }]
  })
  const runs = agentProviders(providers)
  const chosen = usable.find(
    (item) => runs.find((provider) => provider.id === item.provider.id)?.models[item.key.modelID],
  )
  const last = usable[0]
  const why = last && last !== chosen ? withheldProviders([last.provider])[0] : undefined
  return { model: chosen?.key, name: chosen?.name, held: why && { ...why, model: last.name } }
}

/**
 * What to say of a session whose own model agents cannot run: every run that continues it would fail. Nothing for a
 * session without a model.
 */
export function chatHeld(
  chat: Pick<AutomationSession, "title" | "model">,
  providers: readonly Provider[],
  t: ReturnType<typeof useLanguage>["t"],
) {
  if (!chat.model) return undefined
  const key = { providerID: chat.model.providerID, modelID: chat.model.id }
  const choice = automationModel([key], providers)
  if (choice.model) return undefined
  if (choice.held)
    return t("vxs.automations.model.chat", {
      chat: chat.title,
      model: choice.held.model,
      provider: choice.held.name,
      why: heldWhy(choice.held, t),
    })
  const listed = providers.find((item) => item.id === key.providerID)?.models[key.modelID]
  return t(listed ? "vxs.automations.model.chat.plan" : "vxs.automations.model.chat.gone", {
    chat: chat.title,
    model: listed?.name ?? key.modelID,
  })
}

const heldWhy = (
  held: NonNullable<ReturnType<typeof automationModel>["held"]>,
  t: ReturnType<typeof useLanguage>["t"],
) => (held.some ? t("vxs.models.withheld.some", { count: held.some }) : t(`vxs.models.withheld.${held.reason}`))

/** What to say when the model used last cannot run it: the one it takes instead, or that there is none. */
export function heldWords(choice: ReturnType<typeof automationModel>, t: ReturnType<typeof useLanguage>["t"]) {
  if (!choice.held) return undefined
  const why = heldWhy(choice.held, t)
  return choice.name
    ? t("vxs.automations.model.instead", {
        last: choice.held.model,
        model: choice.name,
        provider: choice.held.name,
        why,
      })
    : t("vxs.automations.model.none", { last: choice.held.model, provider: choice.held.name, why })
}
