export * as ModelOptions from "./model-options"

import type { GenerationOptionsFields } from "@vectordevai/llm"
import { HttpTransport } from "@vectordevai/llm/route"
import type { ConfigSettled } from "../../config/settled"
import type { ModelV2 } from "../../model"
import { ModelSampling } from "../../model-sampling"

type Body = Readonly<Record<string, unknown>>

export interface Lowered {
  readonly generation: GenerationOptionsFields
  readonly providerOptions?: Record<string, Record<string, unknown>>
  /** What is left for `http.body`: only fields the protocol does not write itself. */
  readonly body: Record<string, unknown>
  /** The names Anthropic wants in anthropic-beta beside these options. */
  readonly betas?: readonly string[]
}

/**
 * Where each field of the person's options goes in a request, so that it says what a chat with the same settings says.
 * A field the model would refuse is left out, never the whole turn. Of the answering agent's options, `agent`, only the
 * temperature and top_p are read here: `body` has the others.
 */
export function lower(model: ModelV2.Info, body: Body, known?: ConfigSettled.Model, agent: Body = {}): Lowered {
  const sampling = ModelSampling.taken(model.id) && ModelSampling.taken(model.api.id)
  const own = Object.fromEntries(
    Object.entries(body).filter(([key]) => HttpTransport.isProtocolField(key) && (sampling || !SAMPLED.includes(key))),
  )
  const rest = Object.fromEntries(Object.entries(body).filter(([key]) => !HttpTransport.isProtocolField(key)))
  const name = model.api.type === "aisdk" ? model.api.package : undefined
  const sampled: Body = sampling
    ? {
        temperature: agent.temperature ?? own.temperature ?? known?.defaults.temperature,
        top_p: agent.top_p ?? own.top_p ?? known?.defaults.topP,
        top_k: own.top_k ?? known?.defaults.topK,
      }
    : {}
  if (name === "@ai-sdk/anthropic")
    return {
      ...anthropic(model.api.id, { ...own, ...sampled }, known),
      body: Object.fromEntries(Object.entries(rest).flatMap(([key, value]) => written(key, value))),
      betas: [
        ...array(rest.anthropic_beta).filter((beta) => typeof beta === "string"),
        ...BETAS.filter(([, asked]) => asked(rest)).map(([beta]) => beta),
      ],
    }
  if (name === "@ai-sdk/openai") return openai(sampled, rest, known)
  // A compatible server is told what the settings say of the model as they say it, before what the agent says.
  return {
    generation: {
      temperature: known?.temperature === false ? undefined : number(sampled.temperature),
      topP: number(sampled.top_p),
    },
    providerOptions: { compatible: own },
    body: rest,
  }
}

const SAMPLED = ["temperature", "top_p", "top_k"]

// As a chat's package writes an option: an empty list is left out, and a container without skills goes as its id.
function written(key: string, value: unknown): [string, unknown][] {
  if (key === "anthropic_beta") return []
  if (key === "mcp_servers" || key === "fallbacks")
    return Array.isArray(value) && value.length === 0 ? [] : [[key, value]]
  if (key !== "container" || typeof value !== "object" || value === null) return [[key, value]]
  const container = record(value)
  if (array(container.skills).length > 0) return [[key, value]]
  return container.id === undefined ? [] : [[key, container.id]]
}

// The names a chat's package adds for each option.
const BETAS: readonly (readonly [beta: string, asked: (body: Body) => boolean])[] = [
  ["mcp-client-2025-04-04", (body) => array(body.mcp_servers).length > 0],
  ["context-management-2025-06-27", (body) => body.context_management !== undefined],
  [
    "compact-2026-01-12",
    (body) => array(record(body.context_management).edits).some((edit) => record(edit).type === "compact_20260112"),
  ],
  ["code-execution-2025-08-25", (body) => array(record(body.container).skills).length > 0],
  ["skills-2025-10-02", (body) => array(record(body.container).skills).length > 0],
  ["files-api-2025-04-14", (body) => array(record(body.container).skills).length > 0],
  ["task-budgets-2026-03-13", (body) => record(body.output_config).task_budget !== undefined],
  ["fast-mode-2026-02-01", (body) => body.speed === "fast"],
  ["server-side-fallback-2026-06-01", (body) => array(body.fallbacks).length > 0],
]

function anthropic(id: string, own: Body, known: ConfigSettled.Model | undefined): Omit<Lowered, "body" | "betas"> {
  const thinking = thinkingOf(own.thinking)
  if (thinking) return { generation: {}, providerOptions: { anthropic: { thinking } } }
  const temperature = known?.temperature === false ? undefined : number(own.temperature)
  return {
    generation: {
      temperature: temperature === undefined ? undefined : Math.min(Math.max(temperature, 0), 1),
      // No Claude takes a top_p beside a temperature.
      topP: id.includes("claude-") && temperature !== undefined ? undefined : number(own.top_p),
      topK: number(own.top_k),
    },
  }
}

// `disabled` is the same as saying nothing. A budget nobody named is the smallest one Anthropic takes.
function thinkingOf(value: unknown) {
  if (typeof value !== "object" || value === null || !("type" in value)) return undefined
  if (value.type === "adaptive") return { ...value }
  if (value.type === "enabled") return { budget_tokens: 1024, ...value }
}

// A model that reasons takes no sampling field. OpenAI keeps none of the reasoning unless a request stores it, so it is
// asked to hand the reasoning over for the next step.
function openai(own: Body, rest: Record<string, unknown>, known: ConfigSettled.Model | undefined): Lowered {
  if (known?.reasoning || rest.reasoning !== undefined)
    return {
      generation: {},
      body: rest.store === true ? rest : { ...rest, include: [...new Set([...array(rest.include), ENCRYPTED])] },
    }
  return {
    generation: {
      temperature: known?.temperature === false ? undefined : number(own.temperature),
      topP: number(own.top_p),
    },
    body: rest,
  }
}

const ENCRYPTED = "reasoning.encrypted_content"

const array = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const record = (value: unknown): Body => (typeof value === "object" && value !== null ? { ...value } : {})
const number = (value: unknown) => (typeof value === "number" ? value : undefined)
