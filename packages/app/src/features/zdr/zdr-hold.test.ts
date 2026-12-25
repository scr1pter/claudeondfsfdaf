import { describe, expect, test } from "bun:test"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import { holdAll, holdOf, readPolicy } from "./zdr-hold"

// What decides whether the app itself may send a person's words out: only an answer that says off counts as off. The
// answers go through the real SDK client, whose reading of an error or a web page is part of what is tested.

const status = (enabled: boolean) => ({
  enabled,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
})
const page = () => new Response("<!doctype html>", { headers: { "content-type": "text/html" } })
const current = { backgroundSubagents: true, zeroDataRetention: true }

function engine(answers: Record<string, () => Response | Promise<Response>>) {
  const fetcher = async (request: Request) =>
    answers[new URL(request.url).pathname]?.() ?? Response.json({}, { status: 404 })
  return createVectorClient({ baseUrl: "http://127.0.0.1:9", fetch: fetcher as unknown as typeof fetch })
}

describe("readPolicy", () => {
  test("takes the engine's own answer", async () => {
    expect(await readPolicy(engine({ "/zdr": () => Response.json(status(true)) }))).toBe("on")
    expect(await readPolicy(engine({ "/zdr": () => Response.json(status(false)) }))).toBe("off")
  })

  test("an engine older than zero data retention is off, and says so by what it supports", async () => {
    for (const missing of [() => Response.json({}, { status: 404 }), page])
      expect(
        await readPolicy(
          engine({
            "/zdr": missing,
            "/experimental/capabilities": () => Response.json({ backgroundSubagents: false }),
          }),
        ),
      ).toBe("off")
  })

  test("a release from before the engine reported anything is off too, by its version", async () => {
    const release = (version: string) => engine({ "/global/health": () => Response.json({ healthy: true, version }) })
    expect(await readPolicy(release("1.99.98"))).toBe("off")
    // From then on it says what it has, so one that does not say it is not known.
    expect(await readPolicy(release("1.99.99"))).toBe("unknown")
    expect(await readPolicy(release("local"))).toBe("unknown")
  })

  test("an invited guest, refused the owner's route, takes it from the config it loads the app from", async () => {
    const guest = (zdr?: unknown) =>
      readPolicy(
        engine({
          "/zdr": () => Response.json({}, { status: 403 }),
          "/global/config": () => Response.json({ zdr }),
          "/experimental/capabilities": () => Response.json(current),
        }),
      )
    expect(await guest({ enabled: true, web: false })).toBe("on")
    expect(await guest({ enabled: false, web: false })).toBe("off")
    // An engine that says nothing there has not said it is off.
    expect(await guest()).toBe("unknown")
    expect(await guest({ enabled: "no" })).toBe("unknown")
  })

  test("a failure, a refusal, a web page or no answer is not known, never off", async () => {
    const answers: (() => Response)[] = [
      () => Response.json({}, { status: 500 }),
      () => Response.json({}, { status: 403 }),
      () => Response.json({ enabled: false }),
      () => new Response("not json", { headers: { "content-type": "application/json" } }),
      page,
      () => {
        throw new Error("offline")
      },
    ]
    for (const answer of answers) {
      expect(
        await readPolicy(engine({ "/zdr": answer, "/experimental/capabilities": () => Response.json(current) })),
      ).toBe("unknown")
      expect(await readPolicy(engine({ "/zdr": answer, "/experimental/capabilities": answer }))).toBe("unknown")
    }
    expect(await readPolicy(undefined)).toBe("unknown")
  })
})

test("a conversation that started under it stays held, and one not loaded yet is not known", () => {
  expect(holdOf("off", false)).toBeUndefined()
  expect(holdOf("off", true)).toBe("started")
  expect(holdOf("off", undefined)).toBe("unknown")
  expect(holdOf("unknown", false)).toBe("unknown")
  expect(holdOf("unknown", true)).toBe("started")
  for (const started of [true, false, undefined]) expect(holdOf("on", started)).toBe("on")
})

describe("holdAll", () => {
  const says = (enabled: boolean) => engine({ "/zdr": () => Response.json(status(enabled)) })

  test("one engine that says on, or cannot say, holds for all of them", async () => {
    const [off, on, silent] = [says(false), says(true), engine({ "/zdr": page })]
    expect(await holdAll(() => [off, off])).toBeUndefined()
    expect(await holdAll(() => [off, on])).toBe("on")
    expect(await holdAll(() => [silent, on])).toBe("on")
    expect(await holdAll(() => [off, silent])).toBe("unknown")
    // A server that has been taken out of the app cannot be asked.
    expect(await holdAll(() => [off, undefined])).toBe("unknown")
  })

  test("one that comes on screen while the first is asked is asked too", async () => {
    const strict = says(true)
    const shown = { engines: [] as ReturnType<typeof engine>[] }
    const first = engine({
      "/zdr": () => {
        shown.engines = [first, strict]
        return Response.json(status(false))
      },
    })
    shown.engines = [first]
    expect(await holdAll(() => shown.engines)).toBe("on")
  })
})
