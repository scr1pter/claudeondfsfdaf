import { describe, expect, test } from "bun:test"
import { OpenApi } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../../src/server/routes/instance/httpapi/api"
import { PublicApi } from "../../src/server/routes/instance/httpapi/public"

type Method = "get" | "post" | "put" | "delete" | "patch"
type OpenApiSchema = {
  readonly $ref?: string
  readonly anyOf?: ReadonlyArray<OpenApiSchema>
  readonly type?: string
  readonly enum?: readonly unknown[]
  readonly properties?: Record<string, OpenApiSchema>
  readonly required?: readonly string[]
  readonly contentSchema?: OpenApiSchema
  readonly contentMediaType?: string
}
type OpenApiResponse = {
  readonly description?: string
  readonly content?: Record<string, { readonly schema?: OpenApiSchema }>
}
type OpenApiOperation = {
  readonly parameters?: ReadonlyArray<{
    readonly name: string
    readonly in: string
    readonly required?: boolean
    readonly schema?: { readonly type?: string }
  }>
  readonly responses?: Record<string, OpenApiResponse>
  readonly requestBody?: {
    readonly required?: boolean
    readonly content?: Record<string, { readonly schema?: OpenApiSchema }>
  }
  readonly security?: unknown
  readonly description?: string
  readonly deprecated?: boolean
}
type OpenApiPathItem = Partial<Record<Method, OpenApiOperation>>
type OpenApiSpec = {
  readonly paths: Record<string, OpenApiPathItem>
  readonly components: { readonly schemas: Record<string, OpenApiSchema> }
}

const methods = ["get", "post", "put", "delete", "patch"] as const

const allowedV2BuiltInEndpointErrors: string[] = []

function v2Operations(spec: OpenApiSpec) {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    path.startsWith("/api/")
      ? methods.flatMap((method) => {
          const operation = item[method]
          return operation ? [{ method, path, operation }] : []
        })
      : [],
  )
}

function responseRef(response: OpenApiResponse | undefined) {
  return response?.content?.["application/json"]?.schema?.$ref
}

function componentName(ref: string) {
  return ref.replace("#/components/schemas/", "")
}

function componentNames(response: OpenApiResponse | undefined) {
  const schema = response?.content?.["application/json"]?.schema
  if (!schema) return []
  return [
    ...new Set([schema, ...(schema.anyOf ?? [])].flatMap((item) => (item.$ref ? [componentName(item.$ref)] : []))),
  ]
}

function isBuiltInEndpointError(name: string) {
  return name.startsWith("EffectHttpApiError") || name.startsWith("effect_HttpApiError_")
}

describe("PublicApi OpenAPI v2 errors", () => {
  test("registers owner review-memory controls and the separate review-memory use capability", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const instance = OpenApi.fromApi(InstanceHttpApi) as OpenApiSpec
    const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
      path === "/experimental/review-memory" || path.startsWith("/experimental/review-memory/")
        ? methods.flatMap((method) => (item[method] ? [`${method} ${path}`] : []))
        : [],
    )
    expect(operations.sort()).toEqual([
      "delete /experimental/review-memory/previews/{previewId}",
      "get /experimental/review-memory",
      "post /experimental/review-memory/confirm",
      "post /experimental/review-memory/prepare",
    ])
    for (const [method, path] of [
      ["get", "/experimental/review-memory"],
      ["post", "/experimental/review-memory/prepare"],
      ["post", "/experimental/review-memory/confirm"],
      ["delete", "/experimental/review-memory/previews/{previewId}"],
    ] as const) {
      expect(instance.paths[path]?.[method]?.responses?.["401"]).toBeDefined()
      expect(instance.paths[path]?.[method]?.responses?.["403"]).toBeDefined()
      // The legacy public SDK transform intentionally omits non-/api 401 unions, not runtime authentication.
      expect(spec.paths[path]?.[method]?.responses?.["401"]).toBeUndefined()
      expect(spec.paths[path]?.[method]?.responses?.["403"]).toBeDefined()
    }
    const capability = spec.components.schemas.ExperimentalCapabilities
    expect(capability?.properties?.vectorscopeReviewMemoryControls).toEqual({ type: "boolean" })
    expect(capability?.required).not.toContain("vectorscopeReviewMemoryControls")
    expect(capability?.properties?.vectorscopeReviewMemoryContext).toEqual({ type: "boolean" })
    expect(capability?.required).not.toContain("vectorscopeReviewMemoryContext")
  })

  test("registers the owner local fix routes with owner refusals, and their optional capability", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const instance = OpenApi.fromApi(InstanceHttpApi) as OpenApiSpec
    const fix = "/experimental/session/{sessionID}/review/fix"
    const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
      path === fix || path.startsWith(`${fix}/`)
        ? methods.flatMap((method) => (item[method] ? [[method, path] as const] : []))
        : [],
    )
    expect(operations.map((operation) => operation.join(" ")).sort()).toEqual([
      `get ${fix}`,
      `post ${fix}`,
      `post ${fix}/{fixID}/cancel`,
      `post ${fix}/{fixID}/execute`,
      `post ${fix}/{fixID}/preview`,
    ])
    for (const [method, path] of operations) {
      expect(instance.paths[path]?.[method]?.responses?.["401"]).toBeDefined()
      expect(instance.paths[path]?.[method]?.responses?.["403"]).toBeDefined()
      expect(spec.paths[path]?.[method]?.responses?.["403"]).toBeDefined()
    }
    const capability = spec.components.schemas.ExperimentalCapabilities
    expect(capability?.properties?.vectorscopeLocalFixes).toEqual({ type: "boolean" })
    expect(capability?.required).not.toContain("vectorscopeLocalFixes")
  })

  test("Teams Personal selection is nullable and its typed recovery error is documented", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const operation = spec.paths["/experimental/console/switch"].post!
    expect(operation.requestBody?.content?.["application/json"]?.schema?.properties?.orgID?.anyOf).toContainEqual({
      type: "null",
    })
    expect(componentNames(operation.responses?.["400"])).toContain("TeamsError")
  })
  test("includes plugin-facing core schemas", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    expect(Object.keys(spec.components.schemas)).toEqual(
      expect.arrayContaining([
        "CredentialValue",
        "IntegrationInputs",
        "IntegrationMethod",
        "IntegrationRef",
        "SkillV2Source",
      ]),
    )
  })

  test("documents nested legacy global sync events", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const schema = spec.components.schemas.SyncEventSessionCreated

    expect(schema?.required).toEqual(["type", "id", "syncEvent"])
    expect(schema?.properties?.type?.enum).toEqual(["sync"])
    expect(schema?.properties?.syncEvent).toMatchObject({
      required: ["type", "id", "seq", "aggregateID", "data"],
      properties: {
        type: { enum: ["session.created.1"] },
        id: { type: "string" },
        seq: { type: "number" },
        aggregateID: { type: "string" },
      },
    })
  })

  test("names the v2 event union without the SSE string wrapper collision", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    expect(spec.components.schemas.V2Event1).toBeUndefined()
    expect(spec.components.schemas.V2Event?.anyOf?.length).toBeGreaterThan(0)
    expect(spec.components.schemas.V2EventStream).toMatchObject({
      type: "string",
      contentMediaType: "application/json",
      contentSchema: { $ref: "#/components/schemas/V2Event" },
    })
    expect(spec.paths["/api/event"]?.get?.responses?.["200"]?.content?.["text/event-stream"]?.schema).toEqual({
      $ref: "#/components/schemas/V2Event",
    })
  })

  test("preserves /api auth responses", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of v2Operations(spec)) {
      expect(route.operation.responses?.["401"], `${route.method.toUpperCase()} ${route.path}`).toBeDefined()
      expect(route.operation.security, `${route.method.toUpperCase()} ${route.path}`).toEqual([])
    }
  })

  test("documents references separately from filesystem routes", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const path of ["/api/fs/read/*", "/api/fs/list"]) {
      expect(spec.paths[path]?.get?.parameters, path).not.toContainEqual(expect.objectContaining({ name: "reference" }))
    }
    expect(spec.paths["/api/reference"]?.get).toBeDefined()
  })

  test("preserves required request bodies for v2 mutations", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const path of [
      "/api/session/{sessionID}/prompt",
      "/api/session/{sessionID}/permission/{requestID}/reply",
      "/api/session/{sessionID}/question/{requestID}/reply",
    ]) {
      expect(spec.paths[path]?.post?.requestBody?.required, path).toBe(true)
    }
  })

  test("documents integration discovery and connection routes", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const [method, path] of [
      ["get", "/api/integration"],
      ["get", "/api/integration/{integrationID}"],
      ["post", "/api/integration/{integrationID}/connect/key"],
      ["post", "/api/integration/{integrationID}/connect/oauth"],
      ["get", "/api/integration/attempt/{attemptID}"],
      ["post", "/api/integration/attempt/{attemptID}/complete"],
      ["delete", "/api/integration/attempt/{attemptID}"],
      ["delete", "/api/credential/{credentialID}"],
      ["patch", "/api/credential/{credentialID}"],
    ] as const) {
      expect(spec.paths[path]?.[method], `${method.toUpperCase()} ${path}`).toBeDefined()
    }

    for (const path of [
      "/api/integration/{integrationID}/connect/key",
      "/api/integration/{integrationID}/connect/oauth",
      "/api/integration/attempt/{attemptID}/complete",
    ]) {
      expect(spec.paths[path]?.post?.requestBody?.required, path).toBe(true)
    }
  })

  test("does not rewrite /api endpoint errors to legacy error components", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const refs = v2Operations(spec)
      .flatMap((route) =>
        Object.entries(route.operation.responses ?? {}).flatMap(([status, response]) => {
          const ref = responseRef(response)
          return ref ? [`${route.method.toUpperCase()} ${route.path} ${status} ${componentName(ref)}`] : []
        }),
      )
      .filter((entry) => entry.endsWith(" BadRequestError") || entry.endsWith(" NotFoundError"))

    expect(refs).toEqual([])
  })

  test("new /api endpoint errors cannot use built-in components without an explicit allowlist", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec
    const builtInEndpointErrors = v2Operations(spec)
      .flatMap((route) =>
        Object.entries(route.operation.responses ?? {}).flatMap(([status, response]) => {
          if (status === "401") return []
          const ref = responseRef(response)
          if (!ref) return []
          const name = componentName(ref)
          return isBuiltInEndpointError(name) ? [`${route.method.toUpperCase()} ${route.path} ${status} ${name}`] : []
        }),
      )
      .sort()

    expect(builtInEndpointErrors).toEqual(allowedV2BuiltInEndpointErrors)
  })

  test("documents v2 provider and model catalog errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    expect(componentName(responseRef(spec.paths["/api/provider"]?.get?.responses?.["503"]) ?? "")).toBe(
      "ServiceUnavailableError",
    )
    expect(componentName(responseRef(spec.paths["/api/model"]?.get?.responses?.["503"]) ?? "")).toBe(
      "ServiceUnavailableError",
    )
    expect(componentName(responseRef(spec.paths["/api/provider/{providerID}"]?.get?.responses?.["404"]) ?? "")).toBe(
      "ProviderNotFoundError",
    )
    expect(componentName(responseRef(spec.paths["/api/provider/{providerID}"]?.get?.responses?.["503"]) ?? "")).toBe(
      "ServiceUnavailableError",
    )
  })

  test("documents v2 session not-found errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of [
      ["post", "/api/session/{sessionID}/prompt"],
      ["post", "/api/session/{sessionID}/compact"],
      ["post", "/api/session/{sessionID}/wait"],
      ["get", "/api/session/{sessionID}/context"],
      ["get", "/api/session/{sessionID}/message"],
    ] as const) {
      expect(componentNames(spec.paths[route[1]]?.[route[0]]?.responses?.["404"])).toContain("SessionNotFoundError")
    }
  })

  test("documents v2 unfinished session mutation errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of [
      ["post", "/api/session/{sessionID}/compact"],
      ["post", "/api/session/{sessionID}/wait"],
    ] as const) {
      expect(componentName(responseRef(spec.paths[route[1]]?.[route[0]]?.responses?.["503"]) ?? "")).toBe(
        "ServiceUnavailableError",
      )
    }
  })

  test("documents v2 session read data errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of [
      ["get", "/api/session/{sessionID}/context"],
      ["get", "/api/session/{sessionID}/message"],
    ] as const) {
      expect(componentName(responseRef(spec.paths[route[1]]?.[route[0]]?.responses?.["500"]) ?? "")).toMatch(
        /^UnknownError\d*$/,
      )
    }
  })

  test("documents session busy errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    // Revert and unrevert gained a second 409 alternative when restore got a
    // real error channel, so their conflict response is a union. Asserting the
    // whole set keeps both alternatives pinned rather than just checking that
    // SessionBusyError appears somewhere.
    for (const [method, path, expected] of [
      ["post", "/session/{sessionID}/shell", ["SessionBusyError"]],
      ["post", "/session/{sessionID}/revert", ["SessionBusyError", "ConflictError"]],
      ["post", "/session/{sessionID}/unrevert", ["SessionBusyError", "ConflictError"]],
      ["get", "/session/{sessionID}/revert/changed", ["SessionBusyError", "ConflictError"]],
      ["delete", "/session/{sessionID}/message/{messageID}", ["SessionBusyError"]],
      ["delete", "/session/{sessionID}/message/{messageID}/part/{partID}", ["SessionBusyError"]],
    ] as const) {
      expect(componentNames(spec.paths[path]?.[method]?.responses?.["409"]).sort()).toEqual([...expected].sort())
    }
  })

  test("documents permission and question not-found errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    expect(
      componentName(responseRef(spec.paths["/permission/{requestID}/reply"]?.post?.responses?.["404"]) ?? ""),
    ).toBe("PermissionNotFoundError")
    for (const route of [
      ["post", "/question/{requestID}/reply"],
      ["post", "/question/{requestID}/reject"],
    ] as const) {
      expect(componentName(responseRef(spec.paths[route[1]]?.[route[0]]?.responses?.["404"]) ?? "")).toBe(
        "QuestionNotFoundError",
      )
    }
    for (const route of [
      ["post", "/api/session/{sessionID}/question/{requestID}/reply"],
      ["post", "/api/session/{sessionID}/question/{requestID}/reject"],
    ] as const) {
      expect(componentNames(spec.paths[route[1]]?.[route[0]]?.responses?.["404"])).toEqual([
        "QuestionNotFoundError",
        "SessionNotFoundError",
      ])
    }
  })

  test("documents MCP server not-found errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of [
      ["post", "/mcp/{name}/auth"],
      ["post", "/mcp/{name}/auth/authenticate"],
      ["post", "/mcp/{name}/auth/callback"],
      ["delete", "/mcp/{name}/auth"],
      ["post", "/mcp/{name}/connect"],
      ["post", "/mcp/{name}/disconnect"],
    ] as const) {
      expect(componentName(responseRef(spec.paths[route[1]]?.[route[0]]?.responses?.["404"]) ?? "")).toBe(
        "McpServerNotFoundError",
      )
    }
  })

  test("documents PTY resource and ticket errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const route of [
      ["get", "/pty/{ptyID}"],
      ["put", "/pty/{ptyID}"],
      ["delete", "/pty/{ptyID}"],
      ["get", "/pty/{ptyID}/failure"],
      ["post", "/pty/{ptyID}/connect-token"],
    ] as const) {
      expect(componentName(responseRef(spec.paths[route[1]]?.[route[0]]?.responses?.["404"]) ?? "")).toBe(
        "PtyNotFoundError",
      )
    }
    expect(componentNames(spec.paths["/pty/{ptyID}/connect-token"]?.post?.responses?.["403"]).sort()).toEqual([
      "ForbiddenError",
      "PtyForbiddenError",
    ])
    expect(
      spec.paths["/pty/{ptyID}/connect"]?.get?.parameters
        ?.filter((parameter) => parameter.in === "query")
        .map((parameter) => parameter.name),
    ).toEqual(["directory", "workspace", "cursor", "ticket"])
  })

  test("documents project not-found errors", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    expect(componentName(responseRef(spec.paths["/project/{projectID}"]?.patch?.responses?.["404"]) ?? "")).toBe(
      "ProjectNotFoundError",
    )
  })
  // Nothing sends TUI control requests or reads their responses. The routes stay for SDK compatibility, marked unused.
  test("marks the TUI control channel deprecated and reserved", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    for (const operation of [spec.paths["/tui/control/next"]?.get, spec.paths["/tui/control/response"]?.post]) {
      expect(operation?.deprecated).toBe(true)
      expect(operation?.description).toStartWith("Deprecated and reserved.")
    }
  })
  test("documents null as the way to unarchive a session", () => {
    const spec = OpenApi.fromApi(PublicApi) as OpenApiSpec

    const body = spec.paths["/session/{sessionID}"]?.patch?.requestBody?.content?.["application/json"]?.schema
    expect(body?.properties?.time?.properties?.archived).toEqual({ anyOf: [{ type: "number" }, { type: "null" }] })
  })
})
