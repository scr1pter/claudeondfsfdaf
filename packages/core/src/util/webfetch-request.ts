export * as WebFetchRequest from "./webfetch-request"

import { Clock, Duration, Effect, Exit, Scope } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse, UrlParams } from "effect/unstable/http"
import type { LookupAddress, LookupAllOptions, LookupOneOptions, LookupOptions } from "node:dns"
import { lookup } from "node:dns/promises"
import http from "node:http"
import https from "node:https"
import { isIP, type LookupFunction } from "node:net"
import { Readable } from "node:stream"
import { InstallationVersion } from "../installation/version"

export const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Vector/${InstallationVersion}`
export const maxRedirects = 5

export interface Options {
  readonly authorize: (url: string) => Effect.Effect<void, unknown>
  /**
   * Runs when a destination is on the user's own machine or network (loopback, private, link-local or CGNAT
   * addresses). Without it such a destination is refused: a model's fetch asks the user here, a fetch the user
   * configured themselves allows it.
   */
  readonly authorizePrivate?: (url: string) => Effect.Effect<void, unknown>
  /** Resolves each destination's name. Without it the system resolver does; tests pass the fake web's. */
  readonly resolver?: DestinationResolver
  /** The User-Agent sent first, in place of `userAgent`. A challenge page still gets one retry as `Vector/<version>`. */
  readonly userAgent?: string
}

export type Destination = {
  readonly url: URL
  readonly hostname: string
  readonly port: number
  readonly addresses: readonly string[]
  readonly private: boolean
}

export type DestinationResolver = (hostname: string) => Promise<readonly LookupAddress[]>

/** Follow a bounded redirect chain only after authorizing every concrete destination. */
export const execute = (
  httpClient: HttpClient.HttpClient,
  request: HttpClientRequest.HttpClientRequest,
  options?: Options,
) =>
  Effect.gen(function* () {
    const client = HttpClient.withScope(httpClient)

    const send = Effect.fnUntraced(function* (
      request: HttpClientRequest.HttpClientRequest,
      agent: string,
      addresses: readonly string[],
    ) {
      const scope = yield* Scope.make()
      yield* Effect.addFinalizer((exit) => Scope.close(scope, exit))
      const response = yield* client
        .execute(HttpClientRequest.setHeader(request, "User-Agent", agent))
        .pipe(
          Effect.provideService(Scope.Scope, scope),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
          Effect.provideService(FetchHttpClient.Fetch, pinnedFetch(addresses)),
        )
      return { response, scope }
    })

    const attempt = Effect.fnUntraced(function* (
      request: HttpClientRequest.HttpClientRequest,
      addresses: readonly string[],
    ) {
      const first = yield* send(request, options?.userAgent ?? userAgent, addresses)
      if (first.response.status !== 403 || first.response.headers["cf-mitigated"]?.toLowerCase() !== "challenge")
        return first
      // Abort the challenge body before retrying, including bodies that never finish.
      yield* Scope.close(first.scope, Exit.void)
      return yield* send(request, `Vector/${InstallationVersion}`, addresses)
    })

    const follow = Effect.fnUntraced(function* (
      request: HttpClientRequest.HttpClientRequest,
      redirects: number,
    ): Effect.fn.Return<HttpClientResponse.HttpClientResponse, unknown, Scope.Scope> {
      const destination = yield* parseDestination(request.url)
      if (options) yield* options.authorize(request.url)
      const resolved = yield* resolveDestination(destination, options?.resolver)
      if (resolved.private) {
        if (!options?.authorizePrivate) return yield* Effect.fail(privateDestinationError())
        yield* options.authorizePrivate(request.url)
      }
      const current = yield* attempt(request, resolved.addresses)
      const location = current.response.headers.location
      if (![301, 302, 303, 307, 308].includes(current.response.status) || !location)
        return yield* HttpClientResponse.filterStatusOk(current.response)
      yield* Scope.close(current.scope, Exit.void)
      if (redirects >= maxRedirects)
        return yield* Effect.fail(new Error(`Too many redirects (maximum ${maxRedirects})`))
      const next = yield* Effect.try({
        try: () => new URL(location, destination),
        catch: (cause) => new Error("Invalid redirect URL", { cause }),
      })
      // Set as a string with no separate parameters, so the next hop is decided by its whole address, query included.
      // A URL object would move the query into the request's parameters, out of `request.url`.
      return yield* follow(
        HttpClientRequest.setUrl(HttpClientRequest.setUrlParams(request, UrlParams.empty), next.toString()),
        redirects + 1,
      )
    })

    return yield* follow(request, 0)
  })

/**
 * A fetch's time limit that stands still while `pause` runs. Wrap the asks in authorize and authorizePrivate with
 * `pause`: the time a person takes to answer is theirs, so only the network's own time counts. Each run of `limit`
 * starts the clock again.
 */
export function timer(duration: Duration.Input) {
  const total = Duration.toMillis(Duration.fromInputUnsafe(duration))
  // The time used so far, when the current stretch started (none while a pause runs), and how many pauses run.
  const state = { used: 0, since: undefined as number | undefined, pauses: 0 }
  const expired: Effect.Effect<void> = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const left = total - state.used - (state.since === undefined ? 0 : now - state.since)
    if (left <= 0) return
    yield* Effect.sleep(left)
    return yield* expired
  })
  return {
    /** Runs the fetch within the limit; `orElse` is what running out gives. */
    limit:
      <A2, E2, R2>(orElse: () => Effect.Effect<A2, E2, R2>) =>
      <A, E, R>(self: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          state.used = 0
          state.pauses = 0
          state.since = yield* Clock.currentTimeMillis
          return yield* Effect.raceFirst(self, expired.pipe(Effect.andThen(orElse)))
        }),
    /** Runs an ask with the clock stopped. */
    pause: <A, E, R>(ask: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          if (state.pauses++ > 0 || state.since === undefined) return
          state.used += now - state.since
          state.since = undefined
        }),
        () => ask,
        () =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis
            state.pauses -= 1
            if (state.pauses === 0) state.since = now
          }),
      ),
  }
}

export const resolvePublicDestination = (input: string | URL, resolver?: DestinationResolver) =>
  resolveDestination(input, resolver).pipe(
    Effect.flatMap((destination) =>
      destination.private ? Effect.fail(privateDestinationError()) : Effect.succeed(destination),
    ),
  )

/** Resolves a destination once, so the addresses that were checked are the ones connected to. */
export const resolveDestination = (
  input: string | URL,
  resolver: DestinationResolver = (hostname) => lookup(hostname, { all: true, verbatim: true }),
) =>
  Effect.gen(function* () {
    const url = yield* parseDestination(input)
    const hostname = normalizedHostname(url)
    const addresses = isIP(hostname)
      ? [hostname]
      : yield* Effect.tryPromise({
          try: () => resolver(hostname),
          catch: (cause) => new Error(`Unable to resolve ${hostname}`, { cause }),
        }).pipe(Effect.map((records) => records.map((record) => record.address)))
    if (addresses.length === 0) return yield* Effect.fail(new Error(`Unable to resolve ${hostname}`))
    return {
      url,
      hostname,
      port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
      addresses,
      private: hostname === "localhost" || hostname.endsWith(".localhost") || addresses.some(isPrivateAddress),
    } satisfies Destination
  })

const parseDestination = (input: string | URL) =>
  Effect.gen(function* () {
    const url = yield* Effect.try({
      try: () => (input instanceof URL ? input : new URL(input)),
      catch: (cause) => new Error("Invalid URL", { cause }),
    })
    if (url.protocol !== "http:" && url.protocol !== "https:")
      return yield* Effect.fail(new Error("URL must use http:// or https://"))
    if (url.username || url.password) return yield* Effect.fail(new Error("URL credentials are not allowed"))
    if (!normalizedHostname(url)) return yield* Effect.fail(new Error("Invalid URL"))
    return url
  })

function privateDestinationError() {
  return new Error("Private network destinations are not allowed")
}

function normalizedHostname(url: URL) {
  return url.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase()
}

export function isPrivateAddress(input: string) {
  const address = input.replace(/^\[|\]$/g, "").split("%", 1)[0] ?? ""
  if (isIP(address) === 4) return isPrivateIpv4(address)
  if (isIP(address) !== 6) return true
  const groups = ipv6Groups(address)
  if (!groups) return true
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return isPrivateIpv4(`${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0))
    return isPrivateIpv4(`${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`)
  if (groups[0] === 0x2002)
    return isPrivateIpv4(`${groups[1] >> 8}.${groups[1] & 0xff}.${groups[2] >> 8}.${groups[2] & 0xff}`)
  if ((groups[0] & 0xe000) !== 0x2000) return true
  if (groups[0] === 0x2001 && (groups[1] <= 0x01ff || groups[1] === 0x0db8)) return true
  if (groups[0] === 0x3fff && groups[1] <= 0x0fff) return true
  return groups[0] === 0x5f00
}

function isPrivateIpv4(address: string) {
  const octets = address.split(".").map(Number)
  const [a = -1, b = -1] = octets
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return true
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) ||
    a >= 224
  )
}

function ipv6Groups(address: string) {
  const halves = address.toLowerCase().split("::")
  if (halves.length > 2) return
  const parse = (part: string) => {
    if (!part) return []
    const pieces = part.split(":")
    const last = pieces.at(-1)
    if (!last?.includes(".")) return pieces.map((piece) => Number.parseInt(piece, 16))
    const octets = last.split(".").map(Number)
    if (octets.length !== 4) return []
    return [
      ...pieces.slice(0, -1).map((piece) => Number.parseInt(piece, 16)),
      octets[0]! * 256 + octets[1]!,
      octets[2]! * 256 + octets[3]!,
    ]
  }
  const left = parse(halves[0] ?? "")
  const right = parse(halves[1] ?? "")
  const missing = 8 - left.length - right.length
  const groups = halves.length === 1 ? left : [...left, ...Array.from({ length: missing }, () => 0), ...right]
  if (groups.length !== 8 || groups.some((group) => !Number.isInteger(group) || group < 0 || group > 0xffff)) return
  return groups
}

function pinnedLookup(addresses: readonly string[]): LookupFunction {
  const records = addresses.map((address): LookupAddress => ({ address, family: isIP(address) as 4 | 6 }))
  function resolve(
    hostname: string,
    options: LookupOneOptions,
    callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void,
  ): void
  function resolve(
    hostname: string,
    options: LookupAllOptions,
    callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  ): void
  function resolve(
    _hostname: string,
    options: LookupOptions,
    callback:
      | ((error: NodeJS.ErrnoException | null, address: string, family: number) => void)
      | ((error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void),
  ) {
    if (options.all) {
      const complete = callback as (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void
      complete(null, records)
      return
    }
    const record = records[0]!
    const complete = callback as (error: NodeJS.ErrnoException | null, address: string, family: number) => void
    complete(null, record.address, record.family)
  }
  return resolve as unknown as LookupFunction
}

export function pinnedFetch(addresses: readonly string[]): typeof globalThis.fetch {
  const fetch = ((input, init) =>
    new Promise((resolve, reject) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url)
      const request = (url.protocol === "https:" ? https : http).request(
        url,
        {
          method: init?.method,
          headers: Object.fromEntries(new Headers(init?.headers).entries()),
          signal: init?.signal ?? undefined,
          lookup: pinnedLookup(addresses),
        },
        (incoming) => {
          const headers = new Headers()
          for (let index = 0; index < incoming.rawHeaders.length; index += 2)
            headers.append(incoming.rawHeaders[index]!, incoming.rawHeaders[index + 1]!)
          const body =
            init?.method === "HEAD" || [204, 205, 304].includes(incoming.statusCode ?? 0)
              ? null
              : (Readable.toWeb(incoming) as unknown as ReadableStream)
          resolve(
            new Response(body, {
              status: incoming.statusCode,
              statusText: incoming.statusMessage,
              headers,
            }),
          )
        },
      )
      request.on("error", reject)
      if (init?.body) {
        request.destroy(new Error("WebFetch requests cannot contain a body"))
        return
      }
      request.end()
    })) as typeof globalThis.fetch
  // Bun's fetch has preconnect; Node's has none, and its types say so where this is checked without Bun's.
  ;(fetch as { preconnect?: unknown }).preconnect = (globalThis.fetch as { preconnect?: unknown }).preconnect
  return fetch
}
