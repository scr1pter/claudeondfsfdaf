import { describe, expect } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { omit } from "remeda"
import { cliIt } from "../../lib/cli-process"
import { modelRecorder, type Recorded } from "../../lib/model-recorder"

type Case = {
  readonly model: string
  readonly agent?: string
  readonly variant?: string
  readonly sent: Record<string, unknown>
  /** The key as it is sent, where it is not the one below. */
  readonly signed?: string
  readonly query?: Record<string, string>
  /** The names in the request's anthropic-beta. */
  readonly beta?: readonly string[]
}

const limit = { context: 200_000, output: 64_000 }

// Options Anthropic takes only from a request that names what each of them is part of.
const early = {
  limit,
  options: {
    anthropicBeta: ["context-1m-2025-08-07"],
    container: { skills: [{ type: "anthropic", skillId: "pdf" }] },
    contextManagement: { edits: [{ type: "compact_20260112" }, { type: "clear_tool_uses_20250919" }] },
    fallbacks: [{ model: "claude-opus-4-1" }],
    mcpServers: [{ type: "url", name: "notes", url: "https://notes.invalid", authorizationToken: "t" }],
    speed: "fast",
    taskBudget: { type: "tokens", total: 20_000 },
  },
}

const settings = (baseURL: string) => ({
  agent: {
    careful: { mode: "primary", model: "compatible/reasons", variant: "high" },
    mistaken: { mode: "primary", model: "compatible/plain", variant: "high" },
    tuned: {
      mode: "primary",
      temperature: 0.3,
      top_p: 0.8,
      reasoningEffort: "low",
      options: { textVerbosity: "low", extra: 2 },
    },
    spelled: { mode: "primary", options: { reasoning_effort: "low", verbosity: "high" } },
    sampled: { mode: "primary", temperature: 0.3, top_p: 0.8, options: { temperature: 0.9, top_p: 0.6 } },
    warmer: { mode: "primary", options: { temperature: 0.9, top_p: 0.6 } },
    signed: { mode: "primary", headers: { "x-agent": "1" }, options: { headers: { "x-agent": "2" } } },
  },
  provider: {
    // One the catalog lists, with its models. Its key is in the environment.
    anthropic: { options: { baseURL } },
    openai: { options: { baseURL, apiKey: "k" } },
    // Its models of other makers have packages of their own.
    azure: { options: { baseURL, apiKey: "k" } },
    // Their keys are in the environment, beside a name that says where they are and the keys of OpenAI and Anthropic.
    "azure-cognitive-services": { options: { baseURL } },
    databricks: { options: { baseURL } },
    // Its key is in the environment and saved in Vector, its account, "v1", only beside the saved one.
    "cloudflare-workers-ai": {
      api: baseURL.replace(/v1$/, "${CLOUDFLARE_ACCOUNT_ID}"),
      models: { plain: { limit } },
    },
    // Nothing has a key for it.
    minimax: { options: { baseURL } },
    neon: {
      npm: "@ai-sdk/openai-compatible",
      env: ["NEON_AI_GATEWAY_BASE_URL", "NEON_AI_GATEWAY_TOKEN"],
      options: { baseURL },
      models: { "gpt-5-2": { limit, provider: { npm: "@ai-sdk/openai" } } },
    },
    mixed: {
      npm: "@ai-sdk/anthropic",
      options: { baseURL, apiKey: "k" },
      models: { plain: { limit, provider: { npm: "@ai-sdk/openai-compatible" } } },
    },
    // The environment has another key for it.
    zai: { options: { baseURL, apiKey: "k" } },
    "alibaba-cn": { options: { baseURL, apiKey: "k" } },
    baseten: { options: { baseURL, apiKey: "k" } },
    compatible: {
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL, apiKey: "k" },
      models: {
        tuned: {
          limit,
          options: {
            thinking: { type: "enabled", budget_tokens: 16_000 },
            temperature: 0.2,
            top_k: 20,
            top_p: 0.5,
            seed: 3,
            max_tokens: 40_000,
            response_format: { type: "text" },
            extra: { nested: 1 },
          },
        },
        reasons: { limit, reasoning: true },
        loose: {
          limit,
          temperature: true,
          options: { stop: "###", max_tokens: null, temperature: "0.3", store: null },
        },
        "glm-5.2": { limit, reasoning: true },
        own: {
          limit,
          reasoning: true,
          variants: {
            high: { reasoningEffort: "medium" },
            low: { disabled: true },
            turbo: { extra: 1 },
            cool: { temperature: 0.1 },
          },
        },
        plain: { limit },
        warm: { limit, temperature: true },
        "gpt-5.1": { limit, reasoning: true },
        "gpt-5.2": {
          limit,
          reasoning: true,
          options: { reasoning_effort: "low", verbosity: "high" },
          variants: { turbo: { reasoning_effort: "xhigh", reasoningEffort: "medium" } },
        },
        spelled: { limit, options: { reasoning_effort: "low", verbosity: "high" } },
        "qwen3-coder": { limit, temperature: true },
        "minimax-m2.5": { limit, temperature: true },
      },
    },
    gateway: {
      npm: "@ai-sdk/openai-compatible",
      options: {
        baseURL,
        apiKey: "k",
        headers: { Authorization: "Token t" },
        queryParams: { "api-version": "1", region: "eu" },
        // Nothing answers there.
        body: { baseURL: "http://127.0.0.1:9/v1" },
      },
      models: { plain: { limit, options: { textVerbosity: "low" } } },
    },
    messages: {
      npm: "@ai-sdk/anthropic",
      options: { baseURL, apiKey: "k" },
      models: {
        tuned: {
          limit,
          reasoning: true,
          temperature: true,
          options: { thinking: { type: "enabled", budgetTokens: 16_000 }, temperature: 0.2, top_k: 20 },
        },
        reasons: { limit, reasoning: true },
        warm: { limit, temperature: true, options: { sendReasoning: true, extra: 1 } },
        early,
        none: { limit, options: { container: { skills: [] }, fallbacks: [], mcpServers: [] } },
        kept: { limit, options: { container: { id: "container_1", skills: [] } } },
        "claude-opus-4-8": { limit, reasoning: true },
        "claude-opus-5": { limit, reasoning: true },
        "claude-haiku-5-5": { limit, reasoning: true },
        "kimi-k2.5": { limit, reasoning: true, temperature: true },
        "kimi-k2.6": { limit, reasoning: true, options: { thinking: { type: "disabled" } } },
        "minimax-m2.5": { limit, temperature: true },
        "minimax-m3": { limit, reasoning: true },
        "claude-opus-4-1": { limit: { context: 200_000, output: 32_000 }, reasoning: true },
      },
    },
    responses: {
      npm: "@ai-sdk/openai",
      options: { baseURL, apiKey: "k" },
      models: {
        tuned: { limit, options: { reasoningEffort: "low", textVerbosity: "low", temperature: 0.2 } },
        reasons: { limit, reasoning: true },
        warm: { limit, temperature: true, options: { strictJsonSchema: true, extra: 1 } },
        "gpt-5.1": { limit, reasoning: true },
        "gpt-5.2": { limit, reasoning: true, options: { reasoningSummary: "detailed", textVerbosity: "high" } },
      },
    },
    // A sign-in header of the settings' own beside a key from the environment or one saved in Vector.
    ...Object.fromEntries(
      ["listed", "saved"].flatMap((place) =>
        Object.entries({
          token: { npm: "@ai-sdk/openai-compatible", headers: { "x-api-key": "own" } },
          named: { npm: "@ai-sdk/openai-compatible", headers: { "Api-Key": "own" } },
          bearer: { npm: "@ai-sdk/anthropic", headers: { Authorization: "Token own" } },
        }).map(([name, item]) => [
          `${place}-${name}`,
          {
            npm: item.npm,
            env: place === "listed" ? ["VECTOR_TEST_LISTED_KEY"] : [],
            options: { baseURL, headers: item.headers },
            models: { plain: { limit } },
          },
        ]),
      ),
    ),
    empty: { npm: "@ai-sdk/openai-compatible", options: { baseURL, apiKey: "" }, models: { plain: { limit } } },
    unset: {
      npm: "@ai-sdk/openai-compatible",
      options: { baseURL, apiKey: "{env:VECTOR_TEST_UNSET_KEY}" },
      models: { plain: { limit } },
    },
    signed: {
      npm: "@ai-sdk/anthropic",
      options: { baseURL, apiKey: "k", headers: { "X-Api-Key": "own", "Anthropic-Beta": "own-2025-01-01" } },
      models: { plain: { limit }, early },
    },
  },
})

// The name of a model can have slashes of its own.
const parts = (model: string) => ({
  providerID: model.split("/")[0],
  id: model.slice(model.indexOf("/") + 1),
})

const begun = {
  max_tokens: 32_000,
  container: { skills: [{ type: "anthropic", skill_id: "pdf" }] },
  context_management: { edits: [{ type: "compact_20260112" }, { type: "clear_tool_uses_20250919" }] },
  fallbacks: [{ model: "claude-opus-4-1" }],
  mcp_servers: [{ type: "url", name: "notes", url: "https://notes.invalid", authorization_token: "t" }],
  speed: "fast",
  output_config: { task_budget: { type: "tokens", total: 20_000 } },
}
const listed = ["fine-grained-tool-streaming-2025-05-14", "interleaved-thinking-2025-05-14"]
const names = [
  "code-execution-2025-08-25",
  "compact-2026-01-12",
  "context-1m-2025-08-07",
  "context-management-2025-06-27",
  "fast-mode-2026-02-01",
  "files-api-2025-04-14",
  "mcp-client-2025-04-04",
  "server-side-fallback-2026-06-01",
  "skills-2025-10-02",
  "task-budgets-2026-03-13",
]

const encrypted = { include: ["reasoning.encrypted_content"] }

const cases: Record<string, Case> = {
  "options of a compatible model": {
    model: "compatible/tuned",
    sent: {
      max_tokens: 40_000,
      temperature: 0.2,
      top_p: 0.5,
      top_k: 20,
      seed: 3,
      thinking: { type: "enabled", budget_tokens: 16_000 },
      response_format: { type: "text" },
      extra: { nested: 1 },
    },
  },
  "options of an Anthropic model": {
    model: "messages/tuned",
    sent: { max_tokens: 48_000, thinking: { type: "enabled", budget_tokens: 16_000 } },
  },
  "High on a compatible model": {
    model: "compatible/reasons",
    variant: "high",
    sent: { max_tokens: 32_000, reasoning_effort: "high" },
  },
  "Max on a compatible model": {
    model: "compatible/glm-5.2",
    variant: "max",
    sent: { max_tokens: 32_000, reasoning_effort: "max" },
  },
  "High as the settings change it": {
    model: "compatible/own",
    variant: "high",
    sent: { max_tokens: 32_000, reasoning_effort: "medium" },
  },
  "a level of the person's own": {
    model: "compatible/own",
    variant: "turbo",
    sent: { max_tokens: 32_000, extra: 1 },
  },
  "a level the settings turn off": {
    model: "compatible/own",
    variant: "low",
    sent: { max_tokens: 32_000 },
  },
  "High on a model that has no levels": {
    model: "compatible/plain",
    variant: "high",
    sent: { max_tokens: 32_000 },
  },
  "High on an Anthropic model": {
    model: "messages/reasons",
    variant: "high",
    sent: { max_tokens: 48_000, thinking: { type: "enabled", budget_tokens: 16_000 } },
  },
  "High on an Anthropic model that sizes its own thinking": {
    model: "messages/claude-opus-4-8",
    variant: "high",
    sent: {
      max_tokens: 32_000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "high" },
    },
  },
  "High on an Anthropic model whose version is one number": {
    model: "messages/claude-opus-5",
    variant: "high",
    sent: {
      max_tokens: 32_000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "high" },
    },
  },
  "Max on the smallest of the newest Anthropic models": {
    model: "messages/claude-haiku-5-5",
    variant: "max",
    sent: {
      max_tokens: 32_000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "max" },
    },
  },
  "High on an Anthropic model with less room": {
    model: "messages/claude-opus-4-1",
    variant: "high",
    sent: { max_tokens: 32_000, thinking: { type: "enabled", budget_tokens: 15_999 } },
  },
  "High on a model of the catalog": {
    model: "anthropic/claude-sonnet-4-5",
    variant: "high",
    sent: { max_tokens: 48_000, thinking: { type: "enabled", budget_tokens: 16_000 } },
    beta: listed,
  },
  "the level of an agent on its own model": {
    model: "compatible/reasons",
    agent: "careful",
    sent: { max_tokens: 32_000, reasoning_effort: "high" },
  },
  "the level of an agent on another model": {
    model: "compatible/glm-5.2",
    agent: "careful",
    sent: { max_tokens: 32_000 },
  },
  "an agent's level that its model does not have": {
    model: "compatible/plain",
    agent: "mistaken",
    sent: { max_tokens: 32_000 },
  },
  "options of an agent": {
    model: "compatible/warm",
    agent: "tuned",
    sent: {
      max_tokens: 32_000,
      temperature: 0.3,
      top_p: 0.8,
      reasoning_effort: "low",
      verbosity: "low",
      extra: 2,
    },
  },
  "options of an agent on a model that takes no temperature": {
    model: "compatible/plain",
    agent: "tuned",
    sent: { max_tokens: 32_000, top_p: 0.8, reasoning_effort: "low", verbosity: "low", extra: 2 },
  },
  "options of an agent and of its model": {
    model: "compatible/tuned",
    agent: "tuned",
    sent: {
      max_tokens: 40_000,
      temperature: 0.2,
      top_p: 0.5,
      top_k: 20,
      seed: 3,
      thinking: { type: "enabled", budget_tokens: 16_000 },
      response_format: { type: "text" },
      reasoning_effort: "low",
      verbosity: "low",
      extra: 2,
    },
  },
  "options of an agent below the chosen level": {
    model: "compatible/reasons",
    agent: "tuned",
    variant: "high",
    sent: { max_tokens: 32_000, top_p: 0.8, reasoning_effort: "high", verbosity: "low", extra: 2 },
  },
  "options of an agent on an Anthropic model": {
    model: "messages/warm",
    agent: "tuned",
    sent: { max_tokens: 32_000, temperature: 0.3, top_p: 0.8 },
  },
  "options of an agent on a Claude model": {
    model: "anthropic/claude-sonnet-4-5",
    agent: "tuned",
    sent: { max_tokens: 32_000, temperature: 0.3 },
    beta: listed,
  },
  ...Object.fromEntries(
    ["sampled", "warmer"].flatMap((agent): [string, Case][] => {
      const own = agent === "sampled" ? { temperature: 0.3, top_p: 0.8 } : {}
      return [
        [
          `a temperature among the options of an agent (${agent})`,
          { model: "compatible/warm", agent, sent: { max_tokens: 32_000, temperature: 0.9, top_p: 0.6 } },
        ],
        [
          `the same on a model that takes no temperature (${agent})`,
          { model: "compatible/plain", agent, sent: { max_tokens: 32_000, temperature: 0.9, top_p: 0.6 } },
        ],
        [
          `the same below the chosen level (${agent})`,
          {
            model: "compatible/own",
            agent,
            variant: "cool",
            sent: { max_tokens: 32_000, temperature: 0.1, top_p: 0.6 },
          },
        ],
        [
          `the same on an Anthropic model (${agent})`,
          { model: "messages/warm", agent, sent: { max_tokens: 32_000, ...own } },
        ],
        [
          `the same on an OpenAI model (${agent})`,
          { model: "responses/warm", agent, sent: { max_output_tokens: 32_000, store: false, ...own } },
        ],
      ]
    }),
  ),
  "a temperature among the options of an agent and of its model": {
    model: "compatible/tuned",
    agent: "sampled",
    sent: {
      max_tokens: 40_000,
      temperature: 0.9,
      top_p: 0.6,
      top_k: 20,
      seed: 3,
      thinking: { type: "enabled", budget_tokens: 16_000 },
      response_format: { type: "text" },
      extra: { nested: 1 },
    },
  },
  "options of an agent on an Anthropic model that thinks": {
    model: "messages/tuned",
    agent: "tuned",
    sent: { max_tokens: 48_000, thinking: { type: "enabled", budget_tokens: 16_000 } },
  },
  "options of an agent on an OpenAI model": {
    model: "responses/warm",
    agent: "tuned",
    sent: {
      max_output_tokens: 32_000,
      store: false,
      reasoning: { effort: "low" },
      text: { verbosity: "low" },
      ...encrypted,
    },
  },
  "headers of an agent, which no request has": {
    model: "messages/warm",
    agent: "signed",
    sent: { max_tokens: 32_000 },
  },
  "the defaults of a GPT-5 model": {
    model: "responses/gpt-5.1",
    sent: {
      max_output_tokens: 32_000,
      store: false,
      reasoning: { effort: "medium", summary: "auto" },
      text: { verbosity: "low" },
      ...encrypted,
    },
  },
  "the defaults of a GPT-5 model below its settings and the chosen level": {
    model: "responses/gpt-5.2",
    variant: "high",
    sent: {
      max_output_tokens: 32_000,
      store: false,
      reasoning: { effort: "high", summary: "auto" },
      text: { verbosity: "high" },
      ...encrypted,
    },
  },
  "the defaults of a GPT-5 model below an agent's options": {
    model: "responses/gpt-5.2",
    agent: "tuned",
    sent: {
      max_output_tokens: 32_000,
      store: false,
      reasoning: { effort: "low", summary: "detailed" },
      text: { verbosity: "low" },
      ...encrypted,
    },
  },
  "High on a Claude model of Azure": {
    model: "azure/claude-opus-4-5",
    variant: "high",
    signed: "k",
    sent: { max_tokens: 32_000, output_config: { effort: "high" } },
  },
  "a Kimi model of Azure": {
    model: "azure/kimi-k2.5",
    sent: { max_tokens: 32_000, temperature: 1, top_p: 0.95 },
  },
  // Never "k", the environment's key for Anthropic, nor "other", its key for OpenAI.
  "a Claude model of a provider whose key is in the environment": {
    model: "azure-cognitive-services/claude-opus-4-5",
    signed: "own",
    sent: { max_tokens: 32_000 },
  },
  "a compatible model of that provider": {
    model: "azure-cognitive-services/kimi-k2.5",
    signed: "Bearer own",
    sent: { max_tokens: 32_000, temperature: 1, top_p: 0.95 },
  },
  "a model of a provider that lists its address before its key": {
    model: "databricks/databricks-gpt-oss-20b",
    signed: "Bearer own",
    sent: { max_tokens: 32_000 },
  },
  "a model with OpenAI's package of another provider": {
    model: "neon/gpt-5-2",
    signed: "Bearer own",
    sent: { max_output_tokens: 32_000, store: false, reasoning: { effort: "medium", summary: "auto" }, ...encrypted },
  },
  "a key of the environment before the saved one at Cloudflare": {
    model: "cloudflare-workers-ai/plain",
    signed: "Bearer own",
    sent: { max_tokens: 32_000 },
  },
  "a provider with Anthropic's package and no key": {
    model: "minimax/MiniMax-M2",
    signed: "",
    sent: { max_tokens: 32_000, temperature: 1, top_p: 0.95, top_k: 20 },
  },
  "a compatible model of an Anthropic provider": { model: "mixed/plain", sent: { max_tokens: 32_000 } },
  "an effort and a length as a compatible server spells them": {
    model: "compatible/spelled",
    sent: { max_tokens: 32_000, reasoning_effort: "low", verbosity: "high" },
  },
  "the same on a GPT-5 model": {
    model: "compatible/gpt-5.2",
    sent: { max_tokens: 32_000, reasoning_effort: "low", verbosity: "high" },
  },
  "the same from an agent": {
    model: "compatible/gpt-5.1",
    agent: "spelled",
    sent: { max_tokens: 32_000, reasoning_effort: "low", verbosity: "high" },
  },
  "a level that spells its effort twice": {
    model: "compatible/gpt-5.2",
    variant: "turbo",
    sent: { max_tokens: 32_000, reasoning_effort: "medium", verbosity: "high" },
  },
  "a GPT-5 model of the catalog": {
    model: "openai/gpt-5.2",
    sent: { store: false, reasoning: { effort: "medium", summary: "auto" }, text: { verbosity: "low" }, ...encrypted },
  },
  "High on a model of OpenAI's own API": {
    model: "openai/gpt-5.5",
    variant: "high",
    sent: { store: false, reasoning: { effort: "high", summary: "auto" }, text: { verbosity: "low" }, ...encrypted },
  },
  "a chat model of OpenAI's own API": {
    model: "openai/gpt-5.3-chat-latest",
    sent: { store: false, reasoning: { effort: "medium", summary: "auto" }, ...encrypted },
  },
  "the defaults of a GPT-5 model on a compatible server": {
    model: "compatible/gpt-5.1",
    sent: { max_tokens: 32_000, reasoning_effort: "medium", verbosity: "low" },
  },
  "the default temperature of a model": {
    model: "compatible/qwen3-coder",
    sent: { max_tokens: 32_000, temperature: 0.55, top_p: 1 },
  },
  "the default temperature of a model below an agent's": {
    model: "compatible/minimax-m2.5",
    agent: "tuned",
    sent: { max_tokens: 32_000, temperature: 0.3, top_p: 0.8, reasoning_effort: "low", verbosity: "low", extra: 2 },
  },
  "the default sampling of a model with Anthropic's API": {
    model: "messages/minimax-m2.5",
    sent: { max_tokens: 32_000, temperature: 1, top_p: 0.95, top_k: 40 },
  },
  "thinking by default with Anthropic's API": {
    model: "messages/kimi-k2.5",
    sent: { max_tokens: 48_000, thinking: { type: "enabled", budget_tokens: 16_000 } },
  },
  "thinking by default that the settings turn off": {
    model: "messages/kimi-k2.6",
    sent: { max_tokens: 32_000 },
  },
  "adaptive thinking by default": {
    model: "messages/minimax-m3",
    sent: { max_tokens: 32_000, thinking: { type: "adaptive" } },
  },
  "thinking by default at zai": {
    model: "zai/glm-4.7",
    sent: { max_tokens: 32_000, temperature: 1, thinking: { type: "enabled", clear_thinking: false } },
  },
  "thinking by default at alibaba-cn": {
    model: "alibaba-cn/kimi-k2.5",
    sent: { max_tokens: 32_000, temperature: 1, top_p: 0.95, enable_thinking: true },
  },
  "thinking by default at baseten": {
    model: "baseten/zai-org/GLM-4.7",
    sent: { max_tokens: 32_000, temperature: 1, chat_template_args: { enable_thinking: true } },
  },
  "a gateway with a query and a header of its own": {
    model: "gateway/plain",
    signed: "Token t",
    query: { "api-version": "1", region: "eu" },
    sent: { max_tokens: 32_000, verbosity: "low" },
  },
  "an Anthropic key in a header": {
    model: "signed/plain",
    signed: "own",
    sent: { max_tokens: 32_000 },
    beta: ["own-2025-01-01"],
  },
  ...Object.fromEntries(
    ["listed", "saved"].flatMap((place) =>
      Object.entries({ token: "Bearer k,own", named: "Bearer k,own", bearer: "Token own,k" }).map(
        ([name, signed]): [string, Case] => [
          `a ${place} key beside a sign-in header of the settings (${name})`,
          { model: `${place}-${name}/plain`, signed, sent: { max_tokens: 32_000 } },
        ],
      ),
    ),
  ),
  "a server whose key is empty": { model: "empty/plain", signed: "", sent: { max_tokens: 32_000 } },
  "a server whose key is not in the environment": {
    model: "unset/plain",
    signed: "",
    sent: { max_tokens: 32_000 },
  },
  "options Anthropic takes only beside their names": { model: "messages/early", sent: begun, beta: names },
  "empty lists of an Anthropic model": { model: "messages/none", sent: { max_tokens: 32_000 } },
  "a container without skills": { model: "messages/kept", sent: { max_tokens: 32_000, container: "container_1" } },
  "those names beside the ones the settings write": {
    model: "signed/early",
    signed: "own",
    sent: begun,
    beta: [...names, "own-2025-01-01"].toSorted(),
  },
  "options a compatible server takes in another shape": {
    model: "compatible/loose",
    sent: { stop: "###", max_tokens: null, temperature: "0.3", store: null },
  },
  "options of an OpenAI model": {
    model: "responses/tuned",
    sent: {
      max_output_tokens: 32_000,
      store: false,
      reasoning: { effort: "low" },
      text: { verbosity: "low" },
      ...encrypted,
    },
  },
  "High on an OpenAI model": {
    model: "responses/reasons",
    variant: "high",
    sent: { max_output_tokens: 32_000, store: false, reasoning: { effort: "high", summary: "auto" }, ...encrypted },
  },
}

// What a chat and an agent say differently in every request: the words, the tools and the key of the prompt cache.
const wire = (request: Recorded) => ({
  signed: ["authorization", "x-api-key", "api-key"].flatMap((name) => request.headers[name] ?? []).join(),
  query: request.query,
  marked: request.headers["x-agent"] ?? "",
  // Without the one a chat's tools bring.
  beta: (request.headers["anthropic-beta"] ?? "")
    .split(",")
    .filter((name) => name !== "" && name !== "structured-outputs-2025-11-13")
    .toSorted(),
  body: omit(request.body, [
    "messages",
    "input",
    "system",
    "instructions",
    "tools",
    "tool_choice",
    "stream",
    "stream_options",
    "prompt_cache_key",
  ]),
})

describe("a model's options and effort levels", () => {
  cliIt.live(
    "reach the model server the same from a chat and from an agent in its own workspace",
    ({ vector, home }) =>
      Effect.gen(function* () {
        const workspace = path.join(home, "workspace")
        const server = yield* modelRecorder
        yield* Effect.promise(async () => {
          await mkdir(workspace, { recursive: true })
          await Bun.write(path.join(home, ".config", "vector", "vector.json"), JSON.stringify(settings(server.url)))
        })
        const app = yield* vector.serve({
          env: {
            VECTOR_CONFIG_CONTENT: "{}",
            VECTOR_AUTH_CONTENT: JSON.stringify({
              ...Object.fromEntries(
                ["token", "named", "bearer"].map((name) => [`saved-${name}`, { type: "api", key: "k" }]),
              ),
              "cloudflare-workers-ai": { type: "api", key: "k", metadata: { accountId: "v1" } },
            }),
            CLOUDFLARE_API_KEY: "own",
            VECTOR_TEST_LISTED_KEY: "k",
            ANTHROPIC_API_KEY: "k",
            OPENAI_API_KEY: "other",
            AZURE_RESOURCE_NAME: "resource",
            AZURE_COGNITIVE_SERVICES_RESOURCE_NAME: "resource",
            AZURE_COGNITIVE_SERVICES_API_KEY: "own",
            DATABRICKS_HOST: "resource",
            DATABRICKS_TOKEN: "own",
            NEON_AI_GATEWAY_BASE_URL: "http://127.0.0.1:9",
            NEON_AI_GATEWAY_TOKEN: "own",
            ZHIPU_API_KEY: "other",
          },
          readyTimeoutMs: 60_000,
        })
        const post = (route: string, body?: unknown) =>
          Effect.promise(async () => {
            const response = await fetch(new URL(route, app.url), {
              method: "POST",
              headers: { "content-type": "application/json" },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
            const text = await response.text()
            expect(response.ok, `${route}: ${text.slice(0, 500)}`).toBe(true)
            return text ? JSON.parse(text) : undefined
          })
        // What reached the server while `ask` ran.
        const recorded = <E, R>(ask: Effect.Effect<unknown, E, R>) =>
          Effect.gen(function* () {
            const before = server.requests.length
            yield* ask
            return server.requests.slice(before).map(wire)
          })
        const at = `?${new URLSearchParams({ directory: workspace })}`
        const text = "Fix the login bug in src/auth.ts and add a test."

        const results = yield* Effect.forEach(Object.entries(cases), ([name, item]) =>
          Effect.gen(function* () {
            const { providerID, id } = parts(item.model)
            const chat = yield* recorded(
              Effect.gen(function* () {
                const session = yield* post(`/session${at}`, { title: "one" })
                yield* post(`/session/${session.id}/message${at}`, {
                  model: { providerID, modelID: id },
                  agent: item.agent,
                  variant: item.variant,
                  parts: [{ type: "text", text }],
                })
              }),
            )
            const agent = yield* recorded(
              Effect.gen(function* () {
                const session = (yield* post("/api/session", {
                  location: { directory: workspace },
                  model: { providerID, id, variant: item.variant },
                  agent: item.agent,
                })).data
                yield* post(`/api/session/${session.id}/prompt`, { prompt: { text } })
                yield* post(`/api/session/${session.id}/wait`)
              }),
            )
            return [name, { chat, agent }] as const
          }),
        )

        expect(Object.fromEntries(results)).toEqual(
          Object.fromEntries(
            Object.entries(cases).map(([name, item]) => {
              const { providerID, id } = parts(item.model)
              const sent = {
                signed: item.signed ?? (["messages", "anthropic"].includes(providerID) ? "k" : "Bearer k"),
                query: item.query ?? {},
                marked: "",
                beta: [...(item.beta ?? [])],
                body: { model: id, ...item.sent },
              }
              return [name, { chat: [sent], agent: [sent] }]
            }),
          ),
        )
      }),
    240_000,
  )
})
