import { describe, expect, test } from "bun:test"
import { QueryClient } from "@tanstack/solid-query"
import {
  FLAGS,
  NO_CAPABILITIES,
  capabilitiesChanged,
  engineCapabilitiesQuery,
  firstSteerNotice,
  parseCapabilities,
  predatesCapabilities,
  readEngineCapabilities,
  steerSupported,
} from "./engine-capabilities"

type Answer = { data?: unknown; error?: unknown; response?: { ok: boolean; status: number } }

function client(answer: Answer | (() => Promise<Answer>)) {
  const calls: unknown[] = []
  return {
    calls,
    client: {
      experimental: {
        capabilities: {
          get: (async (...args: unknown[]) => {
            calls.push(args)
            return typeof answer === "function" ? answer() : answer
          }) as never,
        },
      },
    },
  }
}

const ok = { ok: true, status: 200 }

describe("engine capabilities", () => {
  test("reads each flag as on only when the engine sent true", () => {
    const parsed = parseCapabilities({
      backgroundSubagents: true,
      sessionStop: true,
      vectorscopeSettings: true,
      vectorscopeRuns: true,
      vectorscopeReviewMemoryControls: true,
      taskPromote: "true",
      taskResume: 1,
      workflows: false,
      somethingNewer: true,
    })
    expect(parsed.backgroundSubagents).toBe(true)
    expect(parsed.sessionStop).toBe(true)
    expect(parsed.vectorscopeSettings).toBe(true)
    expect(parsed.vectorscopeRuns).toBe(true)
    expect(parsed.vectorscopeReviewMemoryControls).toBe(true)
    for (const value of [undefined, null, false, 1, "true", {}, []])
      expect(parseCapabilities({ vectorscopeReviewMemoryControls: value }).vectorscopeReviewMemoryControls).toBe(false)
    expect(
      parseCapabilities({ vectorscopeRuns: true, vectorscopeSettings: true }).vectorscopeReviewMemoryControls,
    ).toBe(false)
    // An engine that reports memory controls but not their use in reviews is one whose reviews read no memory.
    expect(parseCapabilities({ vectorscopeReviewMemoryContext: true }).vectorscopeReviewMemoryContext).toBe(true)
    for (const value of [undefined, null, false, 1, "true", {}, []])
      expect(parseCapabilities({ vectorscopeReviewMemoryContext: value }).vectorscopeReviewMemoryContext).toBe(false)
    expect(parsed.vectorscopeReviewMemoryContext).toBe(false)
    // SF-10b: the desktop's fix actions appear only on an engine that sent exactly true (SF-10a's routes exist).
    expect(parseCapabilities({ vectorscopeLocalFixes: true }).vectorscopeLocalFixes).toBe(true)
    for (const value of [undefined, null, false, 1, "true", {}, []])
      expect(parseCapabilities({ vectorscopeLocalFixes: value }).vectorscopeLocalFixes).toBe(false)
    expect(
      parseCapabilities({ vectorscopeRuns: true, vectorscopeReviewMemoryControls: true }).vectorscopeLocalFixes,
    ).toBe(false)
    expect(FLAGS).toContain("vectorscopeLocalFixes")
    expect(NO_CAPABILITIES.vectorscopeLocalFixes).toBe(false)
    expect(parseCapabilities({ vectorscopeRuns: "true" }).vectorscopeRuns).toBe(false)
    expect(parseCapabilities({ vectorscopeSettings: true }).vectorscopeRuns).toBe(false)
    expect(parsed.taskPromote).toBe(false)
    expect(parsed.taskResume).toBe(false)
    expect(parsed.workflows).toBe(false)
    expect(parsed.backgroundShells).toBe(false)
    expect(Object.keys(parsed).sort()).toEqual([...FLAGS].sort())
  })

  test("reads code review after each task as on only for true", () => {
    expect(parseCapabilities({ codeReviewAfterTask: true }).codeReviewAfterTask).toBe(true)
    for (const value of [undefined, null, false, 1, "true", {}, []])
      expect(parseCapabilities({ codeReviewAfterTask: value }).codeReviewAfterTask).toBe(false)
    expect(NO_CAPABILITIES.codeReviewAfterTask).toBe(false)
  })

  test("reads zero data retention as offered only for true, so an older engine hides its settings tab", () => {
    expect(parseCapabilities({ zeroDataRetention: true }).zeroDataRetention).toBe(true)
    for (const value of [undefined, null, false, 1, "true", {}, []])
      expect(parseCapabilities({ zeroDataRetention: value }).zeroDataRetention).toBe(false)
    expect(FLAGS).toContain("zeroDataRetention")
    expect(NO_CAPABILITIES.zeroDataRetention).toBe(false)
  })

  test("HTML, text, arrays and garbage read as every flag off", () => {
    for (const data of ["<!doctype html><html></html>", "ok", 42, null, undefined, [true], true])
      expect(parseCapabilities(data)).toEqual(NO_CAPABILITIES)
    expect(Object.values(NO_CAPABILITIES).every((value) => value === false)).toBe(true)
  })

  test("an engine without the route or an HTML page reads as unsupported", async () => {
    expect(
      await readEngineCapabilities(client({ error: "Not Found", response: { ok: false, status: 404 } }).client),
    ).toEqual(NO_CAPABILITIES)
    expect(await readEngineCapabilities(client({ data: "<html>Vector</html>", response: ok }).client)).toEqual(
      NO_CAPABILITIES,
    )
    // The SDK throws this for a text/html answer before any body is read.
    for (const cause of [undefined, { status: 200 }, { status: 404 }])
      expect(await readEngineCapabilities(page(cause).client)).toEqual(NO_CAPABILITIES)
  })

  const page = (cause: unknown) =>
    client(() =>
      Promise.reject(
        new Error("Request is not supported by this version of Vector Server (Server responded with text/html)", {
          cause,
        }),
      ),
    )

  test("an error status is no answer about the engine, and it is asked again", async () => {
    const failed = { ...NO_CAPABILITIES, failed: true as const }
    for (const status of [500, 502, 503, 401, 403, 429])
      expect(await readEngineCapabilities(client({ error: {}, response: { ok: false, status } }).client)).toEqual(
        failed,
      )
    expect(await readEngineCapabilities(page({ status: 502 }).client)).toEqual(failed)

    const query = engineCapabilitiesQuery("server-a" as never, client({ data: {}, response: ok }).client)
    const again = (status: string, data?: object) =>
      (query.refetchInterval as (query: unknown) => number | false)({ state: { status, data } })
    expect([again("error"), again("success", failed)]).toEqual([10_000, 10_000])
    expect([again("success", NO_CAPABILITIES), again("pending")]).toEqual([false, false])
  })

  test("reads a current engine's flags without throwing on errors", async () => {
    const reader = client({ data: { backgroundSubagents: true, sessionStop: true, taskResume: true }, response: ok })
    const flags = await readEngineCapabilities(reader.client)
    expect(flags.sessionStop).toBe(true)
    expect(flags.taskResume).toBe(true)
    expect(flags.taskPromote).toBe(false)
    // One request, which never throws on an error status.
    expect(reader.calls).toHaveLength(1)
    expect((reader.calls[0] as [unknown, { throwOnError: boolean }])[1].throwOnError).toBe(false)
  })

  test("a failure with no answer throws, so the query retries instead of hiding features", async () => {
    const offline = client({ error: new TypeError("Failed to fetch"), response: undefined })
    await expect(readEngineCapabilities(offline.client)).rejects.toThrow("Failed to fetch")
    const refused = client(() => Promise.reject(new TypeError("NetworkError")))
    await expect(readEngineCapabilities(refused.client)).rejects.toThrow("NetworkError")
  })

  test("only an engine's own flags count as answered, so a flag that reads off may only be unread", async () => {
    const answered = async (answer: Answer) => (await readEngineCapabilities(client(answer).client)).answered
    expect(await answered({ data: { backgroundSubagents: false }, response: ok })).toBe(true)
    expect(await answered({ data: { status: "ok" }, response: ok })).toBeUndefined()
    expect(await answered({ data: "<html>Vector</html>", response: ok })).toBeUndefined()
    for (const status of [401, 404, 500])
      expect(await answered({ error: {}, response: { ok: false, status } })).toBeUndefined()
  })

  test("an engine that takes the request and never answers it reads as unanswered at the deadline", async () => {
    const deadline = AbortSignal.timeout(20)
    const silent = {
      experimental: {
        capabilities: {
          get: ((_: unknown, options: { signal: AbortSignal }) =>
            new Promise((_, reject) =>
              options.signal.addEventListener("abort", () => reject(options.signal.reason)),
            )) as never,
        },
      },
    }
    // With the signal the query gives, which only ends when the query is cancelled.
    expect(await readEngineCapabilities(silent, new AbortController().signal, deadline)).toEqual({
      ...NO_CAPABILITIES,
      failed: true,
    })

    const cancelled = AbortSignal.abort(new Error("cancelled"))
    const listening = {
      experimental: { capabilities: { get: (async () => ({ error: cancelled.reason })) as never } },
    }
    await expect(readEngineCapabilities(listening, cancelled)).rejects.toThrow("cancelled")
  })

  test("the query is cached per server and never goes stale on its own", () => {
    const query = engineCapabilitiesQuery("server-a" as never, client({ data: {}, response: ok }).client)
    expect([...query.queryKey]).toEqual(["server-a", "capabilities"])
    expect(query.staleTime).toBe(Infinity)
  })

  // Settings → Agents → Workflows writes permission.workflow, and the save reloads the engine: the flag follows it.
  test("a settings reload or a reconnect reads the flags again; the first connection and other events do not", () => {
    expect(capabilitiesChanged("global.disposed", false)).toBe(true)
    expect(capabilitiesChanged("server.instance.disposed", false)).toBe(true)
    expect(capabilitiesChanged("server.connected", true)).toBe(true)
    expect(capabilitiesChanged("server.connected", false)).toBe(false)
    for (const type of ["session.updated", "message.part.updated", "session.status"])
      expect(capabilitiesChanged(type, true)).toBe(false)
  })

  test("the workflows flag follows a config save that turned workflows off", async () => {
    let workflows = true
    const engine = client(async () => ({ data: { workflows, backgroundSubagents: true }, response: ok }))
    const queries = new QueryClient()
    const query = engineCapabilitiesQuery("server-a" as never, engine.client)
    expect((await queries.fetchQuery(query)).workflows).toBe(true)
    // The save wrote permission.workflow: deny; the engine reloads and says so on its next answer.
    workflows = false
    expect((await queries.fetchQuery(query)).workflows).toBe(true)
    if (capabilitiesChanged("global.disposed", true)) await queries.refetchQueries({ queryKey: query.queryKey })
    expect(queries.getQueryData<{ workflows: boolean }>(query.queryKey)?.workflows).toBe(false)
  })
})

describe("predatesCapabilities", () => {
  test("only a known release from before the route has none of what it reports", () => {
    for (const version of ["1.0.0", "1.99.2", "v1.99.98"]) expect(predatesCapabilities(version)).toBe(true)
    for (const version of ["1.99.99", "1.99.100", "2.0.0", "local", "", undefined])
      expect(predatesCapabilities(version)).toBe(false)
  })
})

describe("steerSupported", () => {
  test("engines from 1.99.100 steer", () => {
    for (const version of ["1.99.100", "1.99.113", "1.100.0", "2.0.0", "v1.99.101", "1.99.100-beta.1"])
      expect(steerSupported(version)).toBe(true)
  })

  test("engines before 1.99.100 queue", () => {
    for (const version of ["1.99.99", "1.99.0", "1.98.200", "0.9.0", "v1.99.12"])
      expect(steerSupported(version)).toBe(false)
  })

  test("an unknown or unreadable version steers", () => {
    for (const version of [undefined, "", "dev", "local", "unknown"]) expect(steerSupported(version)).toBe(true)
  })

  test("the older-engine notice shows once per server", () => {
    expect(firstSteerNotice("server-notice")).toBe(true)
    expect(firstSteerNotice("server-notice")).toBe(false)
    expect(firstSteerNotice("server-other")).toBe(true)
  })
})
