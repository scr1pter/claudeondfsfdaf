import { describe, expect, test } from "bun:test"
import { ZdrOrigins } from "@vectordevai/core/zdr/origins"

// Zero data retention's origin table: where each SDK sends requests on its own, and which providers an agreement can
// cover. A value that would move a host somewhere else is never filled in, and a hostile URL is never one of an SDK's.

describe("ZdrOrigins.sdkOrigins", () => {
  test("names the static origin of each direct SDK", () => {
    expect(
      [
        "@ai-sdk/openai",
        "@ai-sdk/anthropic",
        "@ai-sdk/google",
        "@ai-sdk/mistral",
        "@ai-sdk/groq",
        "@ai-sdk/xai",
        "@ai-sdk/cerebras",
        "@ai-sdk/togetherai",
        "@ai-sdk/deepinfra",
        "@ai-sdk/cohere",
      ].map((npm) => ZdrOrigins.sdkOrigins(npm)),
    ).toEqual([
      { origins: ["https://api.openai.com"] },
      { origins: ["https://api.anthropic.com"] },
      { origins: ["https://generativelanguage.googleapis.com"] },
      { origins: ["https://api.mistral.ai"] },
      { origins: ["https://api.groq.com"] },
      { origins: ["https://api.x.ai"] },
      { origins: ["https://api.cerebras.ai"] },
      { origins: ["https://api.together.xyz"] },
      { origins: ["https://api.deepinfra.com"] },
      { origins: ["https://api.cohere.com"] },
    ])
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/openai-compatible")).toBeUndefined()
    expect(ZdrOrigins.sdkOrigins("@openrouter/ai-sdk-provider")).toBeUndefined()
    expect(ZdrOrigins.sdkOrigins(undefined)).toBeUndefined()
  })

  test("builds Amazon Bedrock's runtime and Mantle hosts from the region", () => {
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock", { region: "us-east-1" })).toEqual({
      origins: ["https://bedrock-runtime.us-east-1.amazonaws.com", "https://bedrock-mantle.us-east-1.api.aws"],
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock/mantle", { region: "EU-West-1" })).toEqual({
      origins: ["https://bedrock-mantle.eu-west-1.api.aws", "https://bedrock-runtime.eu-west-1.amazonaws.com"],
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock/anthropic", { region: "ap-south-1" })).toEqual({
      origins: ["https://bedrock-runtime.ap-south-1.amazonaws.com", "https://bedrock-mantle.ap-south-1.api.aws"],
    })
  })

  test("builds Google Vertex's regional, global and multi-region hosts from the location", () => {
    const shared = [
      "https://aiplatform.googleapis.com",
      "https://aiplatform.eu.rep.googleapis.com",
      "https://aiplatform.us.rep.googleapis.com",
    ]
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex", { location: "us-central1" })).toEqual({
      origins: ["https://us-central1-aiplatform.googleapis.com", ...shared],
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex/anthropic", { location: "global" })).toEqual({
      origins: shared,
    })
    // Express mode (an API key) sends to the global host and needs no location.
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex", { express: true })).toEqual({ origins: shared })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex", { express: true, location: "europe-west4" })).toEqual({
      origins: [shared[0], "https://europe-west4-aiplatform.googleapis.com", ...shared.slice(1)],
    })
  })

  test("builds Azure's three resource hosts from the resource name", () => {
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/azure", { resourceName: "beta" })).toEqual({
      origins: [
        "https://beta.openai.azure.com",
        "https://beta.cognitiveservices.azure.com",
        "https://beta.services.ai.azure.com",
      ],
    })
  })

  test("with a provider ID, covers an Amazon Bedrock, Google Vertex or Azure provider at its family's hosts", () => {
    const azure = [
      "https://beta.openai.azure.com",
      "https://beta.cognitiveservices.azure.com",
      "https://beta.services.ai.azure.com",
    ]
    // Azure's Claude models are on Anthropic's SDK, at the resource's host: Anthropic's own is no host of Azure's.
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/anthropic", { resourceName: "beta" }, "azure")).toEqual({ origins: azure })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/anthropic", {}, "azure-cognitive-services")).toEqual({
      unresolved: "AZURE_RESOURCE_NAME isn't set",
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/openai-compatible", { location: "us-central1" }, "google-vertex")).toEqual({
      origins: [
        "https://us-central1-aiplatform.googleapis.com",
        "https://aiplatform.googleapis.com",
        "https://aiplatform.eu.rep.googleapis.com",
        "https://aiplatform.us.rep.googleapis.com",
      ],
    })
    expect(
      ZdrOrigins.sdkOrigins("@ai-sdk/openai-compatible", { location: "x.evil.invalid/" }, "google-vertex"),
    ).toEqual({
      unresolved: "GOOGLE_VERTEX_LOCATION isn't one name",
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/openai-compatible", { region: "eu-west-1" }, "amazon-bedrock")).toEqual({
      origins: ["https://bedrock-runtime.eu-west-1.amazonaws.com", "https://bedrock-mantle.eu-west-1.api.aws"],
    })
    // Without one, or for any other provider, the SDK's own.
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/anthropic", { resourceName: "beta" })).toEqual({
      origins: ["https://api.anthropic.com"],
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/anthropic", {}, "anthropic")).toEqual({
      origins: ["https://api.anthropic.com"],
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/azure", { resourceName: "beta" }, "my-azure")).toEqual({ origins: azure })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/openai-compatible", {}, "deepseek")).toBeUndefined()
  })

  test("leaves a missing or hostile value unresolved rather than filled in", () => {
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock")).toEqual({ unresolved: "AWS_REGION isn't set" })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock", { region: "  " })).toEqual({
      unresolved: "AWS_REGION isn't set",
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex", {})).toEqual({
      unresolved: "GOOGLE_VERTEX_LOCATION isn't set",
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/azure", { resourceName: 7 })).toEqual({
      unresolved: "AZURE_RESOURCE_NAME isn't set",
    })
    for (const region of [
      "us-east-1.amazonaws.com.evil.invalid#",
      "us-east-1.evil.invalid",
      "evil.invalid/",
      "us-east-1@evil.invalid",
      "-us-east-1",
      "us_east_1",
      "a".repeat(64),
    ])
      expect(ZdrOrigins.sdkOrigins("@ai-sdk/amazon-bedrock", { region })).toEqual({
        unresolved: "AWS_REGION isn't one name",
      })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/google-vertex", { location: "x.evil.invalid/" })).toEqual({
      unresolved: "GOOGLE_VERTEX_LOCATION isn't one name",
    })
    expect(ZdrOrigins.sdkOrigins("@ai-sdk/azure", { resourceName: "beta.evil.invalid" })).toEqual({
      unresolved: "AZURE_RESOURCE_NAME isn't one name",
    })
  })
})

describe("ZdrOrigins.strictOrigin and admits", () => {
  test("accept every host form of each SDK", () => {
    for (const [url, npm] of [
      ["https://bedrock-runtime.us-east-1.amazonaws.com/model/x/converse", "@ai-sdk/amazon-bedrock"],
      ["https://bedrock-mantle.eu-west-1.api.aws/v1", "@ai-sdk/amazon-bedrock/mantle"],
      ["https://us-central1-aiplatform.googleapis.com/v1beta1/projects/p/locations/l", "@ai-sdk/google-vertex"],
      ["https://aiplatform.googleapis.com/v1/publishers/google", "@ai-sdk/google-vertex"],
      ["https://aiplatform.eu.rep.googleapis.com/v1/projects/p", "@ai-sdk/google-vertex/anthropic"],
      ["https://aiplatform.us.rep.googleapis.com/v1/projects/p", "@ai-sdk/google-vertex"],
      ["https://beta.openai.azure.com/openai", "@ai-sdk/azure"],
      ["https://beta.cognitiveservices.azure.com/openai", "@ai-sdk/azure"],
      ["https://beta.services.ai.azure.com/models", "@ai-sdk/azure"],
      ["https://api.mistral.ai/v1", "@ai-sdk/mistral"],
      ["https://API.X.AI:443/v1", "@ai-sdk/xai"],
    ] as const)
      expect([url, ZdrOrigins.admits(url, npm)]).toEqual([url, true])
    // A provider's family admits its hosts whatever SDK a catalog model names.
    expect(ZdrOrigins.admits("https://beta.services.ai.azure.com/anthropic/v1", "@ai-sdk/anthropic", "azure")).toBe(
      true,
    )
    expect(
      ZdrOrigins.admits("https://us-east5-aiplatform.googleapis.com/v1", "@ai-sdk/openai-compatible", "google-vertex"),
    ).toBe(true)
  })

  test("refuse hostile hosts, http, user names and odd ports", () => {
    for (const [url, npm] of [
      ["https://bedrock-runtime.us-east-1.amazonaws.com.evil.invalid/model", "@ai-sdk/amazon-bedrock"],
      ["https://bedrock-runtime.us.east.1.amazonaws.com/model", "@ai-sdk/amazon-bedrock"],
      ["https://evil.invalid/bedrock-runtime.us-east-1.amazonaws.com", "@ai-sdk/amazon-bedrock"],
      ["https://aiplatform.googleapis.com@evil.invalid/v1", "@ai-sdk/google-vertex"],
      ["https://user:pass@aiplatform.googleapis.com/v1", "@ai-sdk/google-vertex"],
      ["https://aiplatform.googleapis.com.evil.invalid/v1", "@ai-sdk/google-vertex"],
      ["https://aiplatform.de.rep.googleapis.com/v1", "@ai-sdk/google-vertex"],
      ["http://aiplatform.googleapis.com/v1", "@ai-sdk/google-vertex"],
      ["https://aiplatform.googleapis.com:8443/v1", "@ai-sdk/google-vertex"],
      ["https://beta.gamma.openai.azure.com/openai", "@ai-sdk/azure"],
      ["https://beta.openai.azure.com.evil.invalid/openai", "@ai-sdk/azure"],
      ["https://beta.blob.core.windows.net/x", "@ai-sdk/azure"],
      ["http://api.mistral.ai/v1", "@ai-sdk/mistral"],
      ["https://api.mistral.ai:444/v1", "@ai-sdk/mistral"],
      ["https://api.mistral.ai.evil.invalid/v1", "@ai-sdk/mistral"],
      ["https://api.openai.com/v1", "@ai-sdk/mistral"],
      ["https://api.mistral.ai/v1", "@ai-sdk/openai-compatible"],
      ["https://api.mistral.ai/v1", undefined],
      ["not a url", "@ai-sdk/mistral"],
      [42, "@ai-sdk/mistral"],
    ] as const)
      expect([url, ZdrOrigins.admits(url, npm)]).toEqual([url, false])
    expect(ZdrOrigins.admits("https://evil.invalid/v1", "@ai-sdk/openai-compatible", "azure")).toBe(false)
  })

  test("strictOrigin allows plain http and any port only on this computer", () => {
    expect(ZdrOrigins.strictOrigin("https://API.mistral.ai:443/v1")).toBe("https://api.mistral.ai")
    expect(ZdrOrigins.strictOrigin("http://127.0.0.1:1234/v1")).toBe("http://127.0.0.1:1234")
    expect(ZdrOrigins.strictOrigin("http://localhost:8080/v1")).toBe("http://localhost:8080")
    expect(ZdrOrigins.strictOrigin("http://api.mistral.ai/v1")).toBeUndefined()
    expect(ZdrOrigins.strictOrigin("https://api.mistral.ai:8443/v1")).toBeUndefined()
    expect(ZdrOrigins.strictOrigin("https://a@api.mistral.ai/v1")).toBeUndefined()
    expect(ZdrOrigins.strictOrigin("ftp://api.mistral.ai/v1")).toBeUndefined()
    expect(ZdrOrigins.strictOrigin(undefined)).toBeUndefined()
  })
})

describe("ZdrOrigins.classify", () => {
  test("lets an SDK that is not direct decide", () => {
    expect(ZdrOrigins.classify("@ai-sdk/gateway", "openai")).toBe("gateway")
    expect(ZdrOrigins.classify("ai-gateway-provider", "mine")).toBe("gateway")
    expect(ZdrOrigins.classify("merge-gateway-ai-sdk-provider", "mine")).toBe("gateway")
    expect(ZdrOrigins.classify("@aihubmix/ai-sdk-provider", "mine")).toBe("gateway")
    expect(ZdrOrigins.classify("@ai-sdk/github-copilot", "mine")).toBe("subscription-sign-in")
    expect(ZdrOrigins.classify("gitlab-ai-provider", "mine")).toBe("subscription-sign-in")
    expect(ZdrOrigins.classify("@ai-sdk/perplexity", "mine")).toBe("plugins")
    for (const npm of [
      "venice-ai-sdk-provider",
      "@ai-sdk/vercel",
      "@ai-sdk/alibaba",
      "@jerome-benoit/sap-ai-provider",
      "watsonx-ai-provider",
      "@qvac/ai-sdk-provider",
      "some-unbundled-sdk",
    ])
      expect([npm, ZdrOrigins.classify(npm, "mine")]).toEqual([npm, "unchecked"])
    expect(ZdrOrigins.classify(undefined, "mine")).toBe("unchecked")
  })

  test("reads a catalog provider from the reviewed table, and one missing from it as unchecked", () => {
    for (const id of ["amazon-bedrock", "google-vertex", "azure", "mistral", "groq", "xai", "deepseek", "fireworks-ai"])
      expect([id, ZdrOrigins.classify("@ai-sdk/openai-compatible", id, true)]).toEqual([id, "direct"])
    expect(ZdrOrigins.classify("@ai-sdk/openai-compatible", "zenmux", true)).toBe("gateway")
    expect(ZdrOrigins.classify("@ai-sdk/openai-compatible", "github-copilot", true)).toBe("subscription-sign-in")
    expect(ZdrOrigins.classify("@ai-sdk/openai", "perplexity-agent", true)).toBe("plugins")
    expect(ZdrOrigins.classify("@ai-sdk/openai-compatible", "nebius", true)).toBe("unchecked")
    expect(ZdrOrigins.classify("@openrouter/ai-sdk-provider", "standardcompute", true)).toBe("unchecked")
    // Added to the catalog after this release: not reviewed, so unchecked.
    expect(ZdrOrigins.classify("@ai-sdk/openai-compatible", "brand-new-cloud", true)).toBe("unchecked")
    // Defined only in configuration or by a plugin: its SDK decides, and where it sends decides the rest.
    expect(ZdrOrigins.classify("@ai-sdk/openai-compatible", "gpu-box", false)).toBe("direct")
    expect(ZdrOrigins.classify("@ai-sdk/amazon-bedrock", "bedrock", false)).toBe("direct")
  })

  test("refusalOf names the refusal of each kind but direct", () => {
    expect(ZdrOrigins.refusalOf("direct")).toBeUndefined()
    expect(ZdrOrigins.refusalOf("gateway")).toBe("gateway")
    expect(ZdrOrigins.refusalOf("subscription-sign-in")).toBe("subscription-sign-in")
    expect(ZdrOrigins.refusalOf("plugins")).toBe("plugins")
    expect(ZdrOrigins.refusalOf("unchecked")).toBe("unchecked-request")
  })
})

describe("ZdrOrigins.authOnly", () => {
  test("brands only the fetch it was given", () => {
    const branded = ZdrOrigins.authOnly(async (input: RequestInfo | URL) => fetch(input))
    expect(ZdrOrigins.isAuthOnly(branded)).toBe(true)
    expect(ZdrOrigins.isAuthOnly(async (input: RequestInfo | URL) => fetch(input))).toBe(false)
    expect(ZdrOrigins.isAuthOnly({ ...{ fetch: branded } }.fetch)).toBe(true)
    expect(ZdrOrigins.isAuthOnly(branded.bind(undefined))).toBe(false)
    expect(ZdrOrigins.isAuthOnly(undefined)).toBe(false)
    expect(ZdrOrigins.isAuthOnly("fetch")).toBe(false)
  })

  test("a held call takes the fetch named for a provider's own, and any other fetch is its own", () => {
    const plain = ZdrOrigins.authOnly(async (input: RequestInfo | URL) => fetch(input))
    const socket = ZdrOrigins.withHeld(async (input: RequestInfo | URL) => fetch(input), plain)
    expect(ZdrOrigins.heldFetch(socket)).toBe(plain)
    // The transport itself is not branded by it.
    expect(ZdrOrigins.isAuthOnly(socket)).toBe(false)
    expect(ZdrOrigins.heldFetch(plain)).toBe(plain)
    const other = async (input: RequestInfo | URL) => fetch(input)
    expect(ZdrOrigins.heldFetch(other)).toBe(other)
    expect(ZdrOrigins.heldFetch(undefined)).toBeUndefined()
  })
})
