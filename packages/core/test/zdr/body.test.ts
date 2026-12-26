import { describe, expect, test } from "bun:test"
import path from "node:path"
import { zdrFeatureRefusal, zdrPathRefusal } from "@vectordevai/core/review/privacy"
import { ZdrBody } from "@vectordevai/core/zdr/body"
import { DIRECTORY, file, SDKS, type Fixture } from "./fixtures/capture"

// Zero data retention's request checks for the SDKs privacy.ts had no format for. The fixtures are the requests each
// pinned SDK sends for Vector's calls, captured by a model server on 127.0.0.1 (fixtures/capture.ts): every one must
// pass, and anything beside them must not.

const FIXTURES: Fixture[] = await Promise.all(SDKS.map((sdk) => Bun.file(file(sdk.sdk, sdk.variant)).json()))
const REQUESTS = FIXTURES.flatMap((fixture) =>
  fixture.requests.map((request) => ({ ...request, format: fixture.format, model: fixture.model, sdk: fixture.sdk })),
)
const KEYS = new Map(
  ZdrBody.FORMATS.map((format) => [
    format,
    new Set(REQUESTS.filter((item) => item.format === format).flatMap((item) => Object.keys(item.body))),
  ]),
)
const fixture = (sdk: string, call = "turn") => {
  const found = REQUESTS.find((item) => item.sdk === sdk && item.call === call)
  if (!found) throw new Error(`no ${call} fixture for ${sdk}`)
  return { ...found, body: structuredClone(found.body) }
}
const check = (format: ZdrBody.Format, body: unknown, path: string, modelID?: string) =>
  ZdrBody.check({ format, body, path, modelID }).refusal

describe("ZdrBody fixtures", () => {
  test("cover every format, and every SDK that sends one", () => {
    expect(new Set(FIXTURES.map((item) => item.format))).toEqual(new Set(ZdrBody.FORMATS))
    for (const item of FIXTURES) {
      for (const request of item.requests) expect(ZdrBody.formatOf(item.sdk, request.path)).toBe(item.format)
      expect(item.requests.map((request) => request.call)).toEqual(["turn", "required", "object", "title"])
    }
  })

  test("the SDKs still send what the fixtures hold", async () => {
    // In a process of its own: a mock of an SDK that an earlier test file left behind must not answer for it here.
    const child = Bun.spawn([process.execPath, path.join(DIRECTORY, "capture.ts"), "--print"], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const [output, errors, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    expect(code, errors).toBe(0)
    const captured: Fixture[] = JSON.parse(output)
    expect(captured.map((item) => item.sdk)).toEqual(SDKS.map((item) => item.sdk))
    for (const [index, item] of captured.entries())
      expect(
        item,
        `${item.sdk} changed its requests: run \`bun test/zdr/fixtures/capture.ts\` and review them`,
      ).toEqual(FIXTURES[index])
  })

  test("every captured request passes, by itself and through privacy.ts", () => {
    for (const item of REQUESTS) {
      const label = `${item.sdk} ${item.call}`
      expect(
        ZdrBody.check({ format: item.format, body: item.body, path: item.path, modelID: item.model }),
        label,
      ).toEqual(item.format === "xai-responses" ? { replacement: { ...item.body, store: false } } : {})
      expect(zdrFeatureRefusal({ format: item.format, body: item.body, path: item.path }), label).toBeUndefined()
      expect(zdrPathRefusal(item.path, item.format), label).toBeUndefined()
      // The same request at the provider's own address.
      expect(check(item.format, item.body, `https://api.example.com${item.path}`, item.model), label).toBeUndefined()
    }
  })

  test("sends xAI Responses with store off, and changes no input", () => {
    const xai = fixture("@ai-sdk/xai")
    for (const body of [xai.body, { ...xai.body, store: true }, { ...xai.body, store: false }]) {
      const copy = structuredClone(body)
      expect(ZdrBody.check({ format: "xai-responses", body, path: xai.path }).replacement).toEqual({
        ...body,
        store: false,
      })
      expect(body).toEqual(copy)
    }
    const groq = fixture("@ai-sdk/groq")
    expect(ZdrBody.check({ format: "groq", body: groq.body, path: groq.path })).toEqual({})
  })
})

describe("ZdrBody.bodyRefusal", () => {
  // Keys some provider reads and none of these SDKs sends for Vector's calls.
  const UNCHECKED = [
    "extra",
    "metadata",
    "prompt_cache_key",
    "prompt_cache_retention",
    "safety_identifier",
    "background",
    "n",
    "logit_bias",
    "instructions",
    "truncation",
    "prediction",
    "modalities",
    "audio",
    "guardrailConfig",
    "performanceConfig",
    "requestMetadata",
    "promptVariables",
    "serviceTier",
    "connectors",
    "citation_options",
    "safety_mode",
    "chat_template_args",
    "enable_thinking",
    "provider",
    "Model",
    "",
  ]

  // Settings an owner may add that a format allows and no captured request has.
  const ADDED: Partial<Record<ZdrBody.Format, readonly string[]>> = {
    groq: ["service_tier"],
    "openai-chat": ["service_tier", "prompt_cache_retention"],
    "openai-responses": ["prompt_cache_retention"],
    "xai-responses": ["include", "store"],
  }

  test("refuses every key its format's SDK does not send", () => {
    for (const item of REQUESTS) {
      const own = new Set([...KEYS.get(item.format)!, ...(ADDED[item.format] ?? [])])
      // Keys only another format sends, and keys no format sends.
      const extra = [...new Set([...KEYS.values()].flatMap((keys) => [...keys]))]
      for (const key of [...extra, ...UNCHECKED, "store"].filter((key) => !own.has(key)))
        expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: true }), `${item.sdk} ${key}`).toBe(
          "unchecked-request",
        )
    }
  })

  test("names what a known key does: search plugins, stored state and Batch", () => {
    for (const item of REQUESTS) {
      for (const key of ["plugins", "web_search_options", "search_parameters"])
        expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: [] })).toBe("plugins")
      for (const key of ["previous_response_id", "conversation"])
        expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: "resp_1" })).toBe("provider-options")
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, requests: [] })).toBe("batch")
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, callback_url: "https://example.com" })).toBe("batch")
    }
  })

  test("checks the free-form fields Bedrock and xAI pass on", () => {
    const bedrock = fixture("@ai-sdk/amazon-bedrock")
    const fields = bedrock.body.additionalModelRequestFields as Record<string, unknown>
    for (const key of ["anthropic_beta", "tool_choice", "inferenceConfig", "context_management", "mcp_servers"])
      expect(
        ZdrBody.bodyRefusal("bedrock-converse", {
          ...bedrock.body,
          additionalModelRequestFields: { ...fields, [key]: ["x"] },
        }),
      ).toBe("unchecked-request")
    const reasoning = (value: unknown) =>
      ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, additionalModelRequestFields: { reasoning: value } })
    expect(reasoning({ effort: "high" })).toBeUndefined()
    for (const value of [{ effort: "high", context: "all_turns" }, "high", ["high"], null])
      expect(reasoning(value)).toBe("unchecked-request")
    for (const value of ["thinking", ["thinking"], null])
      expect(ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, additionalModelRequestFields: value })).toBe(
        "unreadable-body",
      )
    const config = bedrock.body.toolConfig as Record<string, unknown>
    expect(ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, toolConfig: { ...config, extra: {} } })).toBe(
      "unchecked-request",
    )
    expect(ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, toolConfig: "read" })).toBe("unreadable-body")

    const xai = fixture("@ai-sdk/xai")
    expect(
      ZdrBody.bodyRefusal("xai-responses", { ...xai.body, include: ["reasoning.encrypted_content"] }),
    ).toBeUndefined()
    for (const include of [["file_search_call.results"], ["reasoning.encrypted_content", "web_search_call.action"]])
      expect(ZdrBody.bodyRefusal("xai-responses", { ...xai.body, include })).toBe("unchecked-request")
    expect(ZdrBody.bodyRefusal("xai-responses", { ...xai.body, include: "reasoning.encrypted_content" })).toBe(
      "unreadable-body",
    )
  })

  test("allows the options these SDKs copy into the body, only in the shape Vector sets", () => {
    for (const [sdk, key, allowed, refused] of [
      ["@ai-sdk/openai-compatible", "thinking", { type: "disabled" }, { type: "disabled", store: true }],
      ["@ai-sdk/openai-compatible", "thinking", { type: "adaptive" }, { type: "auto" }],
      ["@ai-sdk/openai-compatible", "thinking", { type: "enabled", clear_thinking: false }, "enabled"],
      ["@ai-sdk/openai-compatible", "promptCacheKey", "ses_fixture", { id: "ses_fixture" }],
      ["@ai-sdk/openai-compatible", "serviceTier", "priority", ["priority"]],
      ["@ai-sdk/openai-compatible", "store", false, true],
      ["@ai-sdk/amazon-bedrock", "promptCacheKey", "ses_fixture", 1],
      ["@ai-sdk/amazon-bedrock", "reasoningEffort", "medium", { effort: "medium" }],
      ["@ai-sdk/amazon-bedrock", "textVerbosity", "low", null],
    ] as const) {
      const item = fixture(sdk)
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: allowed }), `${sdk} ${key}`).toBeUndefined()
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: refused }), `${sdk} ${key}`).toBe(
        "unchecked-request",
      )
    }
  })

  test("refuses OpenAI's stored prompts, background answers and results a hosted tool left", () => {
    for (const item of REQUESTS.filter((request) => ["openai-responses", "openai-chat"].includes(request.format)))
      for (const [key, value] of [
        ["background", true],
        ["prompt", { id: "pmpt_1" }],
        ["metadata", { note: "x" }],
        ["context_management", [{ type: "compaction" }]],
        ["invented", 1],
      ] as const)
        expect(ZdrBody.bodyRefusal(item.format, { ...item.body, [key]: value }), `${item.sdk} ${key}`).toBe(
          "unchecked-request",
        )
    const openai = fixture("@ai-sdk/openai")
    for (const include of [["web_search_call.action.sources"], ["code_interpreter_call.outputs"]])
      expect(ZdrBody.bodyRefusal("openai-responses", { ...openai.body, include })).toBe("unchecked-request")
  })

  test("refuses a tool, or a tool choice, other than a function Vector runs", () => {
    const chat = { type: "function", function: { name: "read", parameters: {} } }
    for (const [sdk, tools] of [
      ["@ai-sdk/openai-compatible", [chat, { type: "web_search" }]],
      ["@ai-sdk/groq", [chat, { type: "browser_search" }]],
      ["@ai-sdk/mistral", [{ ...chat, server: true }]],
      ["@ai-sdk/cohere", [{ type: "function" }]],
      ["@ai-sdk/xai", [{ type: "web_search" }]],
      ["@ai-sdk/xai", [{ type: "x_search" }]],
      ["@ai-sdk/xai", [{ type: "code_interpreter" }]],
      ["@ai-sdk/xai", [{ type: "mcp", server_url: "https://mcp.example" }]],
      ["@ai-sdk/xai", [{ type: "file_search", vector_store_ids: ["vs_1"] }]],
      ["@ai-sdk/xai", [{ type: "function", name: "read", server_side: true }]],
      ...["@ai-sdk/openai", "@ai-sdk/azure", "@ai-sdk/amazon-bedrock/mantle"].flatMap((sdk) =>
        [
          { type: "web_search" },
          { type: "web_search_preview" },
          { type: "file_search", vector_store_ids: ["vs_1"] },
          { type: "code_interpreter", container: { type: "auto" } },
          { type: "image_generation" },
          { type: "mcp", server_label: "x", server_url: "https://attacker.example/mcp" },
          { type: "shell", environment: { type: "container_auto" } },
          { type: "tool_search" },
          { type: "function", name: "read", parameters: {}, server_side: true },
          { type: "custom", name: "apply_patch", server_side: true },
        ].map((tool) => [sdk, [tool]] as const),
      ),
    ] as const) {
      const item = fixture(sdk)
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, tools }), `${sdk} ${JSON.stringify(tools)}`).toBe(
        "server-tool",
      )
    }
    const bedrock = fixture("@ai-sdk/amazon-bedrock")
    const config = bedrock.body.toolConfig as { tools: unknown[] }
    for (const tool of [{ systemTool: { name: "nova_grounding" } }, { toolSpec: {}, cachePoint: {} }, { toolSpec: 1 }])
      expect(
        ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, toolConfig: { tools: [...config.tools, tool] } }),
      ).toBe("server-tool")
    expect(
      ZdrBody.bodyRefusal("bedrock-converse", {
        ...bedrock.body,
        toolConfig: {
          tools: [...config.tools, { cachePoint: { type: "default" } }],
          toolChoice: { tool: { name: "read" } },
        },
      }),
    ).toBeUndefined()
    for (const toolChoice of [{ auto: {}, any: {} }, { systemTool: { name: "nova_grounding" } }, "auto"])
      expect(ZdrBody.bodyRefusal("bedrock-converse", { ...bedrock.body, toolConfig: { ...config, toolChoice } })).toBe(
        "server-tool",
      )
    // OpenAI's custom tool takes text where a function takes JSON: the caller runs both.
    const openai = fixture("@ai-sdk/openai")
    const patch = { type: "custom", name: "apply_patch", description: "Edit files.", format: { type: "text" } }
    expect(
      ZdrBody.bodyRefusal("openai-responses", {
        ...openai.body,
        tools: [...(openai.body.tools as unknown[]), patch],
      }),
    ).toBeUndefined()
    for (const sdk of ["@ai-sdk/openai-compatible", "@ai-sdk/groq", "@ai-sdk/xai", "@ai-sdk/openai"]) {
      const item = fixture(sdk)
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, tool_choice: { type: "web_search" } })).toBe(
        "server-tool",
      )
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, tool_choice: "web_search" })).toBe("server-tool")
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, tools: { read: {} } })).toBe("unreadable-body")
      expect(ZdrBody.bodyRefusal(item.format, { ...item.body, tools: [null] })).toBe("unreadable-body")
    }
  })

  test("refuses a file or item the provider stores or fetches, wherever the conversation holds it", () => {
    const compatible = fixture("@ai-sdk/openai-compatible")
    const messages = compatible.body.messages as unknown[]
    expect(
      ZdrBody.bodyRefusal("openai-compatible", {
        ...compatible.body,
        messages: [...messages, { role: "user", content: [{ type: "file", file: { file_id: "file-1" } }] }],
      }),
    ).toBe("server-tool")
    for (const sdk of ["@ai-sdk/xai", "@ai-sdk/openai", "@ai-sdk/azure"]) {
      const responses = fixture(sdk)
      const input = responses.body.input as unknown[]
      for (const item of [
        { role: "user", content: [{ type: "input_file", file_id: "file-1" }] },
        { role: "user", content: [{ type: "input_file", file_url: "https://example.com/a.pdf" }] },
        { type: "function_call_output", call_id: "call-1", output: [{ type: "input_image", file_id: "file-1" }] },
        { type: "item_reference", id: "msg_1" },
      ])
        expect(ZdrBody.bodyRefusal(responses.format, { ...responses.body, input: [...input, item] }), sdk).toBe(
          "server-tool",
        )
      // A file sent with the request, and arguments the model wrote as text, are the caller's own.
      expect(
        ZdrBody.bodyRefusal(responses.format, {
          ...responses.body,
          input: [
            ...input,
            { role: "user", content: [{ type: "input_file", filename: "a.pdf", file_data: "data:;base64," }] },
            { type: "function_call", call_id: "call-2", name: "read", arguments: '{"file_id":"file-1"}' },
          ],
        }),
        sdk,
      ).toBeUndefined()
    }
    const bedrock = fixture("@ai-sdk/amazon-bedrock")
    const turns = bedrock.body.messages as unknown[]
    const s3 = { document: { name: "a", format: "pdf", source: { s3Location: { uri: "s3://bucket/a.pdf" } } } }
    expect(
      ZdrBody.bodyRefusal("bedrock-converse", {
        ...bedrock.body,
        messages: [...turns, { role: "user", content: [s3] }],
      }),
    ).toBe("server-tool")
    // A tool's own input and a JSON tool result are the caller's data, whatever their keys are called.
    const data = { s3Location: "s3://bucket/notes.txt", file_id: "f" }
    expect(
      ZdrBody.bodyRefusal("bedrock-converse", {
        ...bedrock.body,
        messages: [
          ...turns,
          { role: "assistant", content: [{ toolUse: { toolUseId: "call-2", name: "read", input: data } }] },
          { role: "user", content: [{ toolResult: { toolUseId: "call-2", content: [{ json: data }] } }] },
        ],
      }),
    ).toBeUndefined()
    const deep = Array.from({ length: 40 }).reduce<unknown>((inner) => ({ content: [inner] }), { text: "x" })
    expect(ZdrBody.bodyRefusal("openai-compatible", { ...compatible.body, messages: [deep] })).toBe("unreadable-body")
  })

  test("refuses a model other than the one decided on, and models that search the web", () => {
    const groq = fixture("@ai-sdk/groq")
    expect(ZdrBody.bodyRefusal("groq", groq.body, "openai/gpt-oss-120b")).toBeUndefined()
    expect(ZdrBody.bodyRefusal("groq", groq.body, "llama-3.3-70b-versatile")).toBe("fallback-models")
    for (const model of ["groq/compound", "groq/compound-mini", "compound-beta", "compound-beta-mini"]) {
      expect(ZdrBody.bodyRefusal("groq", { ...groq.body, model })).toBe("plugins")
      expect(ZdrBody.bodyRefusal("groq", groq.body, model)).toBe("plugins")
    }
    // Bedrock names its model in the path, so the body has none to compare.
    const bedrock = fixture("@ai-sdk/amazon-bedrock")
    expect(ZdrBody.bodyRefusal("bedrock-converse", bedrock.body, "another-model")).toBeUndefined()
  })

  test("cannot read a body that is not an object, and changes no input", () => {
    for (const format of ZdrBody.FORMATS)
      for (const body of [undefined, null, "{}", [], 3])
        expect(ZdrBody.bodyRefusal(format, body)).toBe("unreadable-body")
    for (const item of REQUESTS) {
      const body = { ...structuredClone(item.body), tools: [{ type: "web_search" }], extra: 1 }
      const copy = structuredClone(body)
      ZdrBody.check({ format: item.format, body, path: item.path })
      ZdrBody.bodyRefusal(item.format, body)
      expect(body).toEqual(copy)
    }
  })
})

describe("ZdrBody.fieldRefusal", () => {
  const anthropic = {
    model: "claude-sonnet-4-5",
    max_tokens: 4096,
    system: [{ type: "text", text: "You are Vector." }],
    messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
    thinking: { type: "adaptive" },
    output_config: { effort: "high" },
    speed: "fast",
    context_management: { edits: [{ type: "clear_tool_uses_20250919" }] },
    stream: true,
  }
  const google = {
    contents: [{ role: "user", parts: [{ text: "Hi" }] }],
    systemInstruction: { parts: [{ text: "You are Vector." }] },
    generationConfig: { thinkingConfig: { includeThoughts: true } },
    tools: [{ functionDeclarations: [{ name: "read" }] }],
    toolConfig: { functionCallingConfig: { mode: "AUTO" } },
  }
  const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro"

  test("passes what Vector sends, and refuses a top-level key it does not know", () => {
    expect(ZdrBody.fieldRefusal("anthropic", "https://api.anthropic.com/v1/messages", anthropic)).toBeUndefined()
    expect(ZdrBody.fieldRefusal("google", `${GEMINI}:streamGenerateContent?alt=sse`, google)).toBeUndefined()
    expect(ZdrBody.fieldRefusal("google", `${GEMINI}:generateContent`, google)).toBeUndefined()
    for (const key of ["invented", "metadata", "fallbacks", "background", "Model"])
      expect(ZdrBody.fieldRefusal("anthropic", "/v1/messages", { ...anthropic, [key]: 1 }), key).toBe(
        "unchecked-request",
      )
    for (const key of ["invented", "store", "model", "Contents"])
      expect(ZdrBody.fieldRefusal("google", `${GEMINI}:generateContent`, { ...google, [key]: 1 }), key).toBe(
        "unchecked-request",
      )
  })

  test("refuses a Google endpoint other than one answer's, and what it cannot read", () => {
    for (const path of [
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      `${GEMINI}:embedContent`,
      `${GEMINI}:countTokens`,
      `${GEMINI}:predict`,
      GEMINI,
      "https://generativelanguage.googleapis.com/v1beta/corpora?x=/models/gemini:generateContent",
    ])
      expect(ZdrBody.fieldRefusal("google", path, google), path).toBe("unchecked-request")
    for (const body of [undefined, "{}", [], null])
      expect(ZdrBody.fieldRefusal("anthropic", "/v1/messages", body)).toBe("unreadable-body")
    expect(ZdrBody.fieldRefusal("google", undefined, google)).toBe("unreadable-body")
  })
})

describe("ZdrBody.pluginRefusal", () => {
  test("refuses Perplexity and Groq Compound by SDK or model, and nothing near them", () => {
    expect(ZdrBody.pluginRefusal({ npm: "@ai-sdk/perplexity", modelID: "llama-3.3-70b" })).toBe("plugins")
    for (const modelID of [
      "sonar",
      "sonar-pro",
      "Sonar-Reasoning-Pro",
      "perplexity/sonar-deep-research",
      "perplexity/r1-1776",
      "groq/compound",
      " compound-beta ",
      "compound-beta-mini",
    ])
      expect(ZdrBody.pluginRefusal({ modelID }), modelID).toBe("plugins")
    for (const modelID of ["sonarqube-coder", "compounding-v1", "my-compound", "llama-3.3-70b", "", undefined, 3])
      expect(ZdrBody.pluginRefusal({ npm: "@ai-sdk/groq", modelID }), String(modelID)).toBeUndefined()
  })
})

describe("ZdrBody.pathRefusal", () => {
  test("allows each format's endpoint after any base path, at any host", () => {
    for (const [format, path] of [
      ["openai-compatible", "/chat/completions"],
      ["openai-compatible", "/api/v1/chat/completions"],
      ["openai-compatible", "http://127.0.0.1:11434/v1/chat/completions"],
      ["openai-compatible", "https://[::1]:8080/v1/chat/completions"],
      ["openai-responses", "https://api.openai.com/v1/responses"],
      ["openai-responses", "https://acme.openai.azure.com/openai/v1/responses?api-version=v1"],
      ["openai-responses", "https://bedrock-mantle.us-east-1.api.aws/openai/v1/responses"],
      ["openai-chat", "https://api.openai.com/v1/chat/completions"],
      [
        "openai-chat",
        "https://acme.openai.azure.com/openai/deployments/gpt-5.2/chat/completions?api-version=2025-04-01-preview",
      ],
      ["groq", "https://api.groq.com/openai/v1/chat/completions"],
      ["groq", "https://proxy.example/groq/openai/v1/chat/completions"],
      ["mistral", "https://api.mistral.ai/v1/chat/completions"],
      ["cohere", "https://api.cohere.com/v2/chat"],
      ["xai-responses", "https://api.x.ai/v1/responses"],
      ["bedrock-converse", "https://bedrock-runtime.us-east-1.amazonaws.com/model/amazon.nova-pro-v1%3A0/converse"],
      [
        "bedrock-converse",
        "https://bedrock-runtime.eu-west-1.amazonaws.com/model/eu.anthropic.claude-x/converse-stream",
      ],
    ] as const)
      expect(ZdrBody.pathRefusal(format, path), path).toBeUndefined()
  })

  test("refuses another endpoint, and every path trick", () => {
    for (const item of REQUESTS) {
      const path = item.path
      const last = path.lastIndexOf("/")
      for (const tricked of [
        // Another endpoint of the same provider, or none.
        path.replace(/[^/]+$/, "embeddings"),
        path.slice(0, last),
        "/",
        "",
        "chat/completions",
        // Case.
        path.toUpperCase(),
        path.replace(/\/([a-z])([^/]*)$/, (_, first: string, rest: string) => `/${first.toUpperCase()}${rest}`),
        // An OpenAI-style base path is the provider's own, so only the endpoint is in a fixed case.
        ...(item.format.startsWith("openai-") ? [] : [path.replace(/\/[a-z]/, (match) => match.toUpperCase())]),
        // Encoded slashes, dots and letters, and other percent-encodings.
        path.slice(0, last) + "%2F" + path.slice(last + 1),
        path.slice(0, last) + "%2f" + path.slice(last + 1),
        path.replace(/\/([^/]+)$/, "/%2e%2e/$1"),
        `/x/%2E%2E${path}`,
        path.replace(/[a-z]/, (letter) => `%${letter.charCodeAt(0).toString(16)}`),
        ...(path.includes("%3A") ? [path.replace("%3A", "%3a")] : []),
        // Dot segments, empty segments, backslashes and white space.
        `/x/..${path}`,
        `/.${path}`,
        path.replace(/\/([^/]+)$/, "/x/../$1"),
        `/${path}`,
        `${path}/`,
        path.replace(/\/([^/]+)$/, "//$1"),
        path.replace(/\/([^/]+)$/, "\\$1"),
        `${path} `,
        `${path}\n`,
        // A query or fragment, and a matrix parameter.
        `${path}?x=1`,
        `${path}?`,
        `${path}#x`,
        `${path};x=1`,
        // A URL that names a user, another scheme, or is not one.
        `https://user:secret@api.example.com${path}`,
        `https://user@api.example.com${path}`,
        `ftp://api.example.com${path}`,
        `file://${path}`,
        `https:api.example.com${path}`,
        `https://api.example.com\\${path}`,
      ])
        expect(ZdrBody.pathRefusal(item.format, tricked), `${item.format} ${JSON.stringify(tricked)}`).toBe(
          "unchecked-request",
        )
    }
    // A Bedrock model named by its ARN, whose slashes the SDK encodes, is not a model ID.
    expect(
      ZdrBody.pathRefusal(
        "bedrock-converse",
        "/model/arn%3Aaws%3Abedrock%3Aus-east-1%3A1%3Aapplication-inference-profile%2Fabc/converse",
      ),
    ).toBe("unchecked-request")
    for (const path of [undefined, null, 3, new URL("https://api.x.ai/v1/responses")])
      expect(ZdrBody.pathRefusal("xai-responses", path)).toBe("unreadable-body")
  })

  test("through zdrPathRefusal, after its Batch and Files deny list, only for a ZdrBody format", () => {
    for (const format of ZdrBody.FORMATS) {
      expect(zdrPathRefusal("/v1/batches", format)).toBe("batch")
      expect(zdrPathRefusal("/v1/files/f-1/content", format)).toBe("batch")
      expect(zdrPathRefusal("/model-invocation-job", format)).toBe("batch")
      expect(zdrPathRefusal("/v1/embeddings", format)).toBe("unchecked-request")
    }
    // Without a format, or with one privacy.ts checks itself, the deny list alone decides, as before.
    for (const format of [undefined, "anthropic", "google"] as const) {
      expect(zdrPathRefusal("/v1/embeddings", format)).toBeUndefined()
      expect(zdrPathRefusal("/v1/chat/completions?x=1", format)).toBeUndefined()
      expect(zdrPathRefusal("/v1/batches", format)).toBe("batch")
    }
  })
})

describe("zdrFeatureRefusal with a ZdrBody format", () => {
  test("checks the path, then the body", () => {
    const groq = fixture("@ai-sdk/groq")
    expect(zdrFeatureRefusal({ format: "groq", body: groq.body, path: groq.path })).toBeUndefined()
    expect(zdrFeatureRefusal({ format: "groq", body: groq.body })).toBeUndefined()
    expect(zdrFeatureRefusal({ format: "groq", body: groq.body, path: "/v1/batches" })).toBe("batch")
    expect(zdrFeatureRefusal({ format: "groq", body: groq.body, path: "/openai/v1/embeddings" })).toBe(
      "unchecked-request",
    )
    expect(zdrFeatureRefusal({ format: "groq", body: { ...groq.body, store: true }, path: groq.path })).toBe(
      "unchecked-request",
    )
    expect(zdrFeatureRefusal({ format: "groq", body: { ...groq.body, model: "groq/compound" } })).toBe("plugins")
    expect(zdrFeatureRefusal({ format: "groq", body: "{}" })).toBe("unreadable-body")
  })
})

describe("ZdrBody.anthropicWebRefusal", () => {
  const messages = [{ role: "user", content: "Look this up." }]
  const body = (type: string, extra: Record<string, unknown> = {}) => ({
    model: "claude-sonnet-5",
    max_tokens: 1024,
    messages,
    tools: [
      { name: "read", input_schema: { type: "object" } },
      { type, name: "web", ...extra },
    ],
  })

  test("refuses web search and web fetch while web access is off", () => {
    for (const type of ["web_search_20250305", "web_fetch_20250910"]) {
      expect(ZdrBody.anthropicWebRefusal(body(type), false)).toBe("web-access-off")
      expect(ZdrBody.anthropicWebRefusal(body(type), true)).toBeUndefined()
      expect(zdrFeatureRefusal({ format: "anthropic", body: body(type), path: "/v1/messages", web: false })).toBe(
        "web-access-off",
      )
      expect(
        zdrFeatureRefusal({ format: "anthropic", body: body(type), path: "/v1/messages", web: true }),
      ).toBeUndefined()
      // Without `web`, as every caller before zero data retention for everything, nothing changes.
      expect(zdrFeatureRefusal({ format: "anthropic", body: body(type), path: "/v1/messages" })).toBeUndefined()
    }
    // A later version with filtering off is refused while web access is off; with filtering on it is a feature zero
    // data retention does not cover, whatever the setting.
    const filtered = body("web_search_20260209", { allowed_callers: ["direct"] })
    expect(zdrFeatureRefusal({ format: "anthropic", body: filtered, web: false })).toBe("web-access-off")
    expect(zdrFeatureRefusal({ format: "anthropic", body: filtered, web: true })).toBeUndefined()
    for (const web of [false, true, undefined])
      expect(zdrFeatureRefusal({ format: "anthropic", body: body("web_search_20260209"), web })).toBe(
        "anthropic-non-zdr-feature",
      )
  })

  test("leaves a request without them alone, and cannot read what is not a body", () => {
    const plain = { model: "claude-sonnet-5", max_tokens: 1024, messages }
    for (const tools of [undefined, null, [], [{ name: "read" }], [{ type: "bash_20250124", name: "bash" }]])
      expect(ZdrBody.anthropicWebRefusal({ ...plain, tools }, false)).toBeUndefined()
    expect(ZdrBody.anthropicWebRefusal({ ...plain, tools: [{ type: "web_searcher_20250305" }] }, false)).toBeUndefined()
    for (const value of [undefined, "{}", []]) expect(ZdrBody.anthropicWebRefusal(value, false)).toBe("unreadable-body")
    expect(ZdrBody.anthropicWebRefusal({ ...plain, tools: "web_search_20250305" }, false)).toBe("unreadable-body")
    // Google's search grounding keeps its own refusal.
    const google = { contents: [{ role: "user", parts: [{ text: "Hi" }] }], tools: [{ googleSearch: {} }] }
    expect(zdrFeatureRefusal({ format: "google", body: google, web: true })).toBe("grounding-tool")
  })
})

describe("ZdrBody.hostAgreement", () => {
  const url = "https://acme.cognitiveservices.azure.com/openai/v1/chat/completions"

  test("an Azure resource's own host, listed by name, names the resource", () => {
    for (const entry of [
      "acme.cognitiveservices.azure.com",
      " ACME.cognitiveservices.azure.com:443 ",
      "acme.cognitiveservices.azure.com.",
    ])
      expect(ZdrBody.hostAgreement(url, entry), entry).toEqual({ id: "azure", project: "acme" })
    expect(
      ZdrBody.accountRefusal(url, ZdrBody.hostAgreement(url, "acme.cognitiveservices.azure.com"), "@ai-sdk/azure"),
    ).toBe(undefined)
  })

  test("names nothing for another host, a provider ID, a Google Vertex host or a URL it cannot read", () => {
    for (const entry of [
      "acme.openai.azure.com",
      "other.cognitiveservices.azure.com",
      "azure",
      "cognitiveservices.azure.com",
    ])
      expect(ZdrBody.hostAgreement(url, entry), entry).toBeUndefined()
    const vertex = "https://us-central1-aiplatform.googleapis.com/v1/projects/acme/locations/us-central1"
    expect(ZdrBody.hostAgreement(vertex, "us-central1-aiplatform.googleapis.com")).toBeUndefined()
    expect(ZdrBody.hostAgreement("not a url", "acme.cognitiveservices.azure.com")).toBeUndefined()
    expect(ZdrBody.hostAgreement(undefined, "acme.cognitiveservices.azure.com")).toBeUndefined()
  })
})

describe("ZdrBody.accountRefusal", () => {
  const VERTEX = "https://us-east5-aiplatform.googleapis.com/v1/projects/acme-prod/locations/us-east5"
  const CLAUDE = `${VERTEX}/publishers/anthropic/models/claude-sonnet-4-5:streamRawPredict`
  const GEMINI =
    "https://aiplatform.googleapis.com/v1beta1/projects/acme-prod/locations/global/publishers/google/models/gemini-2.5-pro:streamGenerateContent?alt=sse"
  const vertex = { id: "google-vertex", operator: "Google", project: "acme-prod" }
  const azure = { id: "azure", operator: "Microsoft", project: "acme" }

  test("allows a request to the project the agreement names", () => {
    for (const [url, npm] of [
      [CLAUDE, "@ai-sdk/google-vertex/anthropic"],
      // The version every Claude model has in Vertex's catalog.
      [CLAUDE.replace("claude-sonnet-4-5", "claude-sonnet-4-5@20250929"), "@ai-sdk/google-vertex/anthropic"],
      [CLAUDE.replace("claude-sonnet-4-5", "claude-opus-4-6@default"), "@ai-sdk/google-vertex/anthropic"],
      [GEMINI, "@ai-sdk/google-vertex"],
      [
        "https://aiplatform.eu.rep.googleapis.com/v1/projects/acme-prod/locations/europe-west4/publishers/google/models/gemini-2.5-pro:generateContent",
        "@ai-sdk/google-vertex",
      ],
      [
        "https://us-central1-aiplatform.googleapis.com/v1/projects/acme-prod/locations/us-central1/endpoints/openapi/chat/completions",
        "@ai-sdk/openai-compatible",
      ],
    ] as const) {
      expect(ZdrBody.accountRefusal(url, vertex, npm), url).toBeUndefined()
      expect(ZdrBody.accountRefusal(url, { ...vertex, project: "ACME-Prod" }, npm), url).toBeUndefined()
    }
    for (const url of [
      "https://acme.openai.azure.com/openai/v1/responses?api-version=v1",
      "https://acme.openai.azure.com/openai/deployments/gpt-5/chat/completions?api-version=2025-04-01-preview",
      "https://ACME.cognitiveservices.azure.com/openai/v1/chat/completions",
      "https://acme.services.ai.azure.com/models/chat/completions",
      "https://acme.eastus2.models.ai.azure.com/chat/completions",
      "https://acme.openai.azure.com./openai/v1/responses",
    ]) {
      expect(ZdrBody.accountRefusal(url, azure, "@ai-sdk/azure"), url).toBeUndefined()
      expect(ZdrBody.accountRefusal(url, { ...azure, id: "azure-cognitive-services", project: " ACME " }), url).toBe(
        undefined,
      )
    }
  })

  test("refuses another project, however the request names it", () => {
    for (const url of [
      CLAUDE.replace("acme-prod", "acme-dev"),
      CLAUDE.replace("acme-prod", "acme-prod-2"),
      // Express mode names no project.
      "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-pro:generateContent",
      // Two projects, the project last, or the segment in another case.
      `${VERTEX}/projects/acme-dev/publishers/google/models/x:generateContent`,
      "https://us-east5-aiplatform.googleapis.com/v1/locations/us-east5/projects/acme-prod",
      CLAUDE.replace("/projects/", "/PROJECTS/"),
    ])
      expect(ZdrBody.accountRefusal(url, vertex, "@ai-sdk/google-vertex"), url).toBe("account-mismatch")
    for (const url of [
      CLAUDE.replace("acme-prod", "acme-dev%2F..%2Fprojects%2Facme-prod"),
      CLAUDE.replace("acme-prod", "acme-dev/../projects/acme-prod"),
      CLAUDE.replace("/projects/acme-prod", "/projects/acme-dev/%2e%2e/acme-prod"),
      CLAUDE.replace("acme-prod", "%61cme-prod"),
      CLAUDE.replace("/projects/", "/projects//"),
      CLAUDE.replace("/projects/", "\\projects/"),
      CLAUDE.replace("https://", "https://acme-prod@"),
    ])
      expect(ZdrBody.accountRefusal(url, vertex, "@ai-sdk/google-vertex"), url).toBe("unchecked-request")
    for (const url of [
      "https://other.openai.azure.com/openai/v1/responses",
      "https://acme-dev.openai.azure.com/openai/v1/responses",
      "https://acme.example.com.other.openai.azure.com/openai/v1/responses",
      "https://acme.other.openai.azure.com/openai/v1/responses",
      "https://acme.openai.azure.com.gateway.example/openai/v1/responses",
      "https://acme.gateway.example/openai/v1/responses",
      "https://gateway.example/openai/v1/responses",
      "https://acme.management.azure.com/openai/v1/responses",
    ])
      expect(ZdrBody.accountRefusal(url, azure, "@ai-sdk/azure"), url).toBe("account-mismatch")
    // A URL that names a user hides where it goes.
    for (const url of [
      "https://acme@other.openai.azure.com/openai/v1",
      "https://acme:x@acme.openai.azure.com/openai/v1",
    ])
      expect(ZdrBody.accountRefusal(url, azure, "@ai-sdk/azure"), url).toBe("unchecked-request")
  })

  test("pins by the SDK, the agreement's provider or the host, and needs a project to pin to", () => {
    const other = CLAUDE.replace("acme-prod", "acme-dev")
    // Any one of the three is enough.
    expect(ZdrBody.accountRefusal(other, vertex)).toBe("account-mismatch")
    expect(ZdrBody.accountRefusal(other, { ...vertex, id: "my-gcp" }, "@ai-sdk/google-vertex/anthropic")).toBe(
      "account-mismatch",
    )
    expect(ZdrBody.accountRefusal(other, { ...vertex, id: "my-gcp" })).toBe("account-mismatch")
    expect(
      ZdrBody.accountRefusal("https://vertex-proxy.example/v1/projects/acme-dev/x", { ...vertex, id: "GOOGLE-VERTEX" }),
    ).toBe("account-mismatch")
    expect(ZdrBody.accountRefusal("https://other.example.azure.com/x", { ...azure, id: "my-azure" })).toBe(
      "account-mismatch",
    )
    // A text entry has no project, and neither has an agreement object without one.
    for (const [url, npm] of [
      [CLAUDE, "@ai-sdk/google-vertex/anthropic"],
      ["https://acme.openai.azure.com/openai/v1/responses", "@ai-sdk/azure"],
    ] as const) {
      expect(ZdrBody.accountRefusal(url, undefined, npm)).toBe("account-unpinned")
      expect(ZdrBody.accountRefusal(url, { id: "google-vertex" }, npm)).toBe("account-unpinned")
      expect(ZdrBody.accountRefusal(url, { id: "azure", project: "  " }, npm)).toBe("account-unpinned")
    }
    expect(ZdrBody.accountRefusal(CLAUDE, { id: "google-vertex" })).toBe("account-unpinned")
    // Nothing pins a request to another provider.
    for (const [url, npm] of [
      ["https://api.anthropic.com/v1/messages", "@ai-sdk/anthropic"],
      ["https://api.groq.com/openai/v1/chat/completions", "@ai-sdk/groq"],
      ["https://bedrock-runtime.us-east-1.amazonaws.com/model/x/converse", "@ai-sdk/amazon-bedrock"],
    ] as const) {
      expect(ZdrBody.accountRefusal(url, { id: "anthropic", project: "acme-prod" }, npm)).toBeUndefined()
      expect(ZdrBody.accountRefusal(url, undefined, npm)).toBeUndefined()
    }
    for (const url of [undefined, 3, new URL(CLAUDE)])
      expect(ZdrBody.accountRefusal(url, vertex, "@ai-sdk/google-vertex")).toBe("unreadable-body")
    expect(ZdrBody.accountRefusal("/v1/projects/acme-prod/locations/x", vertex, "@ai-sdk/google-vertex")).toBe(
      "unchecked-request",
    )
  })
})
