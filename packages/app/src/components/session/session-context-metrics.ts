import type { AssistantMessage, Message } from "@vectordevai/sdk/v2/client"
import { brandProviderName } from "@/utils/provider-brand"
import { Billing } from "@vectordevai/schema/billing"

type Provider = {
  id: string
  name?: string
  models: Record<string, Model | undefined>
}

type Model = {
  name?: string
  limit: {
    context: number
  }
}

type Context = {
  message: AssistantMessage
  provider?: Provider
  model?: Model
  providerLabel: string
  modelLabel: string
  limit: number | undefined
  input: number
  tokens: number
  usage: number | null
  codium: boolean
}

const tokenTotal = (msg: AssistantMessage) => {
  // Match the runtime overflow calculation. Reasoning is metered spend but is
  // not automatically retained in the next prompt; providers that include it
  // in their authoritative total still surface it through `tokens.total`.
  const components = msg.tokens.input + msg.tokens.output + msg.tokens.cache.read + msg.tokens.cache.write
  const reported = msg.tokens.total
  if (typeof reported !== "number" || !Number.isFinite(reported)) return components
  return Math.max(reported, components)
}

const providerDisplayName = (id: string, name?: string) => brandProviderName(id, name)

const lastAssistantWithTokens = (messages: Message[]) => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg.role !== "assistant") continue
    if (tokenTotal(msg) <= 0) continue
    return msg
  }
}

const build = (messages: Message[] = [], providers: Provider[] = []): Context | undefined => {
  const message = lastAssistantWithTokens(messages)
  if (!message || !identified(message)) return undefined

  const answered = answeredBy(message, providers)
  const total = tokenTotal(message)

  return {
    message,
    ...answered,
    input: message.tokens.input,
    tokens: total,
    usage: contextUsage(total, answered.limit),
    codium: Boolean(Billing.of(message)),
  }
}

/** Whether a record says who answered. Without that it could be Codium's, whose sizes are never shown. */
export const identified = (message: Parameters<typeof Billing.of>[0]) =>
  Boolean(Billing.of(message)) || Billing.hasOwnIdentity(message)

/** The provider and model that answered, by the names and with the window this app knows them by. */
export function answeredBy(answer: { providerID: string; modelID: string }, providers: Provider[]) {
  const provider = providers.find((item) => item.id === answer.providerID)
  const model = provider?.models[answer.modelID]
  return {
    provider,
    model,
    providerLabel: providerDisplayName(answer.providerID, provider?.name),
    modelLabel: model?.name ?? answer.modelID,
    limit: model?.limit.context,
  }
}

/** How full the window is, in whole percent: the one figure the ring, its tooltip, the pop-up and the ledger show. */
export function contextUsage(tokens: number, window: number | undefined) {
  return window ? Math.round((tokens / window) * 100) : null
}

export function getSessionContext(messages: Message[] = [], providers: Provider[] = []) {
  return build(messages, providers)
}
