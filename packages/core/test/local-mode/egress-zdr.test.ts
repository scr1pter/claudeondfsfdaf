import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import path from "node:path"
import workerThreads from "node:worker_threads"
import { Schema } from "effect"
import { LocalMode } from "@vectordevai/schema/local-mode"
import { EgressAttribution } from "../../src/local-mode/attribution"
import { Egress } from "../../src/local-mode/egress"
import { EgressLine } from "../../src/local-mode/line"
import { EgressGuard } from "../../src/local-mode/guard"
import { EgressLogStore } from "../../src/local-mode/log-store"
import { LocalPolicy } from "../../src/local-mode/policy"
import { LocalSources } from "../../src/local-mode/sources"
import { FakeWeb } from "../lib/fake-web"
import { tmpdir } from "../fixture/tmpdir"

// The network log while zero data retention is on: one line for every request Vector decides and for every connection
// no part of Vector labelled, with what zero data retention said, whether or not Vector Local is on too; and none while
// both are off.

// A documentation address (TEST-NET-2): never routed.
const OUTSIDE = "198.51.100.7"

const web = FakeWeb.start({
  sites: {
    page: {
      "/": { body: "page" },
      "/out": FakeWeb.redirect(302, (site) => site.url("other", "/landed?token=secret")),
    },
    other: { "/landed": { body: "landed" } },
  },
})
const viaWeb = { proxy: web.origin }
const ZDR = { enabled: true, web: false }
const OFF = { enabled: false, web: false }
const AGREED: LocalMode.EventZdr = {
  decision: "allow",
  rule: "agreement",
  reason: "Your agreement with Anthropic covers this.",
  agreement: "Anthropic",
}

const state: { handle?: EgressGuard.Handle } = {}
// Other test files share this process and its log, so it starts empty here.
beforeAll(() => Egress.erase())
beforeAll(() => {
  state.handle = Egress.backstop()
  Egress.configure(LocalPolicy.OFF)
  Egress.configureZdr(OFF)
})
afterEach(async () => {
  Egress.configure(LocalPolicy.OFF)
  Egress.configureZdr(OFF)
  await Egress.erase()
})
afterAll(async () => {
  state.handle?.uninstall()
  await web.close()
})

describe("what is logged", () => {
  test("nothing while Vector Local and zero data retention are both off", async () => {
    expect(Egress.recording()).toBe(false)
    expect(Egress.decide({ source: "share", url: "https://vectordev.ai/api/share" }).event).toBeUndefined()
    expect(await (await Egress.fetch("webfetch", web.url("page", "/"), viaWeb)).text()).toBe("page")
    expect(await (await fetch(web.url("page", "/"), viaWeb)).text()).toBe("page")
    Egress.refused({ source: "share", url: "https://vectordev.ai/" }, { reason: "Never logged." })
    expect(Egress.events()).toEqual([])
  })

  // Each kind of request Vector makes, by the one name every call site of it uses.
  test.each(LocalSources.SOURCES.map((source) => [source.id, source] as const))("a row for %s", (_id, source) => {
    Egress.configureZdr(ZDR)
    const host = source.hosts[0]?.replaceAll("*", "eu") ?? "service.example.com"
    const decided = Egress.decide({
      source: source.id,
      url: `https://${host}/private/path?token=secret`,
      method: "post",
    })
    expect(decided.decision).toBe("allow")
    expect(Egress.events()).toEqual([decided.event!])
    expect(decided.event).toMatchObject({
      source: source.id,
      purpose: source.purpose,
      origin: `https://${host}`,
      method: "POST",
      decision: "allow",
      rule: "zero-data-retention",
      settings: ["zdr"],
      zdr: {
        decision: "allow",
        rule:
          source.purpose === "unknown"
            ? "unlabelled"
            : source.purpose === "inference"
              ? "unchecked"
              : "not-a-model-call",
      },
    })
    expect(JSON.stringify(decided.event)).not.toContain("secret")
    expect(JSON.stringify(decided.event)).not.toContain("private/path")
  })

  test("a model call names its provider, its agreement, its agent and its session", async () => {
    Egress.configureZdr(ZDR)
    await EgressAttribution.run({ sessionID: "ses_title", rootID: "ses_root", agent: "title" }, () =>
      Egress.fetch("cloud-inference", web.url("page", "/"), {
        ...viaWeb,
        method: "POST",
        body: "prompt",
        zdr: AGREED,
        provider: "Anthropic",
      }),
    )
    expect(Egress.events()).toMatchObject([
      {
        source: "cloud-inference",
        purpose: "inference",
        origin: new URL(web.url("page", "/")).origin,
        bytes_out: 6,
        decision: "allow",
        rule: "zero-data-retention",
        reason: "Your agreement with Anthropic covers this.",
        session_id: "ses_title",
        root_session_id: "ses_root",
        agent: "title",
        provider: "Anthropic",
        zdr: AGREED,
        settings: ["zdr"],
      },
    ])
  })

  test("a model call to a server on this computer says so, and one that skipped the check says that", () => {
    Egress.configureZdr(ZDR)
    Egress.decide({ source: "local-inference", url: "http://127.0.0.1:11434/v1" })
    Egress.decide({ source: "cloud-inference", url: "https://api.example.com/v1" })
    expect(Egress.events().map((event) => event.zdr?.rule)).toEqual(["this-computer", "unchecked"])
  })

  test("agents' web requests and remote MCP servers name the switch that lets them go", () => {
    Egress.configureZdr({ enabled: true, web: true })
    Egress.decide({ source: "webfetch", url: "https://example.com/" })
    Egress.decide({ source: "mcp-remote", url: "https://mcp.example.com/" })
    Egress.decide({ source: "updates", url: "https://vectordev.ai/" })
    expect(Egress.events().map((event) => event.zdr?.rule)).toEqual(["web-allowed", "web-allowed", "not-a-model-call"])
  })

  test("a refusal zero data retention made before anything was sent, with or without an address", () => {
    Egress.configureZdr(ZDR)
    EgressAttribution.run({ sessionID: "ses_refused" }, () =>
      Egress.refused(
        { source: "cloud-inference", url: "https://api.example.com/v1/messages", method: "POST", provider: "Example" },
        { reason: "This model requires 30-day data retention.", refusal: "retention-required-model" },
      ),
    )
    Egress.refused({ source: "cloud-inference" }, { reason: "Vector can't tell where it sends its requests." })
    expect(Egress.events()).toMatchObject([
      {
        origin: "https://api.example.com",
        decision: "block",
        rule: "zero-data-retention",
        reason: "This model requires 30-day data retention.",
        session_id: "ses_refused",
        provider: "Example",
        zdr: { decision: "block", rule: "refused", refusal: "retention-required-model" },
      },
      { origin: "unknown", decision: "block", zdr: { rule: "refused" } },
    ])
    expect(Egress.events({ blocked: true })).toHaveLength(2)
  })

  test("never tells the person Vector Local blocked something, and leaves Vector Local's counters alone", () => {
    Egress.configureZdr(ZDR)
    const told: LocalMode.Event[] = []
    const stop = Egress.notices((event) => told.push(event))
    Egress.refused({ source: "webfetch", url: "https://example.com/" }, { reason: "The web is off." })
    Egress.decide({ source: "webfetch", url: "https://example.com/" })
    stop()
    expect(told).toEqual([])
    expect(Egress.summary()).toMatchObject({ requests: 0, pages: 0, blocked: {} })
  })
})

describe("no request goes without a row", () => {
  const target = `http://${OUTSIDE}:9`
  const listed = () => Egress.events().filter((event) => event.origin.includes(OUTSIDE))

  test("a request no call site labelled is listed with the code that made it, and still goes", async () => {
    Egress.configureZdr(ZDR)
    const address = web.url("page", "/")
    expect(await (await fetch(address, viaWeb)).text()).toBe("page")
    expect(Egress.events()).toMatchObject([
      {
        source: "unlabelled",
        origin: new URL(address).origin,
        decision: "allow",
        rule: "zero-data-retention",
        zdr: { rule: "unlabelled" },
        settings: ["zdr"],
      },
    ])
    expect(Egress.events()[0]?.frame).toContain("egress-zdr.test")
  })

  test("every address a redirect leads to is listed, labelled or not", async () => {
    Egress.configureZdr(ZDR)
    const origins = [new URL(web.url("page", "/")).origin, new URL(web.url("other", "/")).origin]
    expect(await (await fetch(web.url("page", "/out"), viaWeb)).text()).toBe("landed")
    expect(Egress.events().map((event) => event.origin)).toEqual(origins)
    await Egress.erase()
    const answer = await Egress.fetch("webfetch", web.url("page", "/out"), viaWeb)
    expect(await answer.text()).toBe("landed")
    expect(Egress.events().map((event) => [event.source, event.origin])).toEqual(
      origins.map((origin) => ["webfetch", origin]),
    )
    expect(JSON.stringify(Egress.events())).not.toContain("token")
  })

  // Nothing answers at a documentation address, so each connection is given up as soon as it is made.
  test.each([
    ["fetch", () => void fetch(target, { signal: AbortSignal.timeout(50) }).catch(() => undefined)],
    ["a WebSocket", () => new WebSocket(target.replace("http", "ws")).close()],
    [
      "a raw socket",
      () =>
        void net
          .connect({ host: OUTSIDE, port: 9 })
          .on("error", () => undefined)
          .destroy(),
    ],
    [
      "a node:http request",
      () => {
        const request = http.request(target)
        request.on("error", () => undefined)
        request.end()
        request.destroy()
      },
    ],
    [
      "Bun.connect",
      () =>
        void Bun.connect({
          hostname: OUTSIDE,
          port: 9,
          socket: { data() {}, open: (socket) => void socket.end() },
        }).catch(() => undefined),
    ],
  ])("%s", async (_name, connect) => {
    Egress.configureZdr(ZDR)
    connect()
    await Bun.sleep(1)
    expect(listed()).toMatchObject([{ source: "unlabelled", decision: "allow", zdr: { rule: "unlabelled" } }])
  })

  test("the proxy environment is left as it was, since nothing is held to Vector Local's rules", async () => {
    const saved = process.env.NO_PROXY
    process.env.HTTP_PROXY = "http://127.0.0.1:9"
    process.env.NO_PROXY = "example.com"
    Egress.configureZdr(ZDR)
    await fetch("http://192.168.255.254:9/", { proxy: web.origin }).catch(() => undefined)
    const kept = process.env.NO_PROXY
    process.env.HTTP_PROXY = ""
    process.env.NO_PROXY = saved ?? ""
    expect(kept).toBe("example.com")
  })

  test("a Worker lists what it sends too, and hears zero data retention turned on later", async () => {
    await using dir = await tmpdir()
    const source = JSON.stringify(path.join(import.meta.dir, "../../src/local-mode/egress.ts"))
    const file = path.join(dir.path, "worker.ts")
    await Bun.write(
      file,
      `import { parentPort } from "node:worker_threads"
import { Egress } from ${source}
parentPort.on("message", async () => {
  const enabled = Egress.zdr().enabled
  await fetch("${target}", { signal: AbortSignal.timeout(50) }).catch(() => undefined)
  parentPort.postMessage(enabled)
})
parentPort.postMessage(Egress.zdr().enabled)
`,
    )
    const thread = new workerThreads.Worker(file)
    const queue: unknown[] = []
    thread.on("message", (message) => queue.push(message))
    const until = async (done: () => boolean, left = 100): Promise<void> => {
      if (done() || left <= 0) return
      await Bun.sleep(20)
      return until(done, left - 1)
    }
    await until(() => queue.length > 0)
    expect(queue.shift()).toBe(false)
    Egress.configureZdr(ZDR)
    // The channel and the Worker's own port are not ordered between them, so it is asked until it has heard. It is
    // asked again only once its last request has ended: Bun can crash when a Worker stops with a request under way.
    const heard = async (left = 50): Promise<void> => {
      thread.postMessage("send")
      await until(() => queue.length > 0)
      if ((queue.shift() && listed().length > 0) || left <= 1) return
      return heard(left - 1)
    }
    await heard()
    await thread.terminate()
    expect(listed()[0]).toMatchObject({ source: "unlabelled", zdr: { rule: "unlabelled" } })

    const second = new workerThreads.Worker(file)
    const first = await new Promise((resolve) => second.once("message", resolve))
    await second.terminate()
    expect(first).toBe(true)
  })
})

describe("with Vector Local on too", () => {
  const LOCAL = LocalPolicy.resolve({ global: { enabled: true, endpoints: ["http://127.0.0.1:11434"] } })

  test("one line says what each setting decided, and which of them did", () => {
    Egress.configure(LOCAL)
    Egress.configureZdr(ZDR)
    Egress.decide({ source: "local-inference", url: "http://127.0.0.1:11434/v1" })
    Egress.decide({ source: "share", url: "https://vectordev.ai/api/share" })
    Egress.refused({ source: "webfetch", url: "https://example.com/" }, { reason: "The web is off." })
    const events = Egress.events()
    expect(events).toMatchObject([
      { decision: "allow", rule: "listed", settings: ["local", "zdr"], zdr: { rule: "this-computer" } },
      { decision: "block", settings: ["local", "zdr"], zdr: { decision: "allow", rule: "not-a-model-call" } },
      { decision: "block", rule: "zero-data-retention", settings: ["local", "zdr"], zdr: { rule: "refused" } },
    ])
    expect(events.map(EgressLine.decidedBy)).toEqual([["local", "zdr"], ["local"], ["zdr"]])
    // A rule of a research browser's own stopped this one, so neither setting did.
    expect(EgressLine.decidedBy({ decision: "block", rule: "window-rule", settings: ["zdr"] })).toEqual([])
    // Vector Local counts what it decided, and not what zero data retention refused first.
    expect(Egress.summary()).toMatchObject({ requests: 2, blocked: { share: 1 } })
  })

  test("Vector Local still blocks what it blocked, labelled or not", async () => {
    Egress.configure(LOCAL)
    Egress.configureZdr({ enabled: true, web: true })
    const refused = await fetch(web.url("page", "/"), viaWeb).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(EgressGuard.EgressBlocked)
    expect(Egress.events()).toMatchObject([{ source: "unlabelled", decision: "block", rule: "unlabelled" }])
  })

  test("the log is read by the setting that was on", () => {
    Egress.configure(LOCAL)
    Egress.decide({ source: "local-inference", url: "http://127.0.0.1:11434/v1" })
    Egress.configure(LocalPolicy.OFF)
    Egress.configureZdr(ZDR)
    Egress.decide({ source: "updates", url: "https://vectordev.ai/" })
    expect(Egress.events({ setting: "local" }).map((event) => event.source)).toEqual(["local-inference"])
    expect(Egress.events({ setting: "zdr" }).map((event) => event.source)).toEqual(["updates"])
    expect(Egress.events()).toHaveLength(2)
    // A person who only uses Vector Local gets the lines they always got.
    expect(Object.keys(Egress.events({ setting: "local" })[0]!)).not.toEqual(
      expect.arrayContaining(["zdr", "settings", "provider", "agent"]),
    )
  })
})

describe("the log on disk", () => {
  test("is written while zero data retention alone is on, beside what Vector Local wrote, and erased with it", async () => {
    await using dir = await tmpdir()
    const directory = path.join(dir.path, "local")
    const older = [
      '{"id":"old","time":1,"source":"share","purpose":"share","class":"internet","origin":"https://vectordev.ai","method":"POST","decision":"block","rule":"not-allowable","reason":"Off.","carried":{"personal":0,"documents":0,"repository":0}}',
      '{"id":"search","time":2,"source":"web-search","purpose":"web-search","class":"internet","origin":"https://search.example.com","method":"GET","bytes_out":10,"decision":"allow","rule":"listed","reason":"Listed.","session_id":"ses_old","root_session_id":"ses_old","tool":"websearch","carried":{"personal":1,"documents":0,"repository":0}}',
    ]
    // Settings name the folder while both are off, and nothing is written there until one is on.
    Egress.configure(LocalPolicy.OFF, { log: { directory } })
    expect(fs.existsSync(directory)).toBe(false)
    fs.mkdirSync(directory, { recursive: true })
    const today = new Date().toISOString().slice(0, 10)
    fs.writeFileSync(path.join(directory, `egress-${today}.jsonl`), `${older.join("\n")}\n`)

    Egress.configureZdr(ZDR)
    const event = Egress.decide({ source: "updates", url: "https://vectordev.ai/" }).event!
    const all = await Egress.exported()
    expect(all.map((item) => item.id)).toEqual(["old", "search", event.id])
    expect((await Egress.exported({ setting: "zdr" })).map((item) => item.id)).toEqual([event.id])
    expect((await Egress.exported({ setting: "local" })).map((item) => item.id)).toEqual(["old", "search"])
    // Every line decodes as the schema the routes answer with.
    expect(all.map((item) => Schema.decodeUnknownSync(LocalMode.Event)(JSON.parse(JSON.stringify(item))))).toEqual(all)

    Egress.configureZdr(OFF)
    Egress.decide({ source: "updates", url: "https://vectordev.ai/" })
    expect(await Egress.exported()).toHaveLength(3)
    await Egress.erase()
    expect(EgressLogStore.open({ directory }).files()).toEqual([])
  })

  test("what it kept from before this Vector started is read with what this one decided", async () => {
    await using dir = await tmpdir()
    const directory = path.join(dir.path, "local")
    const line = (id: string, session: string, root = session): LocalMode.Event => ({
      id,
      time: Date.now() - 60_000,
      source: "cloud-inference",
      purpose: "inference",
      class: "internet",
      origin: "https://api.anthropic.com",
      method: "POST",
      decision: "allow",
      rule: "zero-data-retention",
      reason: AGREED.reason,
      session_id: session,
      root_session_id: root,
      carried: { personal: 0, documents: 0, repository: 0 },
      zdr: AGREED,
      settings: ["zdr"],
    })
    const before = EgressLogStore.open({ directory })
    ;[line("mine", "ses_a"), line("helper", "ses_helper", "ses_a"), line("other", "ses_b")].forEach(before.append)
    await before.flush()

    Egress.configure(LocalPolicy.OFF, { log: { directory } })
    Egress.configureZdr(ZDR)
    const decide = () =>
      EgressAttribution.run({ sessionID: "ses_a" }, () =>
        Egress.decide({ source: "webfetch", url: "https://example.com/" }),
      ).event!.id
    const ids = async (filter: Egress.Filter = {}) => (await Egress.kept(filter)).map((event) => event.id)
    const first = decide()
    expect(Egress.events().map((event) => event.id)).toEqual([first])
    expect(await ids()).toEqual(["mine", "helper", "other", first])
    expect(await ids({ session: "ses_a", setting: "zdr" })).toEqual(["mine", "helper", first])
    expect(await ids({ setting: "local" })).toEqual([])
    // Read again, it has what was decided since, and each line once.
    const second = decide()
    expect(await ids({ session: "ses_a", setting: "zdr" })).toEqual(["mine", "helper", first, second])

    // More than memory holds since: the latest of them, none missing where the disk and memory meet.
    const later = Array.from({ length: EgressLogStore.RING_SIZE + 5 }, decide)
    expect(await ids({ session: "ses_a", setting: "zdr" })).toEqual(later.slice(-EgressLogStore.RING_SIZE))

    await Egress.erase()
    expect(await ids()).toEqual([])
    // The folder is gone with everything in it: this run's own requests are still listed.
    fs.rmSync(directory, { recursive: true })
    const last = decide()
    expect(await ids({ session: "ses_a" })).toEqual([last])
  })

  test("a folder Vector cannot use keeps the log in memory and says so, without a warning on Vector Local", async () => {
    await using dir = await tmpdir()
    const directory = path.join(dir.path, "local")
    await Bun.write(directory, "a file in its place")
    const applied = Egress.configure(LocalPolicy.OFF, { log: { directory } })
    Egress.configureZdr(ZDR)
    expect(applied.warnings).toEqual([])
    expect(Egress.policy().warnings).toEqual([])
    expect(Egress.logProblem()).toContain("could not write its network log")
    Egress.decide({ source: "updates", url: "https://vectordev.ai/" })
    expect(await Egress.exported()).toHaveLength(1)
    fs.rmSync(directory)
    Egress.configureZdr(ZDR)
    expect(Egress.logProblem()).toBeUndefined()
  })
})
