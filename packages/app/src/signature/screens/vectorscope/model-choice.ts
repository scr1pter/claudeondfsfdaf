// What the Review model card says about the next review, worked out before it runs: the model, why that one, where the
// diff goes and what it costs. It follows the order a review itself uses (features/pull-requests/ai-review.ts): the
// model in the repository's .vector/review.json, then the person's own choices, then a free or connected model. Pure.
import { Billing } from "@vectordevai/schema/billing"
import type { ReviewConfig } from "@vectordevai/core/review/types"
import {
  modelName,
  pickReviewModel,
  reviewersOf,
  reviewModelNotes,
  type ReviewModel,
} from "@/features/pull-requests/ai-review"
import { hostOf } from "@/features/local/local-model"
import type { VxsKey } from "../../i18n"
import { sameSends, type SendsTo } from "./runs"

type NamedProvider = { id: string; name: string; models: Readonly<Record<string, { name?: string } | undefined>> }
type Hosted = { providerID: string; modelID: string; origin: string; local: boolean }

export type ModelChoice = {
  /** "provider/model", or empty when no connected model can review. */
  model?: string
  name?: string
  why?: VxsKey
  /** Everywhere the diff goes: a first pass or a judge may run on another model than the review. */
  sends: SendsTo[]
  cost: ({ key: VxsKey } | { text: string })[]
  /** Vector Local is on and none of the models it allows can review. */
  off: boolean
  triage?: string
  /** The model .vector/review.json sets, whether or not it is connected. */
  configured?: string
  notes: string[]
}

export function chooseReviewModel(input: {
  /** The model Vector would use without a repository setting ("provider/model"). */
  chosen?: string
  catalog: readonly ReviewModel[]
  providers: ReadonlyMap<string, NamedProvider>
  hosted: readonly Hosted[]
  config?: ReviewConfig
  /** The Vectorscope role's model, the agent's own models, and each provider's default. */
  role?: string
  agent: readonly (string | undefined)[]
  defaults: readonly (string | undefined)[]
  localOn: boolean
}): ModelChoice {
  const configured = input.config?.model
  const model = pickReviewModel([configured, input.chosen], input.catalog)
  const triage = input.config?.triageModel ? pickReviewModel([input.config.triageModel], input.catalog) : undefined
  const named = {
    ...(triage ? { triage: displayName(modelName(triage), input.providers) } : {}),
    ...(configured ? { configured } : {}),
  }
  if (!model) {
    const wanted = input.localOn
      ? [configured, input.role, ...input.agent].find((name) => name && displayName(name, input.providers) !== name)
      : undefined
    return {
      ...named,
      ...(wanted
        ? {
            name: displayName(wanted, input.providers),
            why: whyModel(wanted, input),
          }
        : {}),
      sends: [],
      cost: wanted && Billing.isCodium(splitModel(wanted)[0]) ? [{ text: Billing.LABEL }] : [],
      off: input.localOn,
      notes: [],
    }
  }
  const name = modelName(model)
  const picked = reviewersOf(model, input.config ?? { panel: false }, input.catalog)
  const targets = [picked.triage, picked.model, picked.judge].flatMap((item) =>
    item ? [{ model: item, sends: sendsTo(modelName(item), input) }] : [],
  )
  const costs = targets.map((item) => costOf(item.model, item.sends))
  return {
    ...named,
    model: name,
    name: displayName(name, input.providers),
    why: whyModel(name, input, model),
    sends: targets
      .map((item) => item.sends)
      .filter((item, index, all) => all.findIndex((other) => sameSends(item, other)) === index),
    cost: costs.filter(
      (item, index) => costs.findIndex((other) => JSON.stringify(other) === JSON.stringify(item)) === index,
    ),
    off: false,
    notes: input.config ? reviewModelNotes(model, input.config).map((note) => readable(note, input.providers)) : [],
  }
}

function whyModel(
  name: string,
  input: Pick<Parameters<typeof chooseReviewModel>[0], "config" | "role" | "agent" | "defaults">,
  model?: ReviewModel,
): VxsKey {
  if (name === input.config?.model) return "vxs.vectorscope.model.why.repository"
  if (name === input.role) return "vxs.vectorscope.model.why.role"
  if (input.agent.includes(name)) return "vxs.vectorscope.model.why.agent"
  if (model?.costKind === "free" && !input.defaults.includes(name)) return "vxs.vectorscope.model.why.free"
  return "vxs.vectorscope.model.why.first"
}

function costOf(model: ReviewModel, sends: SendsTo): ModelChoice["cost"][number] {
  if (model.costKind === "codium") return { text: Billing.LABEL }
  if (sends.to === "this-computer" || sends.to === "your-network") return { key: "vxs.vectorscope.model.cost.local" }
  if (model.costKind === "free") return { key: "vxs.vectorscope.model.cost.free" }
  if (model.costKind === "plan") return { key: "vxs.vectorscope.model.cost.plan" }
  if (model.costKind === "priced") return { key: "vxs.vectorscope.model.cost.priced" }
  return { key: "vxs.vectorscope.model.cost.unknown" }
}

/** Where a model's requests go, from what the engine says about the servers someone hosts. */
export function sendsTo(
  name: string,
  input: { providers: ReadonlyMap<string, NamedProvider>; hosted: readonly Hosted[] },
): SendsTo {
  const [providerID, modelID] = splitModel(name)
  if (Billing.isCodium(providerID)) return { to: "codium" }
  const server = input.hosted.find((item) => item.providerID === providerID && item.modelID === modelID)
  if (!server) return { to: "provider", name: input.providers.get(providerID)?.name ?? providerID }
  const host = hostOf(server.origin)
  if (LOOPBACK.test(host)) return { to: "this-computer" }
  return { to: "your-network", server: host.replace(/:\d+$/, "") }
}

const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)(:\d+)?$/i

const splitModel = (name: string) => {
  const slash = name.indexOf("/")
  return [name.slice(0, slash), name.slice(slash + 1)] as const
}

/** The name the model picker shows, or the id when the catalog does not list the model. */
export function displayName(name: string, providers: ReadonlyMap<string, NamedProvider>) {
  const [providerID, modelID] = splitModel(name)
  return providers.get(providerID)?.models[modelID]?.name ?? name
}

/** An evidence note in this screen's words: the model by its shown name, and the feature as the app spells it. */
function readable(note: string, providers: ReadonlyMap<string, NamedProvider>) {
  return note
    .replace(/`([^`]+)`/g, (_, name: string) => displayName(name, providers))
    .replaceAll("VectorScope", "Vectorscope")
}

/**
 * How many rules .vector/RULES.md holds: the lines of Vector's own block (desktop repo-rules-model.ts writes one per
 * rule), or the file's own bullets when someone wrote it by hand. Undefined without a file.
 */
export function countRules(text: string | undefined) {
  if (!text?.trim()) return undefined
  const start = text.indexOf("<!-- vector:managed-rules:start -->")
  const end = text.indexOf("<!-- vector:managed-rules:end -->", Math.max(0, start))
  const block = start >= 0 && end > start ? text.slice(start, end) : text
  return block.split("\n").filter((line) => /^[-*] \S/.test(line)).length
}
