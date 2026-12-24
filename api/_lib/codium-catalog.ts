import { CodiumPlan } from "../../packages/schema/src/codium-plan.js"

// Reviewed against OpenRouter's /models and /endpoints/zdr on 2026-10-23.
// These are routing ceilings, not a promise that every provider has this price.
// The owner approved vendor-native precision for the closed models; ZDR remains mandatory.
export const CODIUM_RUNTIME_CATALOG_UPDATED = "2026-10-23"
// The owner contract date (23 Dec: the lists match the pricing page). Captured provider evidence is tracked separately
// and is not implied by this date.
export const CODIUM_CATALOG_UPDATED = "2026-12-23"
export const CODIUM_MODELS = [
  {
    id: "deepseek/deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash 1017",
    category: "everyday",
    description: "The default: fast, capable coding for everyday changes, tests and agent work.",
    contextLength: 262144,
    maxOutputTokens: 16384,
    inputPrice: 0.3,
    outputPrice: 1.2,
    quantizations: ["fp8", "bf16"],
    reasoningEffort: "high",
  },
  {
    id: "anthropic/claude-haiku-5.5",
    name: "Claude Haiku 5.5",
    category: "everyday",
    description: "Fast, focused coding, tests and tool-assisted edits.",
    // Vector compacts once a step reaches this window less the reply: 48,000 tokens, which the gateway's window check
    // counts as 192,000 characters. That stays under the 196,000 ASCII characters the prompt bound below admits, so for
    // ASCII text the bound never refuses a full-reply request that the window check accepts.
    contextLength: 64000,
    maxOutputTokens: 16000,
    // Every endpoint bills a whole request at five times the price once its prompt reaches 100,000 tokens.
    promptTokenLimit: 100000,
    // Covers prompt-cache writes, which these endpoints bill at up to twice the 0.11 input price.
    inputPrice: 0.22,
    outputPrice: 0.55,
    reasoningEffort: "high",
    // Without explicit breakpoints these endpoints cache nothing, and all input bills at ten times the cached price.
    explicitCache: true,
    autoToolChoice: "forced",
    // Its endpoints take no sampling options, and with require_parameters any one of them would leave no endpoint.
    options: ["stop", "tools", "tool_choice", "response_format"],
  },
  {
    id: "openai/gpt-6-luna",
    name: "GPT-6 Luna",
    category: "everyday",
    description: "Efficient reasoning for focused fixes and everyday agent tasks.",
    contextLength: 128000,
    maxOutputTokens: 8192,
    promptTokenLimit: 272000,
    // Includes the regional Azure endpoint's 1.25x cache-write price below the long-prompt threshold.
    inputPrice: 0.1375,
    outputPrice: 0.55,
    reasoningEffort: "high",
    explicitCache: true,
    cacheStyle: "openai",
    outputTokenParameter: "max_completion_tokens",
    options: ["seed", "tools", "tool_choice", "response_format"],
  },
  {
    id: "google/gemini-4-argon",
    name: "Gemini 4 Argon",
    category: "advanced",
    description: "For complex coding and deeper analysis. Uses your plan faster than the everyday models.",
    contextLength: 128000,
    maxOutputTokens: 8192,
    inputPrice: 2,
    outputPrice: 10,
    reasoningEffort: "high",
    explicitCache: true,
    cacheStyle: "google",
    options: ["temperature", "top_p", "seed", "response_format", "tools", "tool_choice", "stop"],
  },
] as const

/**
 * The tier definitions behind the pricing page's planned lists (`PLANNED_EVERYDAY` and `PLANNED_PREMIUM` in
 * packages/web/src/lib/codium-pricing.ts; a test keeps the two equal): every plan gets Terra, DeepSeek, Luna, Haiku,
 * Grok and Gemini, and Max and Ultra add Sol, Astra, Fable, Opus and Sonnet (owner, 23 Dec). Kimi is not offered.
 *
 * A definition is not a served route. Each stays staged until a captured OpenRouter ZDR endpoint record for it is
 * accepted (`ROUTE_ACCEPTANCES`), and every request carries `zdr: true` whatever this list says. Known when this was
 * written: Terra and Astra had ZDR only through OpenRouter's `azure` tags (27 Oct), no ZDR route for Grok is recorded,
 * and Anthropic requires 30-day retention for Fable, so Fable cannot be served unless a ZDR route for it appears.
 * `providerOnly` tags, windows and price ceilings of models outside `CODIUM_MODELS` are unverified until then.
 */
export const CODIUM_TIER_MODELS = [
  { ...CODIUM_MODELS[0], minPlan: "vector-10", lab: "deepseek", weight: 1 },
  { ...CODIUM_MODELS[1], minPlan: "vector-10", lab: "anthropic", weight: (0.22 + 0.55) / 1.5 },
  { ...CODIUM_MODELS[2], contextLength: 256000, minPlan: "vector-10", lab: "openai", weight: (0.1375 + 0.55) / 1.5 },
  {
    ...CODIUM_MODELS[2],
    id: "openai/gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    description: "Balanced reasoning for everyday coding and larger fixes.",
    // The 27 Oct notes record only the azure/eu tag and this 1.50 / 6 ceiling (codium-tiers-v3.md §1a). What that
    // endpoint charges, cache writes included, is unverified until it is captured.
    inputPrice: 1.5,
    outputPrice: 6,
    providerOnly: ["azure/eu"],
    minPlan: "vector-10",
    lab: "openai",
    weight: (1.5 + 6) / 1.5,
  },
  {
    id: "x-ai/grok-4.7",
    name: "Grok 4.7",
    category: "advanced",
    description: "Reasoning and agent work with quick replies.",
    // The whole request is billed at twice the price once its prompt reaches 200,000 tokens. This window less the reply
    // is 95,808 tokens, which the gateway's prompt bound counts as at most 193,616 for ASCII text.
    contextLength: 104000,
    maxOutputTokens: 8192,
    promptTokenLimit: 200000,
    // Regional endpoints add 10% to the 2 / 6 list price.
    inputPrice: 2.2,
    outputPrice: 6.6,
    reasoningEffort: "high",
    // Its reasoning models refuse stop, frequency_penalty and presence_penalty.
    options: ["temperature", "top_p", "seed", "response_format", "tools", "tool_choice"],
    minPlan: "vector-10",
    lab: "xai",
    weight: (2.2 + 6.6) / 1.5,
  },
  { ...CODIUM_MODELS[3], minPlan: "vector-10", lab: "google", weight: (2 + 10) / 1.5 },
  {
    ...CODIUM_MODELS[3],
    id: "google/gemini-4-argon:long",
    upstream: "google/gemini-4-argon",
    name: "Gemini 4 Argon Long",
    contextLength: 256000,
    tierContext: { "vector-50": 256000, "vector-100": 512000, "vector-200": 768000 },
    minPlan: "vector-50",
    manualOnly: true,
    lab: "google",
    weight: (2 + 10) / 1.5,
  },
  {
    ...CODIUM_MODELS[0],
    id: "deepseek/deepseek-v4.1-flash-1017:long",
    upstream: "deepseek/deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash Long",
    contextLength: 512000,
    tierContext: { "vector-100": 512000, "vector-200": 768000 },
    minPlan: "vector-100",
    manualOnly: true,
    lab: "deepseek",
    weight: 1,
  },
  {
    id: "anthropic/claude-sonnet-5.5",
    name: "Claude Sonnet 5.5",
    category: "advanced",
    description: "Careful coding and review across larger changes.",
    contextLength: 200000,
    maxOutputTokens: 16384,
    inputPrice: 2.75,
    outputPrice: 11,
    reasoningEffort: "high",
    explicitCache: true,
    autoToolChoice: "forced",
    options: ["stop", "tools", "tool_choice", "response_format"],
    providerOnly: ["amazon-bedrock", "google-vertex/global", "google-vertex/us", "google-vertex/europe"],
    minPlan: "vector-100",
    lab: "anthropic",
    weight: (2.75 + 11) / 1.5,
  },
  {
    ...CODIUM_MODELS[2],
    id: "openai/gpt-6.1-sol",
    name: "GPT-6.1 Sol High",
    description: "Higher-effort coding and reasoning.",
    inputPrice: 2.75,
    outputPrice: 11,
    minPlan: "vector-100",
    providerOnly: ["azure"],
    lab: "openai",
    weight: (2.75 + 11) / 1.5,
  },
  {
    ...CODIUM_MODELS[2],
    id: "openai/gpt-6.1-sol:deep",
    upstream: "openai/gpt-6.1-sol",
    name: "GPT-6.1 Sol Deep",
    description: "Extra-high effort for difficult coding and review.",
    maxOutputTokens: 16384,
    inputPrice: 2.75,
    outputPrice: 11,
    reasoningEffort: "xhigh",
    providerOnly: ["azure"],
    minPlan: "vector-100",
    lab: "openai",
    weight: (2.75 + 11) / 1.5,
  },
  {
    ...CODIUM_MODELS[3],
    id: "google/gemini-4-argon:fast",
    upstream: "google/gemini-4-argon",
    name: "Gemini 4 Argon Fast",
    inputPrice: 3.6,
    outputPrice: 18,
    providerOnly: ["google-vertex/global/priority"],
    manualOnly: true,
    minPlan: "vector-100",
    lab: "google",
    weight: (3.6 + 18) / 1.5,
  },
  {
    id: "anthropic/claude-opus-5.5",
    name: "Claude Opus 5.5",
    category: "advanced",
    description: "For demanding coding and review.",
    contextLength: 200000,
    maxOutputTokens: 32768,
    inputPrice: 5.5,
    outputPrice: 22,
    reasoningEffort: "high",
    explicitCache: true,
    autoToolChoice: "forced",
    options: ["stop", "tools", "tool_choice", "response_format"],
    providerOnly: [
      "amazon-bedrock",
      "amazon-bedrock/eu-west-1",
      "amazon-bedrock/us-east-1",
      "google-vertex/global",
      "google-vertex/us",
      "google-vertex/europe",
    ],
    minPlan: "vector-100",
    lab: "anthropic",
    weight: (5.5 + 22) / 1.5,
  },
  {
    ...CODIUM_MODELS[2],
    id: "openai/gpt-6-astra",
    name: "GPT-6 Astra",
    category: "advanced",
    description: "For the hardest coding and reasoning. Uses your plan fastest.",
    maxOutputTokens: 16384,
    inputPrice: 13.75,
    outputPrice: 55,
    providerOnly: ["azure", "azure/us"],
    // Picked by a person only: never an Auto role, a helper or a judge.
    manualOnly: true,
    minPlan: "vector-100",
    lab: "openai",
    weight: (13.75 + 55) / 1.5,
  },
  {
    id: "anthropic/claude-fable-5.1",
    name: "Claude Fable 5.1",
    category: "advanced",
    description: "For long and difficult work. Uses your plan fastest.",
    contextLength: 200000,
    maxOutputTokens: 16384,
    inputPrice: 13.75,
    outputPrice: 55,
    reasoningEffort: "high",
    explicitCache: true,
    autoToolChoice: "forced",
    options: ["stop", "tools", "tool_choice", "response_format"],
    manualOnly: true,
    minPlan: "vector-100",
    lab: "anthropic",
    weight: (13.75 + 55) / 1.5,
  },
  {
    ...CODIUM_MODELS[2],
    id: "openai/gpt-6.1-sol:deepest",
    upstream: "openai/gpt-6.1-sol",
    name: "GPT-6.1 Sol Deepest",
    description: "Maximum effort with a larger reasoning and reply window.",
    contextLength: 256000,
    maxOutputTokens: 32768,
    inputPrice: 2.75,
    outputPrice: 11,
    reasoningEffort: "max",
    providerOnly: ["azure"],
    minPlan: "vector-200",
    lab: "openai",
    weight: (2.75 + 11) / 1.5,
  },
] as const

export const CODIUM_AUTO_ROLES = {
  "vector-10": {
    floor: "openai/gpt-6-luna",
    default: "deepseek/deepseek-v4.1-flash-1017",
    ceiling: "deepseek/deepseek-v4.1-flash-1017",
  },
  "vector-50": {
    floor: "openai/gpt-6-luna",
    default: "deepseek/deepseek-v4.1-flash-1017",
    ceiling: "google/gemini-4-argon",
  },
  "vector-100": {
    floor: "openai/gpt-6-luna",
    default: "deepseek/deepseek-v4.1-flash-1017",
    ceiling: "openai/gpt-6.1-sol:deep",
  },
  "vector-200": {
    floor: "openai/gpt-6-luna",
    default: "deepseek/deepseek-v4.1-flash-1017",
    ceiling: "openai/gpt-6.1-sol:deepest",
  },
} as const
export const CODIUM_REVIEW_PAIRS = {
  "vector-10": {
    triage: "deepseek/deepseek-v4.1-flash-1017",
    confirm: "openai/gpt-6-luna",
    panelJudge: "anthropic/claude-haiku-5.5",
  },
  "vector-50": {
    triage: "deepseek/deepseek-v4.1-flash-1017",
    confirm: "google/gemini-4-argon",
    panelJudge: "anthropic/claude-haiku-5.5",
  },
  "vector-100": {
    triage: "deepseek/deepseek-v4.1-flash-1017",
    confirm: "openai/gpt-6.1-sol:deep",
    panelJudge: "anthropic/claude-sonnet-5.5",
  },
  "vector-200": {
    triage: "deepseek/deepseek-v4.1-flash-1017",
    confirm: "openai/gpt-6.1-sol:deepest",
    panelJudge: "anthropic/claude-opus-5.5",
  },
} as const
export const CODIUM_JUDGES = {
  "vector-10": {},
  "vector-50": judges("vector-50", "google/gemini-4-argon", "openai/gpt-6.1-terra"),
  "vector-100": judges("vector-100", "anthropic/claude-sonnet-5.5", "openai/gpt-6.1-sol:deep"),
  "vector-200": judges("vector-200", "anthropic/claude-opus-5.5", "openai/gpt-6.1-sol:deepest"),
} as const

/** `judge` for every model the plan may use, and `other` for the models of the judge's own lab. */
function judges(plan: CodiumPlan.PlanId, judge: string, other: string) {
  const lab = CODIUM_TIER_MODELS.find((model) => model.id === judge)!.lab
  return Object.fromEntries(
    CODIUM_TIER_MODELS.filter((model) => CodiumPlan.rank(model.minPlan) <= CodiumPlan.rank(plan)).map((model) => [
      model.id,
      model.lab === lab ? other : judge,
    ]),
  )
}
