import http from "node:http"
import { NodeHttpClient } from "@vectordevai/core/effect/platform-node"
import { Cause, Context, Effect, Exit, FileSystem, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientRequest, HttpIncomingMessage } from "effect/unstable/http"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { serviceUse } from "@vectordevai/core/effect/service-use"
import type { HostedAgent } from "@vectordevai/core/hosted-agent"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { Computer } from "@vectordevai/schema/computer"
import { isRecord } from "@/util/record"

export class ComputerError extends Schema.TaggedErrorClass<ComputerError>()("ComputerError", {
  code: Computer.ComputerErrorCode,
  message: Schema.String,
}) {}

export type Response<C extends Computer.BridgeCommandName> = (typeof Computer.BridgeCommands)[C]["response"]["Type"]
export type Options = { signal?: AbortSignal; backend?: "local" | "remote" }

export interface Interface {
  readonly request: <R extends Computer.BridgeRequest>(
    input: R,
    options?: Options,
  ) => Effect.Effect<Response<R["command"]>, ComputerError>
}

export class Service extends Context.Service<Service, Interface>()("@vector/ComputerTransport") {}
export const use = serviceUse(Service)

/** The helper's complete step budgets, including its final settle and capture, plus transport slack. */
export function actDeadline(steps: readonly Computer.Step[], settleMs: number) {
  return (
    steps.reduce(
      (total, step) =>
        total +
        (step.kind === "wait"
          ? step.ms
          : Computer.LIMITS.inputStepMs + (step.kind === "key" ? (step.holdMs ?? 0) * step.repeat : 0)),
      0,
    ) +
    settleMs +
    Computer.LIMITS.captureMs +
    Computer.LIMITS.actSlackMs
  )
}

const decodeRequest = Schema.decodeUnknownEffect(Computer.BridgeRequest)
const decodeFailure = Schema.decodeUnknownOption(Computer.BridgeFailure)
const decodeJson = Schema.decodeUnknownEffect(Schema.UnknownFromJsonString)

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient

    const post = Effect.fn("ComputerTransport.post")(function* <R extends Computer.BridgeRequest>(
      input: R,
      bridge: { url: string; token: string },
    ) {
      const body = JSON.stringify(input)
      if (Buffer.byteLength(body) > Computer.LIMITS.bridgeBodyBytes)
        return yield* new ComputerError({ code: "failed", message: "The computer request is too large." })
      // This labels only the already validated loopback IPC. Cleanup must still reach the desktop when Hands is off.
      const decision = Egress.decide({
        source: "computer-bridge",
        url: bridge.url,
        method: "POST",
        tool: "computer",
        bytes: Buffer.byteLength(body),
      })
      if (decision.decision !== "allow")
        return yield* new ComputerError({ code: "unavailable", message: "The local computer bridge is unavailable." })
      const response = yield* http
        .execute(
          HttpClientRequest.post(bridge.url).pipe(
            HttpClientRequest.setHeaders({
              authorization: `Bearer ${bridge.token}`,
              [Computer.BRIDGE.protocolHeader]: String(Computer.PROTOCOL),
            }),
            HttpClientRequest.bodyText(body, "application/json"),
          ),
        )
        .pipe(
          Effect.mapError(
            () => new ComputerError({ code: "unavailable", message: "The computer bridge is unavailable." }),
          ),
        )
      if (response.status === 404 || response.status === 401 || response.status === 426)
        return yield* new ComputerError({
          code: "unavailable",
          message: "The computer bridge is unavailable or incompatible.",
        })
      const text = yield* response.text.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, FileSystem.Size(Computer.LIMITS.bridgeResponseBytes)),
        Effect.mapError(
          () => new ComputerError({ code: "failed", message: "The computer bridge response could not be read." }),
        ),
      )
      if (Buffer.byteLength(text) > Computer.LIMITS.bridgeResponseBytes)
        return yield* new ComputerError({
          code: "frame_too_large",
          message: "The computer bridge response is too large.",
        })
      const value = yield* decodeJson(text).pipe(
        Effect.mapError(
          () => new ComputerError({ code: "failed", message: "The computer bridge returned an invalid response." }),
        ),
      )
      const failure = decodeFailure(value)
      if (Option.isSome(failure))
        return yield* new ComputerError({
          code: failure.value.code,
          message: Computer.clean(failure.value.error.replaceAll(bridge.token, "[redacted]"), 2000),
        })
      if (typeof value === "object" && value !== null && "ok" in value && value.ok === false)
        return yield* new ComputerError({ code: "failed", message: "The computer bridge refused the request." })
      if (response.status < 200 || response.status >= 300)
        return yield* new ComputerError({
          code: "failed",
          message: `The computer bridge refused the request (${response.status}).`,
        })
      // The command chooses both its request and response schema; the generic preserves that correlation for callers.
      return yield* Schema.decodeUnknownEffect(
        Computer.BridgeCommands[input.command].response as Schema.Decoder<Response<R["command"]>>,
      )(value).pipe(
        Effect.mapError(
          () => new ComputerError({ code: "failed", message: "The computer bridge returned an invalid response." }),
        ),
      )
    })

    const request: Interface["request"] = Effect.fn("ComputerTransport.request")(function* <
      R extends Computer.BridgeRequest,
    >(raw: R, options?: Options) {
      if (options?.backend === "remote")
        return yield* new ComputerError({
          code: "unavailable",
          message: "Remote computer use is not available in this build.",
        })
      const bridge = endpoint()
      if (!bridge)
        return yield* new ComputerError({ code: "unavailable", message: "The computer bridge is not available." })
      const input = (yield* decodeRequest(raw).pipe(
        Effect.mapError(() => new ComputerError({ code: "failed", message: "The computer request is invalid." })),
      )) as R

      const run = Effect.gen(function* () {
        while (true) {
          const result = yield* post(input, bridge)
          const pending = input.command === "awaitControl" && "result" in result && result.result === "pending"
          const busy = input.command === "acquire" && input.wait && "code" in result && result.code === "busy"
          if (!pending && !busy) return result
          // Desktop returns each long poll within 60 seconds. Do not disconnect a queued request between replies;
          // a disconnect means cancellation there. The delay also bounds retries from an immediately busy bridge.
          yield* Effect.sleep("100 millis")
        }
      })
      const ms =
        input.command === "act"
          ? actDeadline(input.steps, input.settleMs)
          : input.command === "handoff" || input.command === "awaitControl"
            ? undefined
            : input.command === "acquire" && input.wait
              ? 10 * 60_000
              : 30_000
      const timed =
        ms === undefined
          ? run
          : run.pipe(
              Effect.timeoutOrElse({
                duration: ms,
                orElse: () => new ComputerError({ code: "timeout", message: "The computer request timed out." }),
              }),
            )
      const cancellable = options?.signal
        ? Effect.suspend(() =>
            options.signal!.aborted
              ? new ComputerError({ code: "stopped", message: "The computer request was stopped." })
              : Effect.raceFirst(timed, aborted(options.signal!)),
          )
        : timed
      return yield* cancellable.pipe(
        Effect.onExit((exit) => {
          if (Exit.isSuccess(exit) || input.command === "cancel") return Effect.void
          if (!("lease" in input) && !(input.command === "acquire" && input.wait)) return Effect.void
          const error = Cause.findErrorOption(exit.cause)
          if (
            !Cause.hasInterrupts(exit.cause) &&
            !(Option.isSome(error) && (error.value.code === "timeout" || error.value.code === "stopped"))
          )
            return Effect.void
          // Cleanup has its own short budget and never uses the already-aborted caller signal or calls request().
          return post(
            {
              v: Computer.PROTOCOL,
              command: "cancel",
              rootSessionID: input.rootSessionID,
              sessionID: input.sessionID,
              directory: input.directory,
              ...("lease" in input ? { lease: input.lease } : {}),
            },
            bridge,
          ).pipe(
            Effect.interruptible,
            Effect.timeout("5 seconds"),
            Effect.catchCause(() => Effect.void),
            Effect.asVoid,
          )
        }),
      )
    })
    return Service.of({ request })
  }),
)

// Node's HTTP client has no hidden header/body deadline. Effect owns act/acquire deadlines and ctx.abort owns user waits.
const client = NodeHttpClient.layerNodeHttpNoAgent.pipe(Layer.provide(NodeHttpClient.layerAgentOptions({ timeout: 0 })))
export const node = LayerNode.make({ service: Service, layer: layer.pipe(Layer.provide(client)), deps: [] })

function endpoint() {
  const url = process.env[Computer.BRIDGE.urlEnv]
  const token = process.env[Computer.BRIDGE.tokenEnv]
  if (!url || !token) return undefined
  const parsed = URL.parse(url)
  if (
    !parsed ||
    parsed.protocol !== "http:" ||
    parsed.hostname !== Computer.BRIDGE.host ||
    !parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== "/"
  )
    return undefined
  return { url: `${parsed.origin}${Computer.BRIDGE.commandPath}`, token }
}

function aborted(signal: AbortSignal) {
  return Effect.callback<never, ComputerError>((resume) => {
    const stop = () =>
      resume(Effect.fail(new ComputerError({ code: "stopped", message: "The computer request was stopped." })))
    if (signal.aborted) return stop()
    signal.addEventListener("abort", stop, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", stop))
  })
}

// ── A cloud computer's daemon ─────────────────────────────────────────────────────────────────────────────────────

/** hostd's paths on its socket (packages/hosted-computer/src/hostd.ts). */
export type HostdPath = "/v1/computer" | "/v1/tool" | "/v1/git" | "/v1/status"
export type HostdAnswer = { readonly status: number; readonly body: unknown }

export class HostdError extends Error {
  constructor(
    readonly code: "unavailable" | "timeout" | "stopped",
    message: string,
  ) {
    super(message)
  }
}

/**
 * One request to hostd, the cloud computer's daemon (contract WP A54), over the Unix socket it gives the agent
 * (HostedAgent's `socket`, which only the agent's user can open): JSON in, the status and the JSON answer out. It stays
 * on this computer and carries no credential, so Vector Local decides it as this computer's bridge, as it decides the
 * desktop's. Failing to reach or read hostd, its deadline and `signal` reject with HostdError; hostd's own refusals
 * come back as answers.
 */
export function hostd(input: {
  readonly socket: string
  readonly method: "GET" | "POST"
  readonly path: HostdPath
  readonly body?: unknown
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  /** The tool the request is for, in Vector Local's log. */
  readonly tool?: string
}): Promise<HostdAnswer> {
  const text = input.body === undefined ? undefined : JSON.stringify(input.body)
  const bytes = text === undefined ? undefined : Buffer.byteLength(text)
  if (bytes !== undefined && bytes > Computer.LIMITS.bridgeBodyBytes)
    return Promise.reject(new HostdError("unavailable", "The cloud computer request is too large."))
  const decision = Egress.decide({
    source: "computer-bridge",
    url: `http://localhost${input.path}`,
    method: input.method,
    ...(input.tool ? { tool: input.tool } : {}),
    ...(bytes === undefined ? {} : { bytes }),
  })
  if (decision.decision !== "allow")
    return Promise.reject(new HostdError("unavailable", "The cloud computer's daemon is unavailable."))
  if (input.signal?.aborted) return Promise.reject(new HostdError("stopped", "The cloud computer request was stopped."))
  return new Promise<HostdAnswer>((resolve, reject) => {
    let settled = false
    const finish = (error: HostdError | undefined, answer?: HostdAnswer) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      input.signal?.removeEventListener("abort", stop)
      if (error || !answer) reject(error)
      else resolve(answer)
    }
    const request = http.request(
      {
        socketPath: input.socket,
        method: input.method,
        path: input.path,
        headers: {
          accept: "application/json",
          ...(bytes === undefined ? {} : { "content-type": "application/json", "content-length": String(bytes) }),
        },
      },
      (response) => {
        const chunks: Buffer[] = []
        let size = 0
        response.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size <= Computer.LIMITS.bridgeResponseBytes) return void chunks.push(chunk)
          finish(new HostdError("unavailable", "The cloud computer's answer is too large."))
          response.destroy()
        })
        response.on("end", () => {
          let body: unknown
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
          } catch {
            return finish(
              new HostdError("unavailable", "The cloud computer's daemon gave an answer Vector could not read."),
            )
          }
          finish(undefined, { status: response.statusCode ?? 0, body })
        })
        response.on("error", () => finish(new HostdError("unavailable", "The cloud computer's daemon is unavailable.")))
      },
    )
    const timer = setTimeout(() => {
      finish(new HostdError("timeout", "The cloud computer's daemon did not answer in time."))
      request.destroy()
    }, input.timeoutMs)
    const stop = () => {
      finish(new HostdError("stopped", "The cloud computer request was stopped."))
      request.destroy()
    }
    input.signal?.addEventListener("abort", stop, { once: true })
    request.on("error", () => finish(new HostdError("unavailable", "The cloud computer's daemon is unavailable.")))
    request.end(text)
  })
}

/** hostd's computer action format (packages/hosted-computer/src/actions.ts `PROTOCOL`). */
export const HOSTED_PROTOCOL = 1
/**
 * The local format's actions a cloud computer cannot do, and hostd's own words refusing them and `ui_N` references
 * (packages/hosted-computer/src/actions.ts `UNSUPPORTED` and `toStep`). They are refused here, before the socket.
 */
export const HOSTED_UNSUPPORTED: readonly Computer.ToolAction[] = ["list_apps", "open_app", "focus_window", "read_ui"]
export const HOSTED_UNSUPPORTED_MESSAGE =
  "A cloud computer has one screen and no app list; use screenshots and coordinates."
export const HOSTED_REF_MESSAGE = "Accessibility references are not available on a cloud computer; use coordinates."
// A batch is at most 10 steps of at most 30 seconds each (Computer.LIMITS); hostd answers within its own budgets.
const HOSTED_ACTION_MS = 6 * 60_000

/** Why hostd would refuse `input` as unsupported, in the order hostd reads its steps; nothing when it would not. */
export function hostedRefusal(input: Computer.ToolInput) {
  for (const step of input.actions?.length ? [...input.actions, input] : [input]) {
    if (HOSTED_UNSUPPORTED.includes(step.action)) return HOSTED_UNSUPPORTED_MESSAGE
    if (step.ref !== undefined) return HOSTED_REF_MESSAGE
  }
  return undefined
}

/**
 * One computer action on the cloud computer this engine runs on: `POST /v1/computer {v: 1, input}`, the same input as
 * the local tool's. hostd's answer (packages/hosted-computer/src/computer.ts `ActionResult`) comes back as it is, an
 * action it could not carry out included (`ok: false` with its code and message). It is for a cloud computer only
 * (HostedAgent); Hands, its flag and the desktop's bridge are untouched.
 */
export const hosted = Effect.fn("ComputerTransport.hosted")(function* (
  agent: Pick<HostedAgent.Info, "socket">,
  input: Computer.ToolInput,
  options?: { readonly signal?: AbortSignal; readonly format?: "jpeg" | "webp" },
) {
  const refused = hostedRefusal(input)
  if (refused) return yield* new ComputerError({ code: "unsupported_action", message: refused })
  const answer = yield* Effect.tryPromise({
    try: () =>
      hostd({
        socket: agent.socket,
        method: "POST",
        path: "/v1/computer",
        body: { v: HOSTED_PROTOCOL, input, ...(options?.format === "webp" ? { format: "webp" } : {}) },
        timeoutMs: HOSTED_ACTION_MS,
        tool: "computer",
        ...(options?.signal ? { signal: options.signal } : {}),
      }),
    catch: (error) =>
      error instanceof HostdError
        ? new ComputerError({ code: error.code, message: error.message })
        : new ComputerError({ code: "unavailable", message: "The cloud computer is unavailable." }),
  })
  // hostd answers an input it could not read, or an unknown version, with 400 and its reason.
  if ((answer.status === 200 || answer.status === 400) && isRecord(answer.body) && typeof answer.body.ok === "boolean")
    return answer.body
  return yield* new ComputerError({ code: "unavailable", message: "The cloud computer did not take the action." })
})

export * as ComputerTransport from "./transport"
