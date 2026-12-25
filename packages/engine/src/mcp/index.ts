import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { Stream as NodeStream } from "node:stream"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { untrustedChildEnvironment } from "@vectordevai/core/child-environment"
import { type Tool } from "ai"
import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { serviceUse } from "@vectordevai/core/effect/service-use"
import type { Client } from "@modelcontextprotocol/sdk/client/index.js"
import type { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { Egress } from "@vectordevai/core/local-mode/egress"
import type { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js"
import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import type { LoggingMessageNotification, Tool as MCPToolDef } from "@modelcontextprotocol/sdk/types.js"
import { Config } from "@/config/config"
import { Global } from "@vectordevai/core/global"
import { ConfigMCPV1 } from "@vectordevai/core/v1/config/mcp"
import { McpCloud } from "./cloud"
import { NamedError } from "@vectordevai/core/util/error"
import { withTimeout } from "@/util/timeout"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Redaction } from "@vectordevai/core/redaction"
import { isRecord } from "@/util/record"
import { isDeepEqual, mergeDeep, omit } from "remeda"
import { McpOAuthPendingProvider, McpOAuthProvider, OAUTH_CALLBACK_PATH } from "./oauth-provider"
import { McpOAuthCallback } from "./oauth-callback"
import { McpAuth } from "./auth"
import { EventV2Bridge } from "@/event-v2-bridge"
import { TuiEvent } from "@/server/tui-event"
import open from "open"
import { Cause, Effect, Exit, Layer, Context, Option, Schema, ScopedCache, Stream } from "effect"
import { EffectBridge } from "@/effect/bridge"
import { InstanceState } from "@/effect/instance-state"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { McpCatalog } from "./catalog"
import type { ReviewMcpSnapshot } from "@/review/mcp-snapshot"
import { ReviewMcp } from "@/review/mcp"
import { McpComputerPolicy } from "./computer-policy"
import { Sandbox } from "@/tool/shell/sandbox"
import { McpEvent } from "@vectordevai/schema/mcp-event"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { TaskPlace } from "@/task/place"
import { localTransport } from "./stdio"
import { ZdrLog } from "@/zdr/log"
import { ZdrState } from "@/zdr/state"

const DEFAULT_TIMEOUT = 30_000
// Longest single stderr chunk that is written to the log.
const STDERR_CHUNK_LIMIT = 2_048
// Total stderr logged per server process; anything beyond is drained silently.
const STDERR_TOTAL_LIMIT = 64 * 1024
// Consecutive request timeouts before a live-but-unresponsive server is dropped.
const TIMEOUT_STRIKES = 2

/**
 * Keep a local server's stderr flowing. The SDK pipes the child's stderr into a
 * PassThrough that nobody reads; once it fills the OS pipe backs up and the
 * server blocks on write(2). It then never answers another request, every call
 * times out, and because the process is still alive onclose never fires. The
 * drain is what matters; logging is bounded so a chatty server cannot flood
 * the log.
 */
export function drainStderr(stream: NodeStream | null | undefined, log: (text: string) => void) {
  if (!stream) return
  let logged = 0
  stream.on("error", () => {})
  stream.on("data", (chunk: Buffer | string) => {
    if (logged > STDERR_TOTAL_LIMIT) return
    const text = (typeof chunk === "string" ? chunk : chunk.toString("utf8")).trim()
    if (!text) return
    logged += text.length
    if (logged > STDERR_TOTAL_LIMIT) {
      log(`stderr output exceeded ${STDERR_TOTAL_LIMIT} bytes; further output is discarded`)
      return
    }
    log(
      text.length > STDERR_CHUNK_LIMIT
        ? `${text.slice(0, STDERR_CHUNK_LIMIT)}… (${text.length - STDERR_CHUNK_LIMIT} more bytes)`
        : text,
    )
  })
}

// The SDK loads with the first connection rather than with the engine; see ./sdk.
const loadSdk = Effect.promise(() => import("./sdk"))

export const Resource = Schema.Struct({
  name: Schema.String,
  uri: Schema.String,
  description: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  client: Schema.String,
}).annotate({ identifier: "McpResource" })
export type Resource = Schema.Schema.Type<typeof Resource>

export const ToolsChanged = McpEvent.ToolsChanged

export const BrowserOpenFailed = McpEvent.BrowserOpenFailed

export const Failed = NamedError.create("MCPFailed", {
  name: Schema.String,
})

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("MCP.NotFoundError", {
  name: Schema.String,
}) {}

type MCPClient = Client

const StatusConnected = Schema.Struct({ status: Schema.Literal("connected") }).annotate({
  identifier: "MCPStatusConnected",
})
const StatusDisabled = Schema.Struct({ status: Schema.Literal("disabled") }).annotate({
  identifier: "MCPStatusDisabled",
})
const StatusFailed = Schema.Struct({ status: Schema.Literal("failed"), error: Schema.String }).annotate({
  identifier: "MCPStatusFailed",
})
const StatusNeedsAuth = Schema.Struct({ status: Schema.Literal("needs_auth") }).annotate({
  identifier: "MCPStatusNeedsAuth",
})
const StatusNeedsClientRegistration = Schema.Struct({
  status: Schema.Literal("needs_client_registration"),
  error: Schema.String,
}).annotate({ identifier: "MCPStatusNeedsClientRegistration" })

export const Status = Schema.Union([
  StatusConnected,
  StatusDisabled,
  StatusFailed,
  StatusNeedsAuth,
  StatusNeedsClientRegistration,
]).annotate({ identifier: "MCPStatus", discriminator: "status" })
export type Status = Schema.Schema.Type<typeof Status>

/** Inventory can describe configuration without opening a connection or reading credentials. */
export type SnapshotStatus = Status | { readonly status: "uninitialized" }

// Store transports for OAuth servers to allow finishing auth
type TransportWithAuth = StreamableHTTPClientTransport | SSEClientTransport
const pendingOAuthTransports = new Map<string, { transport: TransportWithAuth; provider?: McpOAuthPendingProvider }>()

// Prompt cache types
type PromptInfo = Awaited<ReturnType<MCPClient["listPrompts"]>>["prompts"][number]
type ResourceInfo = Awaited<ReturnType<MCPClient["listResources"]>>["resources"][number]
type ResourceTemplateInfo = Awaited<ReturnType<MCPClient["listResourceTemplates"]>>["resourceTemplates"][number]
type McpEntry = NonNullable<ConfigV1.Info["mcp"]>[string]

function isMcpConfigured(entry: McpEntry): entry is ConfigMCPV1.Info {
  return typeof entry === "object" && entry !== null && "type" in entry
}

function validMcpName(name: string) {
  return name.trim() === name && name.length > 0 && name.length <= 256 && !Object.hasOwn(Object.prototype, name)
}

const credentialReference = String.raw`\{(?:env|vault):[A-Za-z_][A-Za-z0-9_]*\}`

function unsafeCredentialHeader(headers?: Record<string, string>) {
  if (!headers) return
  return Object.entries(headers).find(
    ([name, value]) =>
      (/^(authorization|cookie|proxy-authorization)$/i.test(name) ||
        /(?:^|[-_])(?:api[-_]?key|token|secret|password)(?:$|[-_])/i.test(name)) &&
      !new RegExp(`^\\s*(?:(?:Bearer|Basic|Token)\\s+)?${credentialReference}\\s*$`, "i").test(value),
  )?.[0]
}

export function resolveMcpValue(
  value: string,
  label: string,
  environment: Record<string, string | undefined> = process.env,
  secrets: Record<string, string> = {},
) {
  return value
    .replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, variable: string) => {
      const resolved = environment[variable]
      if (resolved === undefined) throw new Error(`${label} requires environment variable ${variable}.`)
      return resolved
    })
    .replace(/\{vault:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => {
      const resolved = secrets[key]
      if (resolved === undefined) throw new Error(`${label} requires a credential named ${key}.`)
      return resolved
    })
}

export function resolveMcpHeaders(
  headers: Record<string, string> | undefined,
  environment: Record<string, string | undefined> = process.env,
  secrets: Record<string, string> = {},
) {
  if (!headers) return
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      resolveMcpValue(value, `MCP header "${name}"`, environment, secrets),
    ]),
  )
}

// A trusted project's local server runs the command its trust approval bound: an absolute
// executable or a copy in the approved snapshot. A client that sends that command back
// unchanged keeps the command and cwd its config file declares, instead of writing the
// bound paths into the file.
function declaredMcp(mcp: ConfigMCPV1.Info, configured: unknown, onDisk: Record<string, unknown>): ConfigMCPV1.Info {
  if (mcp.type !== "local" || !isRecord(configured) || !Array.isArray(onDisk.command)) return mcp
  if (!isDeepEqual(mcp.command, configured.command) || mcp.cwd !== configured.cwd) return mcp
  if (!onDisk.command.every((item): item is string => typeof item === "string")) return mcp
  return { ...mcp, command: onDisk.command, cwd: typeof onDisk.cwd === "string" ? onDisk.cwd : undefined }
}

// A remote MCP server's requests, labelled so Vector Local decides and logs each one (mcp-remote), and zero data
// retention lists it. With Vector Local off they go out as they are. While zero data retention is on with the web off,
// none goes out: each is checked here too, for a server connected before that changed.
function remoteFetch(name: string) {
  return (input: string | URL, init?: RequestInit) => {
    if (ZdrState.webOff()) {
      ZdrLog.refusedMcp(input)
      return Promise.reject(new Error(ZdrCopy.remoteMcp(name)))
    }
    return Egress.fetch("mcp-remote", input, init)
  }
}

function remoteURL(value: string) {
  if (!WorkspaceTrust.userRemoteUrlAllowed(value)) return
  const url = new URL(value)
  return url
}

interface CreateResult {
  mcpClient?: MCPClient
  status: Status
  defs?: MCPToolDef[]
  instructions?: string
}

interface AuthResult {
  authorizationUrl: string
  oauthState: string
  redirectUri?: string
  client?: MCPClient
}

// --- Effect Service ---

interface Servers {
  config: Record<string, ConfigMCPV1.Info>
  status: Record<string, Status>
  clients: Record<string, MCPClient>
  defs: Record<string, MCPToolDef[]>
  instructions: Record<string, string>
  // Consecutive request timeouts per server; reset by any answered request.
  timeouts: Record<string, number>
}

/** The servers one session was given. Nothing here is saved: their configs and credentials stay in memory alone. */
interface SessionServers extends Servers {
  secrets: Record<string, Record<string, string>>
}

/** The project's servers, and by session ID the ones given to a session alone. */
interface State extends Servers {
  removed: Set<string>
  // The servers of the user's own settings, as they wrote them there or added them in the app.
  mine: Set<string>
  sessions: Map<string, SessionServers>
}

const noServers = (): Servers => ({
  config: {},
  status: {},
  clients: {},
  defs: {},
  instructions: {},
  timeouts: {},
})

/**
 * The root session the running work belongs to. Its own servers (`add` with a session) are reachable to that work and
 * its subagents' alone, next to the project's; one takes the place of a project's server of the same name.
 */
export const ForSession = Context.Reference<string | undefined>("@vector/MCPForSession", {
  defaultValue: () => undefined,
})

/**
 * The session the running work belongs to itself, the root or one of its subagents. While zero data retention keeps the
 * web from it (ZdrState.webOff), the remote servers it would otherwise reach are not there for it.
 */
export const Running = Context.Reference<string | undefined>("@vector/MCPRunning", {
  defaultValue: () => undefined,
})

export interface ServerInstructions {
  name: string
  instructions: string
  tools: string[]
}

export interface Interface {
  readonly status: () => Effect.Effect<Record<string, Status>>
  /** Optional nonstarting inventory capability; legacy services may expose only the active status operation. */
  readonly snapshot?: () => Effect.Effect<Record<string, SnapshotStatus>>
  /** Nonstarting generation check for a fixed, already authorized resource snapshot. Carries no client or credentials. */
  readonly reviewSnapshotGeneration?: (server: string) => Effect.Effect<ReviewMcpSnapshot.Generation | undefined>
  readonly clients: () => Effect.Effect<Record<string, MCPClient>>
  readonly instructions: () => Effect.Effect<ServerInstructions[]>
  readonly tools: () => Effect.Effect<Record<string, Tool>>
  /** Tools of Vercel's and Supabase's own MCP servers that ask under a vector_cloud_* permission, by tool key. */
  readonly cloudTools: () => Effect.Effect<Record<string, McpCloud.Request>>
  /**
   * The keys of the tools that say they only read (MCP's readOnlyHint), from servers in the user's own settings or added
   * in the app: a server a repository or an editor brings could say so of any tool. Absent, no tool counts as one.
   */
  readonly readers?: () => Effect.Effect<ReadonlySet<string>>
  readonly prompts: () => Effect.Effect<Record<string, PromptInfo & { client: string }>>
  readonly resources: (clientName?: string) => Effect.Effect<Record<string, ResourceInfo & { client: string }>>
  readonly resourceTemplates: (
    clientName?: string,
  ) => Effect.Effect<Record<string, ResourceTemplateInfo & { client: string }>>
  /**
   * Adds a server to the project and saves it there. With a root session's ID it is that session's alone: checked the
   * same way, but never saved or listed, and gone once it is removed for the session or the engine stops.
   */
  readonly add: (
    name: string,
    mcp: ConfigMCPV1.Info,
    secrets?: Record<string, string>,
    session?: string,
  ) => Effect.Effect<{ status: Record<string, Status> | Status }>
  readonly remove: (name: string, session?: string) => Effect.Effect<void, NotFoundError>
  readonly connect: (name: string) => Effect.Effect<void, NotFoundError>
  readonly disconnect: (name: string) => Effect.Effect<void, NotFoundError>
  readonly getPrompt: (
    clientName: string,
    name: string,
    args?: Record<string, string>,
  ) => Effect.Effect<Awaited<ReturnType<MCPClient["getPrompt"]>> | undefined>
  readonly readResource: (
    clientName: string,
    resourceUri: string,
  ) => Effect.Effect<Awaited<ReturnType<MCPClient["readResource"]>> | undefined>
  readonly startAuth: (
    mcpName: string,
  ) => Effect.Effect<{ authorizationUrl: string; oauthState: string }, NotFoundError>
  readonly authenticate: (
    mcpName: string,
    onAuthorization?: (authorizationUrl: string) => void,
  ) => Effect.Effect<Status, NotFoundError>
  readonly finishAuth: (mcpName: string, authorizationCode: string) => Effect.Effect<Status, NotFoundError>
  readonly removeAuth: (mcpName: string) => Effect.Effect<void>
  readonly supportsOAuth: (mcpName: string) => Effect.Effect<boolean, NotFoundError>
  readonly hasStoredTokens: (mcpName: string) => Effect.Effect<boolean>
  readonly getAuthStatus: (mcpName: string) => Effect.Effect<AuthStatus>
}

// A model-facing view of the stock lifecycle. None of the restricted getters initializes MCP state:
// initialization would start servers and perform dynamic discovery even if the caller discarded the results.
export type ModelCatalog = Pick<
  Interface,
  "clients" | "instructions" | "tools" | "cloudTools" | "readers" | "prompts" | "resources" | "resourceTemplates"
>

const noModelCatalog: ModelCatalog = {
  clients: () => Effect.succeed({}),
  tools: () => Effect.succeed({}),
  cloudTools: () => Effect.succeed({}),
  instructions: () => Effect.succeed([]),
  prompts: () => Effect.succeed({}),
  resources: () => Effect.succeed({}),
  resourceTemplates: () => Effect.succeed({}),
}

export function modelCatalog(service: ModelCatalog, restricted: boolean): ModelCatalog {
  return restricted ? noModelCatalog : service
}

export class Service extends Context.Service<Service, Interface>()("@vector/MCP") {}

export const use = serviceUse(Service)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const auth = yield* McpAuth.Service
    const events = yield* EventV2Bridge.Service
    const cfgSvc = yield* Config.Service

    type Transport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport

    /**
     * Connect a client via the given transport with resource safety:
     * on failure the transport is closed; on success the caller owns it.
     */
    const connectTransport = Effect.fn("MCP.connectTransport")(function* (transport: Transport, timeout: number) {
      const directory = yield* InstanceState.directory
      const sdk = yield* loadSdk
      return yield* Effect.acquireUseRelease(
        Effect.succeed(transport),
        (t) =>
          Effect.tryPromise({
            try: () => {
              const client = sdk.createClient(directory)
              return withTimeout(client.connect(t), timeout).then(() => client)
            },
            catch: (e) => (e instanceof Error ? e : new Error(String(e))),
          }),
        (t, exit) => (Exit.isFailure(exit) ? Effect.tryPromise(() => t.close()).pipe(Effect.ignore) : Effect.void),
      )
    })

    const DISABLED_RESULT: CreateResult = { status: { status: "disabled" } }

    const disabledByIsolation = Effect.fn("MCP.disabledByIsolation")(function* () {
      const ctx = yield* InstanceState.context
      if (!TaskPlace.isTaskDirectory(ctx.directory) && !TaskPlace.isTaskDirectory(ctx.worktree)) return false
      return (yield* cfgSvc.get()).sizing?.subagents?.isolation?.mcp !== true
    })

    const hasSignIn = Effect.fnUntraced(function* (key: string, url: string) {
      // A credential store this process cannot decrypt holds no sign-in it can use.
      const entry = yield* auth.getForUrl(key, url).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
      return entry?.tokens !== undefined
    })

    const connectRemote = Effect.fn("MCP.connectRemote")(function* (
      key: string,
      mcp: ConfigMCPV1.Info & { type: "remote" },
      // The credentials given with a session's own server, which the credential store never holds.
      given?: Record<string, string>,
    ) {
      const secrets = given ?? (yield* auth.get(key))?.secrets ?? {}
      // A session's own server uses a sign-in the user already saved for its URL, but never starts one: nobody can
      // finish it for a server that is listed nowhere, and its state would stay in the credential store.
      const oauthDisabled = mcp.oauth === false || (given !== undefined && !(yield* hasSignIn(key, mcp.url)))
      const oauthConfig = typeof mcp.oauth === "object" ? mcp.oauth : undefined
      const url = remoteURL(mcp.url)
      if (!url) {
        return {
          client: undefined as MCPClient | undefined,
          status: { status: "failed" as const, error: `Invalid MCP URL for "${key}"` },
        }
      }
      // A remote MCP server sees every tool call made to it and is not a model provider, so while zero data retention is
      // on it starts only once the owner has let the agent use the web.
      if (ZdrState.webOff()) {
        ZdrLog.refusedMcp(url)
        return {
          client: undefined as MCPClient | undefined,
          status: { status: "failed" as const, error: ZdrCopy.remoteMcp(key) },
        }
      }
      // Vector Local decides a remote MCP server by its host before connecting: one on this computer or on the list,
      // or a source the user allowed. Its requests, sign-in included, then go through the labelled fetch below.
      const decided = Egress.ahead({ source: "mcp-remote", url })
      if (decided.decision !== "allow")
        return {
          client: undefined as MCPClient | undefined,
          status: { status: "failed" as const, error: `Off in Vector Local: ${decided.reason}` },
        }
      let authProvider: McpOAuthProvider | undefined

      if (!oauthDisabled) {
        authProvider = new McpOAuthProvider(
          key,
          mcp.url,
          {
            clientId: oauthConfig?.clientId,
            clientSecret: oauthConfig?.clientSecret,
            scope: oauthConfig?.scope,
            callbackPort: oauthConfig?.callbackPort,
            redirectUri: oauthConfig?.redirectUri,
          },
          {
            onRedirect: async () => {},
          },
          auth,
        )
      }

      const headers = resolveMcpHeaders(mcp.headers, process.env, secrets)
      const sdk = yield* loadSdk
      const transports: Array<{ name: string; transport: TransportWithAuth }> = [
        {
          name: "StreamableHTTP",
          transport: new sdk.StreamableHTTPClientTransport(url, {
            authProvider,
            requestInit: headers ? { headers } : undefined,
            fetch: remoteFetch(key),
          }),
        },
        {
          name: "SSE",
          transport: new sdk.SSEClientTransport(url, {
            authProvider,
            requestInit: headers ? { headers } : undefined,
            fetch: remoteFetch(key),
          }),
        },
      ]

      const connectTimeout = mcp.timeout ?? DEFAULT_TIMEOUT
      let lastStatus: Status | undefined

      for (const { name, transport } of transports) {
        const result = yield* connectTransport(transport, connectTimeout).pipe(
          Effect.map((client) => ({ client, transportName: name })),
          Effect.catch((error) => {
            const lastError = error instanceof Error ? error : new Error(String(error))
            const isAuthError =
              error instanceof sdk.UnauthorizedError || (authProvider && lastError.message.includes("OAuth"))

            if (isAuthError) {
              if (lastError.message.includes("registration") || lastError.message.includes("client_id")) {
                lastStatus = {
                  status: "needs_client_registration" as const,
                  error: "Server does not support dynamic client registration. Please provide clientId in config.",
                }
                return events
                  .publish(TuiEvent.ToastShow, {
                    title: "MCP Authentication Required",
                    message: `Server "${key}" requires a pre-registered client ID. Add clientId to your config.`,
                    variant: "warning",
                    duration: 8000,
                  })
                  .pipe(Effect.ignore, Effect.as(undefined))
              } else {
                pendingOAuthTransports.set(key, { transport })
                lastStatus = { status: "needs_auth" as const }
                return events
                  .publish(TuiEvent.ToastShow, {
                    title: "MCP Authentication Required",
                    message: `Server "${key}" requires authentication. Open MCP in Vector and choose Connect.`,
                    variant: "warning",
                    duration: 8000,
                  })
                  .pipe(Effect.ignore, Effect.as(undefined))
              }
            }

            lastStatus = { status: "failed" as const, error: lastError.message }
            return Effect.void
          }),
        )
        if (result) return { client: result.client, status: { status: "connected" } as Status }
        // If this was an auth error, stop trying other transports
        if (lastStatus?.status === "needs_auth" || lastStatus?.status === "needs_client_registration") break
      }

      return {
        client: undefined as MCPClient | undefined,
        status: (lastStatus ?? { status: "failed", error: "Unknown error" }) as Status,
      }
    })

    const connectLocal = Effect.fn("MCP.connectLocal")(function* (
      key: string,
      mcp: ConfigMCPV1.Info & { type: "local" },
      given?: Record<string, string>,
    ) {
      const secrets = given ?? (yield* auth.get(key))?.secrets ?? {}
      const [cmd, ...args] = mcp.command.map((value) =>
        resolveMcpValue(value, `MCP command for "${key}"`, process.env, secrets),
      )
      // Inside an untrusted project the project's own files would take a server from the user's config over: its
      // node_modules and .npmrc steer npx, and python -m imports from the working directory. So until the project is
      // trusted the server starts in an empty directory of Vector's instead.
      const baseDir = (yield* cfgSvc.running()).trusted
        ? yield* InstanceState.directory
        : yield* Effect.promise(async () => {
            const directory = path.join(Global.Path.state, "mcp", "untrusted-workspace")
            await mkdir(directory, { recursive: true })
            return directory
          })
      const cwd = mcp.cwd ? path.resolve(baseDir, mcp.cwd) : baseDir
      const environment = mcp.environment
        ? Object.fromEntries(
            Object.entries(mcp.environment).map(([name, value]) => [
              name,
              resolveMcpValue(value, `MCP environment variable ${name}`, process.env, secrets),
            ]),
          )
        : undefined
      const bridge = yield* EffectBridge.make()
      const refusal = McpComputerPolicy.refusal([cmd, ...args], (yield* cfgSvc.get()).computer)
      if (refusal)
        return { client: undefined as MCPClient | undefined, status: { status: "failed" as const, error: refusal } }
      const env = untrustedChildEnvironment(
        process.env,
        cmd === "vector" ? { BUN_BE_BUN: "1" } : undefined,
        environment,
      )
      // With Web access None in Vector Local the server runs in the shell tool's offline sandbox, and where there is
      // none it does not start. A server already running when Web access changes keeps running until it restarts.
      const policy = Egress.policy()
      const offline =
        policy.enabled && policy.web === "none"
          ? Sandbox.offlineProgram({
              program: `the MCP server "${key}"`,
              command: cmd,
              args,
              cwd,
              env,
              workspaceRoot: baseDir,
            })
          : undefined
      if (offline?.type === "refused")
        return {
          client: undefined as MCPClient | undefined,
          status: { status: "failed" as const, error: offline.message },
        }
      const transport = yield* Effect.promise(() =>
        localTransport(
          offline
            ? {
                command: offline.wrapped.command,
                args: offline.wrapped.args,
                cwd,
                env: untrustedChildEnvironment(offline.wrapped.env),
              }
            : { command: cmd, args, cwd, env },
        ),
      )
      drainStderr(transport.stderr, (output) =>
        bridge.fork(Effect.logWarning("MCP server stderr", { server: key, output }).pipe(Effect.ignore)),
      )

      const connectTimeout = mcp.timeout ?? DEFAULT_TIMEOUT
      return yield* connectTransport(transport, connectTimeout).pipe(
        Effect.map((client): { client: MCPClient | undefined; status: Status } => {
          local.add(client)
          return { client, status: { status: "connected" } }
        }),
        Effect.catch((error): Effect.Effect<{ client: MCPClient | undefined; status: Status }> => {
          const msg = error instanceof Error ? error.message : String(error)
          return Effect.succeed({ client: undefined, status: { status: "failed", error: msg } })
        }),
      )
    })

    const create = Effect.fn("MCP.create")(
      function* (key: string, mcp: ConfigMCPV1.Info, given?: Record<string, string>) {
        if (yield* disabledByIsolation()) return DISABLED_RESULT
        if (mcp.enabled === false) {
          return DISABLED_RESULT
        }
        // Startup, add, connect and finishAuth all connect through here; authenticate's direct store is refused in
        // startAuth. Nothing is constructed for a name whose tools would take Hands' permission ids.
        const reserved = McpComputerPolicy.reservedName(key)
        if (reserved) return { status: { status: "failed", error: reserved } } satisfies CreateResult
        const { client: mcpClient, status } =
          mcp.type === "remote"
            ? yield* connectRemote(key, mcp as ConfigMCPV1.Info & { type: "remote" }, given)
            : yield* connectLocal(key, mcp as ConfigMCPV1.Info & { type: "local" }, given)

        if (!mcpClient) {
          if (status.status !== "connected" && status.status !== "disabled") {
            yield* Effect.logWarning("server unavailable", { key, type: mcp.type, status: status.status })
          }
          return { status } satisfies CreateResult
        }

        return yield* Effect.gen(function* () {
          const listed = mcpClient.getServerCapabilities()?.tools ? yield* McpCatalog.defs(mcpClient, mcp.timeout) : []
          if (!listed) {
            return yield* Effect.fail(new Error("Failed to get tools"))
          }
          return {
            mcpClient,
            status,
            defs: listed,
            instructions: mcpClient.getInstructions()?.trim(),
          } satisfies CreateResult
        }).pipe(
          // onError also runs when the load is interrupted while listing tools, which catchCause would skip.
          Effect.onError(() => Effect.tryPromise(() => mcpClient.close()).pipe(Effect.ignore)),
        )
      },
      Effect.map((result): CreateResult => result),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
        const error = Cause.squash(cause)
        return Effect.succeed<CreateResult>({
          status: { status: "failed", error: error instanceof Error ? error.message : String(error) },
        })
      }),
    )
    const descendants = Effect.fnUntraced(
      function* (pid: number) {
        if (process.platform === "win32") return [] as number[]
        const pids: number[] = []
        const queue = [pid]
        for (let index = 0; index < queue.length; index++) {
          const current = queue[index]
          const handle = yield* spawner.spawn(ChildProcess.make("pgrep", ["-P", String(current)], { stdin: "ignore" }))
          const text = yield* Stream.mkString(Stream.decodeText(handle.stdout))
          yield* handle.exitCode
          for (const tok of text.split("\n")) {
            const cpid = parseInt(tok, 10)
            if (!isNaN(cpid) && !pids.includes(cpid)) {
              pids.push(cpid)
              queue.push(cpid)
            }
          }
        }
        return pids
      },
      Effect.scoped,
      Effect.catch(() => Effect.succeed([] as number[])),
    )

    const generations = new WeakMap<
      MCPClient,
      {
        defs: State["defs"][string] | undefined
        config: ConfigMCPV1.Info | undefined
        token: ReviewMcpSnapshot.Generation
      }
    >()
    function watch(
      sdk: typeof import("./sdk"),
      s: Servers,
      name: string,
      client: MCPClient,
      bridge: EffectBridge.Shape,
      timeout?: number,
    ) {
      client.onclose = () => {
        if (s.clients[name] !== client) return
        delete s.clients[name]
        delete s.defs[name]
        delete s.instructions[name]
        s.status[name] = { status: "failed", error: "Connection closed" }
        bridge.fork(
          Effect.logWarning("MCP connection closed", { server: name }).pipe(
            Effect.andThen(events.publish(ToolsChanged, { server: name })),
            Effect.ignore,
          ),
        )
      }

      client.setNotificationHandler(sdk.LoggingMessageNotificationSchema, (notification) =>
        bridge.promise(serverLog(name, notification.params)),
      )

      const capabilities = client.getServerCapabilities()
      // Drop owner-bound readers as soon as the inventory changes. No discovery is initiated by these handlers.
      if (capabilities?.resources?.listChanged)
        client.setNotificationHandler(sdk.ResourceListChangedNotificationSchema, async () => {
          generations.delete(client)
        })
      if (capabilities?.prompts?.listChanged)
        client.setNotificationHandler(sdk.PromptListChangedNotificationSchema, async () => {
          generations.delete(client)
        })
      if (!capabilities?.tools) return
      client.setNotificationHandler(sdk.ToolListChangedNotificationSchema, async () => {
        generations.delete(client)
        if (s.clients[name] !== client || s.status[name]?.status !== "connected") return

        const listed = await bridge.promise(McpCatalog.defs(client, timeout))
        if (!listed) return
        if (s.clients[name] !== client || s.status[name]?.status !== "connected") return

        s.defs[name] = listed
        await bridge.promise(events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore))
      })
    }

    function serverLog(name: string, params: LoggingMessageNotification["params"]) {
      const fields = { server: name, logger: params.logger, level: params.level, data: params.data }
      switch (params.level) {
        case "debug":
          return Effect.logDebug("MCP server log", fields)
        case "info":
        case "notice":
          return Effect.logInfo("MCP server log", fields)
        case "warning":
          return Effect.logWarning("MCP server log", fields)
        case "error":
        case "critical":
        case "alert":
        case "emergency":
          return Effect.logError("MCP server log", fields)
      }
    }

    // By directory, the servers its sessions were given. A reload of the directory's instance stops them with the
    // project's and starts them again from here, since no config names them.
    const sessionServers = new Map<string, State["sessions"]>()

    const state = yield* InstanceState.make<State>(
      Effect.fn("MCP.state")(function* (ctx) {
        const cfg = yield* cfgSvc.get()
        const config = cfg.mcp ?? {}
        const sessions: State["sessions"] = sessionServers.get(ctx.directory) ?? new Map()
        sessionServers.set(ctx.directory, sessions)
        const own = yield* cfgSvc.ownMcp()
        // Switching a server off and on writes `enabled` next to what the user wrote, which changes nothing of it.
        const mine = Object.entries(config).flatMap(([name, entry]) =>
          Object.hasOwn(own, name) &&
          isMcpConfigured(entry) &&
          isDeepEqual(omit(entry, ["enabled"]), omit(own[name], ["enabled"]))
            ? [name]
            : [],
        )
        const s: State = { ...noServers(), removed: new Set(), mine: new Set(mine), sessions }
        if (yield* disabledByIsolation()) {
          for (const [name, entry] of Object.entries(config)) {
            if (validMcpName(name) && isMcpConfigured(entry)) s.status[name] = { status: "disabled" }
          }
          return s
        }
        const bridge = yield* EffectBridge.make()

        // Register cleanup before connecting: an interrupted load (a stop during cold start) closes this scope
        // before the retry, and every client already stored in s.clients must be closed with it.
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const sets = [s, ...sessions.values()]
            const clients = sets.flatMap((set) => Object.values(set.clients))
            for (const set of sets) {
              set.clients = {}
              set.defs = {}
              set.instructions = {}
            }
            yield* Effect.forEach(
              clients,
              (client) =>
                Effect.gen(function* () {
                  const sdk = yield* loadSdk
                  const pid = client.transport instanceof sdk.StdioClientTransport ? client.transport.pid : null
                  if (typeof pid === "number") {
                    const pids = yield* descendants(pid)
                    for (const dpid of pids) {
                      try {
                        process.kill(dpid, "SIGTERM")
                      } catch {}
                    }
                  }
                  yield* Effect.tryPromise(() => client.close()).pipe(Effect.ignore)
                }),
              { concurrency: "unbounded" },
            )
            pendingOAuthTransports.clear()
          }),
        )

        const given = [...sessions.values()].flatMap((set) =>
          Object.entries(set.config).map(([key, mcp]) => ({ key, mcp, set, secrets: set.secrets[key] })),
        )
        yield* Effect.forEach(
          [...Object.entries(config).map(([key, mcp]) => ({ key, mcp, set: s, secrets: undefined })), ...given],
          ({ key, mcp, set, secrets }) =>
            Effect.gen(function* () {
              if (!validMcpName(key)) {
                yield* Effect.logError("Ignoring MCP config entry with invalid name", { key })
                return
              }
              if (!isMcpConfigured(mcp)) {
                yield* Effect.logError("Ignoring MCP config entry without type", { key })
                return
              }

              if (mcp.enabled === false) {
                set.status[key] = { status: "disabled" }
                return
              }

              const result = yield* create(key, mcp, secrets)
              set.status[key] = result.status
              if (result.mcpClient) {
                const sdk = yield* loadSdk
                set.clients[key] = result.mcpClient
                set.defs[key] = result.defs!
                if (result.instructions) set.instructions[key] = result.instructions
                watch(sdk, set, key, result.mcpClient, bridge, mcp.timeout)
              }
            }),
          { concurrency: "unbounded" },
        )

        return s
      }),
    )

    // The clients of servers that run on this computer. Any other is remote, so one made another way is held too.
    const local = new WeakSet<MCPClient>()

    // Each connected client the running work may use, with the set it belongs to: the project's servers and those of
    // the work's own session (ForSession), without the remote ones where zero data retention keeps the web off.
    const reachable = Effect.fnUntraced(function* () {
      const s = yield* InstanceState.get(state)
      const own = s.sessions.get((yield* ForSession) ?? "")
      const webOff = ZdrState.webOff(yield* Running)
      const connected = (set: Servers) =>
        Object.entries(set.clients).flatMap(([name, client]) =>
          webOff && !local.has(client) ? [] : [{ name, client, set }],
        )
      if (!own) return connected(s)
      return [...connected(s).filter((entry) => !Object.hasOwn(own.config, entry.name)), ...connected(own)]
    })

    function closeClient(s: Servers, name: string) {
      const client = s.clients[name]
      delete s.clients[name]
      delete s.defs[name]
      delete s.instructions[name]
      delete s.timeouts[name]
      if (!client) return Effect.void
      return Effect.tryPromise(() => client.close()).pipe(Effect.ignore)
    }

    /**
     * Record the outcome of a request to a server. Two consecutive timeouts mean
     * the server is wedged: alive, so onclose never fires, but not answering.
     * Drop the client and mark the server failed so the UI offers Connect again
     * instead of caching a dead client until restart.
     */
    const settle = Effect.fnUntraced(function* (
      s: Servers,
      name: string,
      client: MCPClient,
      error?: unknown,
      signal?: AbortSignal,
    ) {
      if (s.clients[name] !== client) return
      // A cancelled call is not evidence either way: the server never got the
      // chance to answer, so leave the strike count where it was rather than
      // letting a cancel between two timeouts hide a wedged server forever.
      if (signal?.aborted) return
      const sdk = yield* loadSdk
      if (!sdk.isRequestTimeout(error, signal)) {
        delete s.timeouts[name]
        return
      }
      const strikes = (s.timeouts[name] ?? 0) + 1
      s.timeouts[name] = strikes
      if (strikes < TIMEOUT_STRIKES) return
      yield* Effect.logWarning("MCP server stopped responding", { server: name, timeouts: strikes })
      yield* closeClient(s, name)
      // Closing waits on the child process, which can take seconds. If the user
      // reconnected in that window, the entry now holds a fresh, healthy client
      // and marking the server failed would wrongly disable it.
      if (s.clients[name]) return
      s.status[name] = { status: "failed", error: "Server stopped responding; reconnect it" }
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
    })

    const storeClient = Effect.fnUntraced(function* (
      s: Servers,
      name: string,
      client: MCPClient,
      listed: MCPToolDef[],
      instructions: string | undefined,
      timeout?: number,
    ) {
      const bridge = yield* EffectBridge.make()
      const sdk = yield* loadSdk
      const previous = s.clients[name]
      s.status[name] = { status: "connected" }
      s.clients[name] = client
      delete s.timeouts[name]
      s.defs[name] = listed
      if (instructions) s.instructions[name] = instructions
      else delete s.instructions[name]
      watch(sdk, s, name, client, bridge, timeout)
      if (previous) yield* Effect.tryPromise(() => previous.close()).pipe(Effect.ignore)
      return s.status[name]
    })

    const status = Effect.fn("MCP.status")(function* () {
      const s = yield* InstanceState.get(state)

      const cfg = yield* cfgSvc.get()
      const config = cfg.mcp ?? {}
      const result: Record<string, Status> = {}

      for (const [key, mcp] of Object.entries(config)) {
        if (!validMcpName(key)) continue
        if (!isMcpConfigured(mcp)) continue
        if (s.removed.has(key)) continue
        result[key] = s.status[key] ?? { status: "disabled" }
      }

      for (const key of Object.keys(s.config)) {
        result[key] = s.status[key] ?? { status: "disabled" }
      }

      return result
    })

    const reviewSnapshotGeneration = Effect.fn("MCP.reviewSnapshotGeneration")(function* (server: string) {
      if ((yield* ReviewMcp.blocked) || !(yield* InstanceState.has(state))) return
      const cached = Option.getOrUndefined(yield* ScopedCache.getSuccess(state.cache, yield* InstanceState.directory))
      if (!cached || cached.status[server]?.status !== "connected" || !Object.hasOwn(cached.clients, server)) return
      const client = cached.clients[server]
      const defs = cached.defs[server]
      const config = cached.config[server]
      const known = generations.get(client)
      if (known && known.defs === defs && known.config === config) return known.token
      const token = Object.freeze({ id: Symbol() })
      generations.set(client, { defs, config, token })
      return token
    })

    const snapshot = Effect.fn("MCP.snapshot")(function* () {
      // Never use get here: an inventory read must neither start a cold lookup nor wait for one already starting.
      // getSuccess also closes the has/read invalidation race without creating a replacement connection.
      const cached = (yield* InstanceState.has(state))
        ? yield* ScopedCache.getSuccess(state.cache, yield* InstanceState.directory)
        : Option.none<State>()
      const current = Option.getOrUndefined(cached)
      const config = (yield* cfgSvc.get()).mcp ?? {}
      const result: Record<string, SnapshotStatus> = {}
      for (const [key, mcp] of Object.entries(config)) {
        if (!validMcpName(key) || !isMcpConfigured(mcp) || current?.removed.has(key)) continue
        result[key] = current?.status[key] ?? { status: mcp.enabled === false ? "disabled" : "uninitialized" }
      }
      for (const key of Object.keys(current?.config ?? {})) {
        result[key] = current?.status[key] ?? { status: "uninitialized" }
      }
      return result
    })

    const clients = Effect.fn("MCP.clients")(function* () {
      if (yield* ReviewMcp.blocked) return {}
      return Object.fromEntries((yield* reachable()).map((entry) => [entry.name, entry.client]))
    })

    const instructions = Effect.fn("MCP.instructions")(function* () {
      if (yield* ReviewMcp.blocked) return []
      return (yield* reachable())
        .flatMap(({ name, set }) => {
          const instructions = set.instructions[name]
          if (!instructions || set.status[name]?.status !== "connected") return []
          const tools = (set.defs[name] ?? []).map((tool) => McpCatalog.toolName(name, tool.name))
          return [{ name, instructions, tools }]
        })
        .sort((a, b) => a.name.localeCompare(b.name))
    })

    const createAndStore = Effect.fn("MCP.createAndStore")(function* (
      name: string,
      mcp: ConfigMCPV1.Info,
      own?: SessionServers,
    ) {
      const s = own ?? (yield* InstanceState.get(state))
      const result = yield* create(name, mcp, own?.secrets[name])

      s.status[name] = result.status
      if (!result.mcpClient) {
        yield* closeClient(s, name)
        delete s.clients[name]
        return result.status
      }

      return yield* storeClient(s, name, result.mcpClient, result.defs!, result.instructions, mcp.timeout)
    })

    // add/connect/disconnect mutate instance state only; mirror the intent into the
    // project's integration store so it survives a backend restart. Persistence failure
    // must not undo the runtime change, so surface it instead of failing the request.
    const persistConfig = Effect.fnUntraced(function* (name: string, entry: ConfigMCPV1.Info | { enabled: boolean }) {
      yield* cfgSvc.updateMcpLocal(name, entry).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("failed to persist MCP server config", {
            name,
            error: String(Cause.squash(cause)),
          }).pipe(
            Effect.andThen(
              events
                .publish(TuiEvent.ToastShow, {
                  title: "MCP config not saved",
                  message: `Could not save "${name}"; the change may not survive a restart.`,
                  variant: "warning",
                  duration: 8000,
                })
                .pipe(Effect.ignore),
            ),
          ),
        ),
      )
    })

    const add = Effect.fn("MCP.add")(function* (
      name: string,
      input: ConfigMCPV1.Info,
      secrets?: Record<string, string>,
      session?: string,
    ) {
      if (!validMcpName(name)) {
        return {
          status: {
            status: "failed",
            error: "MCP server names must be between 1 and 256 characters and cannot use reserved object keys.",
          } satisfies Status,
        }
      }
      // Clients read config with secrets replaced by Redaction.MARKER. One that
      // sends an entry back unchanged keeps the stored values, not the marker.
      // Loaded config and runtime state hold {env:...} references already resolved,
      // so the config files win wherever they hold a value; the others only fill
      // what no file holds, such as a remote config or a save that failed.
      // A session's own server takes nothing from a project's server that happens to have its name.
      const s = yield* InstanceState.get(state)
      const configured = session ? undefined : (yield* cfgSvc.get()).mcp?.[name]
      const running = session ? undefined : s.config[name]
      const onDisk = session ? {} : yield* cfgSvc.storedMcp(name)
      const stored = [configured, running, onDisk]
        .filter(isRecord)
        .reduce<Record<string, unknown>>((merged, entry) => mergeDeep(merged, entry), {})
      const mcp = Redaction.restore(input, stored)
      const unsafeHeader = mcp.type === "remote" ? unsafeCredentialHeader(mcp.headers) : undefined
      if (mcp.type === "remote" && !remoteURL(mcp.url)) {
        return {
          status: {
            status: "failed",
            error:
              "MCP remote URLs must use HTTPS (HTTP only on your own machine or network) and cannot contain embedded credentials.",
          } satisfies Status,
        }
      }
      // Restoring drops a command whose masked secret nothing stored can fill.
      if (mcp.type === "local" && (!mcp.command?.length || !mcp.command[0]?.trim())) {
        return {
          status: {
            status: "failed",
            error: "Local MCP servers require a command to run.",
          } satisfies Status,
        }
      }
      if (unsafeHeader) {
        return {
          status: {
            status: "failed",
            error: `MCP header "${unsafeHeader}" must reference an environment variable or encrypted vault credential, such as "Bearer {env:MCP_TOKEN}". Vector does not store raw MCP credentials in repository configuration.`,
          } satisfies Status,
        }
      }
      const invalidSecret = Object.entries(secrets ?? {}).find(
        ([key, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || !value || value.length > 64 * 1024,
      )
      if (invalidSecret || Object.keys(secrets ?? {}).length > 128) {
        return {
          status: {
            status: "failed",
            error: invalidSecret
              ? `MCP credential "${invalidSecret[0]}" is invalid.`
              : "MCP credentials may contain at most 128 entries.",
          } satisfies Status,
        }
      }
      if (session) {
        const own = s.sessions.get(session) ?? { ...noServers(), secrets: {} }
        s.sessions.set(session, own)
        own.config[name] = mcp
        own.secrets[name] = secrets ?? {}
        yield* createAndStore(name, mcp, own)
        // Removed for the session while it was starting.
        if (!Object.hasOwn(own.config, name)) yield* closeClient(own, name)
        return { status: own.status }
      }
      // An add replaces the credential set as well as the server config. This
      // prevents a later config with a guessed vault key from inheriting a
      // secret left behind by a previous integration under the same name.
      yield* auth.updateSecrets(name, secrets ?? {})
      s.removed.delete(name)
      // One that a repository brings stays the repository's when it is saved again.
      if (!configured) s.mine.add(name)
      s.config[name] = mcp
      yield* persistConfig(name, declaredMcp(mcp, configured, onDisk))
      yield* createAndStore(name, mcp)
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
      return { status: s.status }
    })

    const remove = Effect.fn("MCP.remove")(function* (name: string, session?: string) {
      if (session) return yield* removeOwn(name, session)
      yield* requireMcpConfig(name)
      // Delete the durable entry before clearing the in-memory client and
      // encrypted credentials. If the file cannot be written, the caller sees
      // a failure and the working integration remains intact and retryable.
      yield* cfgSvc.removeMcpLocal(name)
      const s = yield* InstanceState.get(state)
      yield* closeClient(s, name)
      delete s.config[name]
      delete s.status[name]
      s.removed.add(name)
      McpOAuthCallback.cancelPending(name)
      pendingOAuthTransports.delete(name)
      yield* auth.remove(name)
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
    })

    const removeOwn = Effect.fnUntraced(function* (name: string, session: string) {
      const s = yield* InstanceState.get(state)
      const own = s.sessions.get(session)
      if (!own || !Object.hasOwn(own.config, name)) return yield* new NotFoundError({ name })
      delete own.config[name]
      delete own.secrets[name]
      delete own.status[name]
      if (Object.keys(own.config).length === 0) s.sessions.delete(session)
      yield* closeClient(own, name)
    })

    const connect = Effect.fn("MCP.connect")(function* (name: string) {
      if (yield* ReviewMcp.blocked) return yield* Effect.die(new Error(ReviewMcp.unavailable))
      const mcp = yield* requireMcpConfig(name)
      const enabled = { ...mcp, enabled: true }
      const s = yield* InstanceState.get(state)
      yield* persistConfig(name, { enabled: true })
      s.config[name] = enabled
      yield* createAndStore(name, enabled)
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
    })

    const disconnect = Effect.fn("MCP.disconnect")(function* (name: string) {
      const mcp = yield* requireMcpConfig(name)
      const s = yield* InstanceState.get(state)
      const disabled = { ...mcp, enabled: false }
      yield* persistConfig(name, { enabled: false })
      s.config[name] = disabled
      yield* closeClient(s, name)
      delete s.clients[name]
      s.status[name] = { status: "disabled" }
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
    })

    function requestTimeout(s: Servers, name: string, configured: McpEntry | undefined, fallback?: number) {
      const staticTimeout = configured && isMcpConfigured(configured) ? configured.timeout : undefined
      return s.config[name]?.timeout ?? staticTimeout ?? fallback
    }

    const tools = Effect.fn("MCP.tools")(function* () {
      if (yield* ReviewMcp.blocked) return {}
      const result: Record<string, Tool> = {}

      const cfg = yield* cfgSvc.get()
      const config = cfg.mcp ?? {}
      const defaultTimeout = cfg.experimental?.mcp_timeout
      const bridge = yield* EffectBridge.make()
      const running = yield* Running

      for (const { name: clientName, client, set: s } of yield* reachable()) {
        if (s.status[clientName]?.status !== "connected") continue
        const mcpConfig = config[clientName]
        const listed = s.defs[clientName]
        if (!listed) {
          yield* Effect.logWarning("missing cached tools for connected server", { clientName })
          continue
        }
        const timeout = requestTimeout(s, clientName, mcpConfig, defaultTimeout)
        for (const mcpTool of listed) {
          const key = McpCatalog.toolName(clientName, mcpTool.name)
          result[key] = McpCatalog.fromServer(
            McpCatalog.convertTool(mcpTool, client, timeout, {
              // The step may have been given its tools before the owner turned the web off.
              refusal: () => {
                if (!ZdrState.webOff(running) || local.has(client)) return undefined
                const server = s.config[clientName]
                if (server?.type === "remote") ZdrLog.refusedMcp(server.url)
                return ZdrCopy.remoteMcp(clientName, ZdrState.current().enabled ? "on" : "started")
              },
              onSettled: (error, signal) => bridge.promise(settle(s, clientName, client, error, signal)),
            }),
            clientName,
          )
        }
      }
      return result
    })

    const cloudTools = Effect.fn("MCP.cloudTools")(function* () {
      if (yield* ReviewMcp.blocked) return {}
      const result: Record<string, McpCloud.Request> = {}
      for (const { name: clientName, set: s } of yield* reachable()) {
        if (s.status[clientName]?.status !== "connected") continue
        const entry = s.config[clientName] ?? (yield* getMcpConfig(clientName))
        const provider = entry ? McpCloud.provider(entry) : undefined
        if (!provider) continue
        for (const mcpTool of s.defs[clientName] ?? []) {
          const request = McpCloud.request(provider, clientName, mcpTool.name)
          if (request) result[McpCatalog.toolName(clientName, mcpTool.name)] = request
        }
      }
      return result
    })

    const readers = Effect.fn("MCP.readers")(function* () {
      if (yield* ReviewMcp.blocked) return new Set<string>()
      const s = yield* InstanceState.get(state)
      const listed = (yield* reachable())
        .filter(({ name, set }) => set.status[name]?.status === "connected")
        .flatMap(({ name, set }) =>
          (set.defs[name] ?? []).map((item) => ({
            key: McpCatalog.toolName(name, item.name),
            reads: set === s && s.mine.has(name) && item.annotations?.readOnlyHint === true,
          })),
        )
      // Two servers' tools can share a name (`my` + `db_read`, `my_db` + `read`), and the call reaches only one of them.
      const others = new Set(listed.flatMap((item) => (item.reads ? [] : [item.key])))
      return new Set(listed.flatMap((item) => (others.has(item.key) ? [] : [item.key])))
    })

    function collectFromConnected<T extends { name: string }>(
      listFn: (c: Client, timeout?: number) => Promise<T[]>,
      label: string,
      key?: (item: T) => string,
      targetClientName?: string,
    ) {
      return Effect.gen(function* () {
        const cfg = yield* cfgSvc.get()
        return yield* Effect.forEach(
          (yield* reachable()).filter(
            ({ name, set }) =>
              set.status[name]?.status === "connected" && (!targetClientName || name === targetClientName),
          ),
          ({ name, client, set }) =>
            McpCatalog.fetch(
              name,
              client,
              (c) => listFn(c, requestTimeout(set, name, cfg.mcp?.[name], cfg.experimental?.mcp_timeout)),
              label,
              key,
            ).pipe(Effect.map((items) => Object.entries(items ?? {}))),
          { concurrency: "unbounded" },
        ).pipe(Effect.map((results) => Object.fromEntries<T & { client: string }>(results.flat())))
      })
    }

    const prompts = Effect.fn("MCP.prompts")(function* () {
      if (yield* ReviewMcp.blocked) return {}
      return yield* collectFromConnected(McpCatalog.prompts, "prompts")
    })

    const resources = Effect.fn("MCP.resources")(function* (clientName?: string) {
      if (yield* ReviewMcp.blocked) return {}
      return yield* collectFromConnected(McpCatalog.resources, "resources", (resource) => resource.uri, clientName)
    })

    const resourceTemplates = Effect.fn("MCP.resourceTemplates")(function* (clientName?: string) {
      if (yield* ReviewMcp.blocked) return {}
      return yield* collectFromConnected(
        McpCatalog.resourceTemplates,
        "resource templates",
        (template) => template.uriTemplate,
        clientName,
      )
    })

    const withClient = Effect.fnUntraced(function* <A>(
      clientName: string,
      fn: (client: MCPClient, timeout?: number) => Promise<A>,
      label: string,
      meta?: Record<string, unknown>,
    ) {
      if (yield* ReviewMcp.blocked) return undefined
      const found = (yield* reachable()).find((entry) => entry.name === clientName)
      if (!found) {
        yield* Effect.logWarning(`client not found for ${label}`, { clientName })
        return undefined
      }
      const { client, set: s } = found
      const cfg = yield* cfgSvc.get()
      return yield* Effect.tryPromise({
        try: () => fn(client, requestTimeout(s, clientName, cfg.mcp?.[clientName], cfg.experimental?.mcp_timeout)),
        catch: (error) => error,
      }).pipe(
        Effect.tap(() => settle(s, clientName, client)),
        Effect.tapError((error) =>
          Effect.logError(`failed to ${label}`, {
            clientName,
            ...meta,
            error: error instanceof Error ? error.message : String(error),
          }).pipe(Effect.andThen(settle(s, clientName, client, error))),
        ),
        Effect.orElseSucceed(() => undefined),
      )
    })

    const getPrompt = Effect.fn("MCP.getPrompt")(function* (
      clientName: string,
      name: string,
      args?: Record<string, string>,
    ) {
      return yield* withClient(
        clientName,
        (client, timeout) => client.getPrompt({ name, arguments: args }, { timeout }),
        "getPrompt",
        { promptName: name },
      )
    })

    const readResource = Effect.fn("MCP.readResource")(function* (clientName: string, resourceUri: string) {
      return yield* withClient(
        clientName,
        (client, timeout) => client.readResource({ uri: resourceUri }, { timeout }),
        "readResource",
        { resourceUri },
      )
    })

    const getMcpConfig = Effect.fnUntraced(function* (mcpName: string) {
      if (!validMcpName(mcpName)) return undefined
      const s = yield* InstanceState.get(state)
      if (Object.hasOwn(s.config, mcpName)) return s.config[mcpName]

      const cfg = yield* cfgSvc.get()
      const mcpConfig = cfg.mcp && Object.hasOwn(cfg.mcp, mcpName) ? cfg.mcp[mcpName] : undefined
      if (!mcpConfig || !isMcpConfigured(mcpConfig)) return undefined
      return mcpConfig
    })

    const requireMcpConfig = Effect.fnUntraced(function* (mcpName: string) {
      if (yield* disabledByIsolation()) return yield* new NotFoundError({ name: mcpName })
      const mcpConfig = yield* getMcpConfig(mcpName)
      if (!mcpConfig) return yield* new NotFoundError({ name: mcpName })
      return mcpConfig
    })

    // The sign-in page to open, or, when the server already accepts the sign-in this engine saved, the client that
    // connected with it. Nothing here listens for the browser to come back: only authenticate waits for that.
    const beginAuth = Effect.fnUntraced(function* (mcpName: string) {
      const mcpConfig = yield* requireMcpConfig(mcpName)
      // authenticate stores the client this connects without going through create, so refuse before any transport.
      const reserved = McpComputerPolicy.reservedName(mcpName)
      if (reserved) throw new Error(reserved)
      if (mcpConfig.type !== "remote") throw new Error(`MCP server ${mcpName} is not a remote server`)
      if (mcpConfig.oauth === false) throw new Error(`MCP server ${mcpName} has OAuth explicitly disabled`)
      const url = remoteURL(mcpConfig.url)
      if (!url) throw new Error(`Invalid MCP URL for "${mcpName}"`)
      if (ZdrState.webOff()) {
        ZdrLog.refusedMcp(url)
        throw new Error(ZdrCopy.remoteMcp(mcpName))
      }
      const decided = Egress.ahead({ source: "mcp-remote", url })
      if (decided.decision !== "allow") throw new Error(`MCP server ${mcpName}: off in Vector Local. ${decided.reason}`)

      // OAuth config is optional - if not provided, we'll use auto-discovery
      const oauthConfig = typeof mcpConfig.oauth === "object" ? mcpConfig.oauth : undefined

      // Resolve effective redirect URI: explicit redirectUri > callbackPort shorthand > default
      const effectiveRedirectUri =
        oauthConfig?.redirectUri ??
        (oauthConfig?.callbackPort ? `http://127.0.0.1:${oauthConfig.callbackPort}${OAUTH_CALLBACK_PATH}` : undefined)

      const oauthState = Array.from(crypto.getRandomValues(new Uint8Array(32)))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
      yield* auth.updateOAuthState(mcpName, oauthState)
      let capturedUrl: URL | undefined
      const authProvider = new McpOAuthPendingProvider(
        mcpName,
        mcpConfig.url,
        {
          clientId: oauthConfig?.clientId,
          clientSecret: oauthConfig?.clientSecret,
          scope: oauthConfig?.scope,
          redirectUri: effectiveRedirectUri,
        },
        {
          onRedirect: async (url) => {
            // The server's own OAuth metadata names this URL, and it goes to the system opener, which also launches
            // file:, smb: and application links: only a web page may be opened.
            if (url.protocol !== "https:" && url.protocol !== "http:")
              throw new Error(
                `MCP server ${mcpName} asked Vector to open a ${url.protocol} authorization link; only http and https links are opened`,
              )
            capturedUrl = url
          },
        },
        auth,
      )

      const secrets = (yield* auth.get(mcpName))?.secrets ?? {}
      const sdk = yield* loadSdk
      const transport = new sdk.StreamableHTTPClientTransport(url, {
        authProvider,
        requestInit: mcpConfig.headers
          ? { headers: resolveMcpHeaders(mcpConfig.headers, process.env, secrets) }
          : undefined,
        fetch: remoteFetch(mcpName),
      })
      const directory = yield* InstanceState.directory

      return yield* Effect.tryPromise({
        try: () => {
          const client = sdk.createClient(directory)
          return client.connect(transport).then(async () => {
            await authProvider.commit()
            return { authorizationUrl: "", oauthState, redirectUri: effectiveRedirectUri, client } satisfies AuthResult
          })
        },
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) => {
          if (error instanceof sdk.UnauthorizedError && capturedUrl) {
            pendingOAuthTransports.set(mcpName, { transport, provider: authProvider })
            return Effect.succeed({
              authorizationUrl: capturedUrl.toString(),
              oauthState,
              redirectUri: effectiveRedirectUri,
            } satisfies AuthResult)
          }
          return Effect.die(error)
        }),
      )
    })

    // A sign-in whose caller opens the page and sends back the code itself (finishAuth), as an app on another computer
    // does: nothing waits for the browser on this computer. When no page is needed the caller connects the server
    // itself, so the client that found that out is closed rather than left open, and no sign-in is left pending.
    const startAuth = Effect.fn("MCP.startAuth")(function* (mcpName: string) {
      const result = yield* beginAuth(mcpName)
      if ("client" in result) {
        yield* Effect.tryPromise(() => result.client.close()).pipe(Effect.ignore)
        yield* auth.clearOAuthState(mcpName)
      }
      return { authorizationUrl: result.authorizationUrl, oauthState: result.oauthState }
    })

    const authenticate = Effect.fn("MCP.authenticate")(function* (
      mcpName: string,
      onAuthorization?: (authorizationUrl: string) => void,
    ) {
      const result = yield* beginAuth(mcpName)
      if (!result.authorizationUrl) {
        const client = "client" in result ? result.client : undefined
        const mcpConfig = yield* requireMcpConfig(mcpName).pipe(
          Effect.tapError(() => Effect.tryPromise(() => client?.close() ?? Promise.resolve()).pipe(Effect.ignore)),
        )

        const listed = client
          ? client.getServerCapabilities()?.tools
            ? yield* McpCatalog.defs(client, mcpConfig.timeout)
            : []
          : undefined
        if (!client || !listed) {
          yield* Effect.tryPromise(() => client?.close() ?? Promise.resolve()).pipe(Effect.ignore)
          return { status: "failed", error: "Failed to get tools" } satisfies Status
        }

        const s = yield* InstanceState.get(state)
        yield* auth.clearOAuthState(mcpName)
        const stored = yield* storeClient(
          s,
          mcpName,
          client,
          listed,
          client.getInstructions()?.trim(),
          mcpConfig.timeout,
        )
        yield* events.publish(ToolsChanged, { server: mcpName }).pipe(Effect.ignore)
        return stored
      }

      // Start the callback server with custom redirectUri if configured
      yield* Effect.promise(() => McpOAuthCallback.ensureRunning(result.redirectUri))
      const callbackPromise = McpOAuthCallback.waitForCallback(result.oauthState, mcpName)
      onAuthorization?.(result.authorizationUrl)

      yield* Effect.tryPromise(() => open(result.authorizationUrl)).pipe(
        Effect.flatMap((subprocess) =>
          Effect.callback<void, Error>((resume) => {
            const timer = setTimeout(() => resume(Effect.void), 500)
            subprocess.on("error", (err) => {
              clearTimeout(timer)
              resume(Effect.fail(err))
            })
            subprocess.on("exit", (code) => {
              if (code !== null && code !== 0) {
                clearTimeout(timer)
                resume(Effect.fail(new Error(`Browser open failed with exit code ${code}`)))
              }
            })
          }),
        ),
        Effect.catch(() => {
          return events.publish(BrowserOpenFailed, { mcpName, url: result.authorizationUrl }).pipe(Effect.ignore)
        }),
      )

      const code = yield* Effect.promise(() => callbackPromise)

      const storedState = yield* auth.getOAuthState(mcpName)
      if (storedState !== result.oauthState) {
        yield* auth.clearOAuthState(mcpName)
        throw new Error("OAuth state mismatch - potential CSRF attack")
      }
      yield* auth.clearOAuthState(mcpName)
      return yield* finishAuth(mcpName, code)
    })

    const finishAuth = Effect.fn("MCP.finishAuth")(function* (mcpName: string, authorizationCode: string) {
      yield* requireMcpConfig(mcpName)
      const pending = pendingOAuthTransports.get(mcpName)
      if (!pending) throw new Error(`No pending OAuth flow for MCP server: ${mcpName}`)

      const error = yield* Effect.tryPromise({
        try: () => pending.transport.finishAuth(authorizationCode),
        catch: (error) => error,
      }).pipe(
        Effect.match({
          onFailure: (error) => (error instanceof Error ? error.message : String(error)),
          onSuccess: () => undefined,
        }),
      )

      if (error) return { status: "failed", error: `OAuth completion failed: ${error}` } satisfies Status

      yield* Effect.promise(() => pending.provider?.commit() ?? Promise.resolve())
      yield* auth.clearCodeVerifier(mcpName)
      pendingOAuthTransports.delete(mcpName)

      const mcpConfig = yield* requireMcpConfig(mcpName)

      const signedIn = yield* createAndStore(mcpName, { ...mcpConfig, enabled: true })
      yield* events.publish(ToolsChanged, { server: mcpName }).pipe(Effect.ignore)
      return signedIn
    })

    const removeAuth = Effect.fn("MCP.removeAuth")(function* (mcpName: string) {
      yield* auth.remove(mcpName)
      McpOAuthCallback.cancelPending(mcpName)
      pendingOAuthTransports.delete(mcpName)
    })

    const supportsOAuth = Effect.fn("MCP.supportsOAuth")(function* (mcpName: string) {
      const mcpConfig = yield* requireMcpConfig(mcpName)
      return mcpConfig.type === "remote" && mcpConfig.oauth !== false
    })

    const hasStoredTokens = Effect.fn("MCP.hasStoredTokens")(function* (mcpName: string) {
      const entry = yield* auth.get(mcpName)
      return !!entry?.tokens
    })

    const getAuthStatus = Effect.fn("MCP.getAuthStatus")(function* (mcpName: string) {
      const runtimeConfig = (yield* InstanceState.has(state))
        ? (yield* InstanceState.get(state)).config[mcpName]
        : undefined
      const mcpConfig = runtimeConfig ?? (yield* cfgSvc.get()).mcp?.[mcpName]
      if (!mcpConfig || !isMcpConfigured(mcpConfig) || mcpConfig.type !== "remote") return "not_authenticated"
      const entry = yield* auth.getForUrl(mcpName, mcpConfig.url)
      if (!entry?.tokens) return "not_authenticated"
      if (entry.tokens.expiresAt && entry.tokens.expiresAt < Date.now() / 1000) return "expired"
      return "authenticated"
    })

    return Service.of({
      status,
      snapshot,
      reviewSnapshotGeneration,
      clients,
      instructions,
      tools,
      cloudTools,
      readers,
      prompts,
      resources,
      resourceTemplates,
      add,
      remove,
      connect,
      disconnect,
      getPrompt,
      readResource,
      startAuth,
      authenticate,
      finishAuth,
      removeAuth,
      supportsOAuth,
      hasStoredTokens,
      getAuthStatus,
    })
  }),
)

export type AuthStatus = "authenticated" | "expired" | "not_authenticated"

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [CrossSpawnSpawner.node, McpAuth.node, EventV2Bridge.node, Config.node],
})

export * as MCP from "."
