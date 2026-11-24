import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import yargs from "yargs"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { ShipDesk } from "@vectordevai/schema/ship-desk"
import {
  captureApi,
  captureEnvironmentProblem,
  captureShots,
  childEnvironment,
  ShipCommand,
  ShipError,
  siteOrigin,
  type CaptureApi,
  type Runner,
} from "../../src/cli/cmd/ship"

// `vector ship capture` (WP A49) with its outside world replaced: the capture API is an in-memory server that answers as
// api/ops/uploads.ts does, and the runner (git, the repository's commands, the browser) is a fake that records what it
// was asked. Nothing reaches a network, no app starts and no browser opens.

const HEAD = "a".repeat(40)
const BASE = "b".repeat(40)
const TICKET = `vcap_${"t".repeat(43)}`
const SHIP = { install: "npm ci", build: "npm run build", start: "npm start", port: 4100, routes: ["/", "/pricing"] }

function png(size = 400) {
  const bytes = new Uint8Array(size)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(bytes.buffer).setUint32(16, 1280)
  new DataView(bytes.buffer).setUint32(20, 800)
  return bytes
}

let work = ""
beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), "ship-test-"))
})
afterEach(async () => {
  await fs.rm(work, { recursive: true, force: true })
})

/** A server answering as `POST /api/ops/uploads` does, and the storage links it signs. */
function server(options: { card?: Partial<ShipDesk.CardAnswer>; pending?: number } = {}) {
  const calls: {
    action?: string
    body?: any
    authorization?: string
    url: string
    method: string
    bytes?: number
    headers?: Record<string, string>
  }[] = []
  let pending = options.pending ?? 0
  const send = async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET"
    const headers = Object.fromEntries(new Headers(init.headers).entries())
    if (url.startsWith("https://storage.example/")) {
      const bytes = init.body instanceof Blob ? init.body.size : 0
      calls.push({ url, method, bytes, headers })
      return new Response(null, { status: 200 })
    }
    const body = JSON.parse(String(init.body))
    calls.push({ url, method, action: body.action, body, authorization: headers.authorization })
    if (body.action === "card") {
      if (pending-- > 0)
        return Response.json(
          { error: { code: "SHIP_DESK_CARD_PENDING", message: "not yet", retryAfterMs: 10 } },
          { status: 409 },
        )
      return Response.json({
        repository: "octo/app",
        number: 12,
        baseRef: "main",
        baseSha: BASE,
        headSha: HEAD,
        files: 8,
        ...options.card,
      })
    }
    if (body.action === "start")
      return Response.json({
        capture: "cap_" + "c".repeat(22),
        until: Date.now() + 900_000,
        uploads: body.files.map((file: ShipDesk.CaptureFile, index: number) => ({
          n: index + 1,
          url: `https://storage.example/${index + 1}`,
          method: "PUT",
          headers: { "content-length": String(file.bytes), "content-type": file.type },
          expiresAt: Date.now() + 900_000,
        })),
      })
    if (body.action === "finish")
      return Response.json({ images: calls.filter((c) => c.method === "PUT").length, refused: [] })
    return Response.json({ error: { code: "X", message: "no" } }, { status: 400 })
  }
  return { calls, send, api: captureApi({ site: "https://vectordev.ai", ticket: TICKET, send }) }
}

/** The runner: git answers from a table, commands succeed unless told otherwise, the browser writes a PNG. */
function runner(
  options: {
    head?: string
    baseMissing?: boolean
    ship?: string | null
    failing?: { slot: "before" | "after"; command: string }
    shootFails?: string[]
  } = {},
) {
  const log: string[] = []
  const envs: Record<string, string>[] = []
  const slotOf = (cwd: string) => (cwd.endsWith(`${path.sep}before`) ? "before" : "after")
  const fake: Runner = {
    async run(command, cwd, env) {
      log.push(`run ${slotOf(cwd)} ${command}`)
      envs.push(env)
      return options.failing && options.failing.slot === slotOf(cwd) && options.failing.command === command ? 2 : 0
    },
    start(command, cwd, env) {
      log.push(`start ${slotOf(cwd)} ${command} PORT=${env.PORT}`)
      envs.push(env)
      return { exited: new Promise<number>(() => {}), stop: async () => void log.push(`stop ${slotOf(cwd)}`) }
    },
    async git(args) {
      log.push(`git ${args.join(" ")}`)
      if (args[0] === "rev-parse") return { code: 0, stdout: `${options.head ?? HEAD}\n` }
      if (args[0] === "cat-file") return { code: options.baseMissing ? 1 : 0, stdout: "" }
      if (args[0] === "show") {
        if (options.ship === null) return { code: 128, stdout: "" }
        return { code: 0, stdout: options.ship ?? JSON.stringify(SHIP) }
      }
      return { code: 0, stdout: "" }
    },
    async answers() {
      return true
    },
    async shoot(url, file) {
      log.push(`shoot ${url}`)
      if (options.shootFails?.includes(url)) return false
      await fs.writeFile(file, png())
      return true
    },
    async sleep() {},
  }
  return { fake, log, envs }
}

/** Runs `vector ship …` through yargs in this process; what it printed (UI prints to stderr), colours removed. */
async function ship(args: string[]) {
  const printed: string[] = []
  const write = spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
    printed.push(String(chunk))
    return true
  }) as typeof process.stderr.write)
  try {
    await yargs(["ship", ...args])
      .command(ShipCommand)
      .exitProcess(false)
      .fail((message, error) => {
        throw error ?? new Error(message)
      })
      .parseAsync()
  } finally {
    write.mockRestore()
  }
  return printed.join("").replace(/\x1b\[[0-9;]*m/g, "")
}

describe("the capture job's environment", () => {
  test("refuses a job that can mint OIDC tokens or holds a run token or an account token", () => {
    const none = () => false
    expect(captureEnvironmentProblem({}, none)).toBeUndefined()
    expect(captureEnvironmentProblem({ ACTIONS_ID_TOKEN_REQUEST_URL: "https://x" }, none)).toContain("id-token")
    expect(captureEnvironmentProblem({ ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t" }, none)).toContain("id-token")
    expect(
      captureEnvironmentProblem(
        { RUNNER_TEMP: "/tmp/r" },
        (file) => file === path.join("/tmp/r", "vector-secrets", "run-token"),
      ),
    ).toContain("run token")
    expect(captureEnvironmentProblem({ VECTOR_CLI_TOKEN: "vct_x" }, none)).toContain("VECTOR_CLI_TOKEN")
  })

  test("the repository's commands never see Vector's ticket, tokens or secrets", () => {
    const env = childEnvironment({
      PATH: "/usr/bin",
      CI: "true",
      VECTOR_CAPTURE_TICKET: TICKET,
      VECTOR_CLI_TOKEN: "vct_x",
      VECTOR_SOME_SECRET: "s",
      VECTOR_SITE_URL: "https://vectordev.ai",
      ACTIONS_ID_TOKEN_REQUEST_URL: "https://x",
      GITHUB_REPOSITORY: "octo/app",
    })
    expect(env).toEqual({
      PATH: "/usr/bin",
      CI: "true",
      VECTOR_SITE_URL: "https://vectordev.ai",
      GITHUB_REPOSITORY: "octo/app",
    })
  })

  test("the site is https, or plain http on this computer only", () => {
    expect(siteOrigin(undefined)).toBe("https://vectordev.ai")
    expect(siteOrigin("https://preview.vectordev.ai/x")).toBe("https://preview.vectordev.ai")
    expect(siteOrigin("http://localhost:3000")).toBe("http://localhost:3000")
    expect(() => siteOrigin("http://vectordev.ai")).toThrow(ShipError)
  })

  test("its connections are labelled ship-desk, which Vector Local blocks except for the app on this computer", () => {
    const source = LocalSources.get("ship-desk")!
    expect(source.callSites).toContain("packages/engine/src/cli/cmd/ship.ts")
    const on = LocalPolicy.resolve({ global: { enabled: true } })
    expect(
      LocalPolicy.decide(on, {
        purpose: source.purpose,
        url: "https://vectordev.ai/api/ops/uploads",
        source: "ship-desk",
      }).decision,
    ).not.toBe("allow")
    expect(
      LocalPolicy.decide(on, { purpose: source.purpose, url: "http://127.0.0.1:4100/", source: "ship-desk" }).decision,
    ).toBe("allow")
  })
})

describe("the capture", () => {
  test("shoots each route on the base commit and the head, then uploads inside one start and one finish", async () => {
    const api = server()
    const run = runner()
    const result = await captureShots({ pr: 12, dir: work, api: api.api, runner: run.fake, work })
    expect(result).toMatchObject({ kind: "uploaded", images: 4, refused: [] })
    // .vector/ship.json came from the base commit, never the pull request.
    expect(run.log).toContain(`git show ${BASE}:.vector/ship.json`)
    expect(run.log).toContain(`git worktree add --detach ${path.join(work, "before")} ${BASE}`)
    expect(run.log.filter((line) => line.startsWith("shoot"))).toEqual([
      "shoot http://127.0.0.1:4100/",
      "shoot http://127.0.0.1:4100/pricing",
      "shoot http://127.0.0.1:4100/",
      "shoot http://127.0.0.1:4100/pricing",
    ])
    expect(run.log).toContain("stop before")
    expect(run.log).toContain("stop after")
    expect(run.log).toContain(`git worktree remove --force ${path.join(work, "before")}`)
    const start = api.calls.find((call) => call.action === "start")!
    expect(start.body.files).toEqual([
      { slot: "before", route: "/", bytes: 400, type: "image/png" },
      { slot: "before", route: "/pricing", bytes: 400, type: "image/png" },
      { slot: "after", route: "/", bytes: 400, type: "image/png" },
      { slot: "after", route: "/pricing", bytes: 400, type: "image/png" },
    ])
    const puts = api.calls.filter((call) => call.method === "PUT")
    expect(puts.map((call) => [call.url, call.bytes, call.headers?.["content-type"]])).toEqual([
      ["https://storage.example/1", 400, "image/png"],
      ["https://storage.example/2", 400, "image/png"],
      ["https://storage.example/3", 400, "image/png"],
      ["https://storage.example/4", 400, "image/png"],
    ])
    // The ticket goes only to vectordev.ai; the storage links carry their own signature.
    expect(api.calls.filter((call) => call.action).every((call) => call.authorization === `Bearer ${TICKET}`)).toBe(
      true,
    )
    expect(puts.every((call) => call.headers?.authorization === undefined)).toBe(true)
    expect(run.envs.every((env) => env.VECTOR_CAPTURE_TICKET === undefined && env.PORT === "4100")).toBe(true)
    // Every request carries this capture's own proof, which binds the ticket to it; the proof is never in a child's
    // environment and never goes to storage.
    const proofs = new Set(api.calls.filter((call) => call.action).map((call) => call.body.proof))
    expect(proofs.size).toBe(1)
    expect([...proofs][0]).toMatch(ShipDesk.PROOF)
    expect(run.envs.every((env) => !Object.values(env).includes([...proofs][0]))).toBe(true)
    expect(captureApi({ site: "https://vectordev.ai", ticket: TICKET }).card).toBeInstanceOf(Function)
  })

  test("waits for the card while the pull request's event reaches vectordev.ai", async () => {
    const api = server({ pending: 2 })
    const result = await captureShots({ pr: 12, dir: work, api: api.api, runner: runner().fake, work })
    expect(result.kind).toBe("uploaded")
    expect(api.calls.filter((call) => call.action === "card")).toHaveLength(3)
  })

  test("a checkout that is not the pull request's head is refused; nothing to capture is a skip", async () => {
    await expect(
      captureShots({ pr: 12, dir: work, api: server().api, runner: runner({ head: "c".repeat(40) }).fake, work }),
    ).rejects.toThrow("head commit")
    expect(
      await captureShots({ pr: 12, dir: work, api: server().api, runner: runner({ baseMissing: true }).fake, work }),
    ).toEqual({
      kind: "skipped",
      reason: "The base commit is not in this checkout. Check out with fetch-depth: 0.",
    })
    expect(
      await captureShots({ pr: 12, dir: work, api: server().api, runner: runner({ ship: null }).fake, work }),
    ).toEqual({
      kind: "skipped",
      reason: "The base branch has no .vector/ship.json.",
    })
    expect(
      await captureShots({
        pr: 12,
        dir: work,
        api: server().api,
        runner: runner({ ship: '{"start":"x","port":80}' }).fake,
        work,
      }),
    ).toEqual({ kind: "skipped", reason: "The base branch's .vector/ship.json is not valid." })
    const api = server({ card: { baseSha: undefined } })
    expect((await captureShots({ pr: 12, dir: work, api: api.api, runner: runner().fake, work })).kind).toBe("skipped")
    expect(api.calls.some((call) => call.action === "start")).toBe(false)
  })

  test("a base that does not build still lets the head be captured; failed shots are left out", async () => {
    const api = server()
    const run = runner({
      failing: { slot: "before", command: "npm run build" },
      shootFails: ["http://127.0.0.1:4100/pricing"],
    })
    const lines: string[] = []
    const result = await captureShots({
      pr: 12,
      dir: work,
      api: api.api,
      runner: run.fake,
      work,
      log: (line) => lines.push(line),
    })
    expect(result).toMatchObject({ kind: "uploaded" })
    expect(api.calls.find((call) => call.action === "start")!.body.files).toEqual([
      { slot: "after", route: "/", bytes: 400, type: "image/png" },
    ])
    expect(lines).toContain("before: build exited 2.")
    expect(run.log).not.toContain("start before npm start PORT=4100")
  })

  test("the card's image count limits the routes; a server refusal surfaces its code", async () => {
    const api = server({ card: { files: 2 } })
    await captureShots({ pr: 12, dir: work, api: api.api, runner: runner().fake, work })
    expect(api.calls.find((call) => call.action === "start")!.body.files.map((file: any) => file.route)).toEqual([
      "/",
      "/",
    ])
    const refusing: CaptureApi = {
      ...server().api,
      card: async () => {
        throw new ShipError("This capture ticket is for another pull request.", "SHIP_DESK_TICKET_MISMATCH", 403)
      },
    }
    await expect(captureShots({ pr: 12, dir: work, api: refusing, runner: runner().fake, work })).rejects.toMatchObject(
      {
        code: "SHIP_DESK_TICKET_MISMATCH",
      },
    )
  })

  test("an upload whose size differs from what the link signed is never sent", async () => {
    const api = server()
    await expect(
      api.api.put(
        { n: 1, url: "https://storage.example/1", method: "PUT", headers: { "content-length": "10" }, expiresAt: 0 },
        png(),
      ),
    ).rejects.toThrow("changed size")
    await expect(
      api.api.put({ n: 1, url: "http://storage.example/1", method: "PUT", headers: {}, expiresAt: 0 }, png()),
    ).rejects.toThrow("https")
    expect(api.calls).toEqual([])
  })
})

describe("trying .vector/ship.json on this computer (--local)", () => {
  const NAMES = [
    "GITHUB_ACTIONS",
    "VECTOR_SITE_URL",
    "VECTOR_CAPTURE_TICKET",
    "VECTOR_CLI_TOKEN",
    "ACTIONS_ID_TOKEN_REQUEST_URL",
    "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
    "RUNNER_TEMP",
    "CHROME_PATH",
  ]

  async function shipJson(text: string) {
    await fs.mkdir(path.join(work, ".vector"), { recursive: true })
    await fs.writeFile(path.join(work, ".vector", "ship.json"), text)
  }

  /**
   * `vector ship capture …` run from `work`, with only the given variables of NAMES set and a browser that does not
   * exist, so that whatever the command decides, no app starts and no browser opens. The working folder, the
   * environment and the exit code are restored.
   */
  async function capture(args: string[], env: Record<string, string> = {}) {
    const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))
    const exitCode = process.exitCode
    const cwd = process.cwd()
    try {
      for (const name of NAMES) delete process.env[name]
      Object.assign(process.env, env)
      process.chdir(work)
      const printed = await ship(["capture", ...args, "--chrome", path.join(work, "no-chrome")])
      return { printed, lines: printed.trim().split(/\r?\n/), exitCode: process.exitCode }
    } finally {
      process.chdir(cwd)
      // As in the INV-P1 tests: Bun ignores `process.exitCode = undefined`.
      process.exitCode = exitCode ?? 0
      for (const name of NAMES)
        if (saved[name] === undefined) delete process.env[name]
        else process.env[name] = saved[name]
    }
  }

  test("shoots each route of the working tree's file into the folder, and makes no request", async () => {
    const { captureLocal, LOCAL_NOTICE, localShipJson } = await import("../../src/cli/cmd/ship")
    await shipJson(JSON.stringify(SHIP))
    // Ship Desk's `send` goes through Egress.fetch, whose default sender is the global fetch: any request at all,
    // to vectordev.ai, a storage link or anywhere else, lands here.
    const original = globalThis.fetch
    const requests: string[] = []
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requests.push(input instanceof Request ? input.url : String(input))
      throw new Error("The local try-out made a request.")
    }) as typeof globalThis.fetch
    try {
      const checked = await localShipJson(work)
      expect(checked).toEqual({ kind: "valid", ship: SHIP })
      if (checked.kind !== "valid") throw new Error("unreachable")
      const run = runner()
      const out = path.join(work, "shots")
      const shots = await captureLocal({
        ship: checked.ship,
        dir: work,
        out,
        runner: run.fake,
        log: (line) => run.log.push(`log ${line}`),
      })
      // It says what runs before anything runs; then the configured commands in this checkout, each route shot once
      // as "after", and the app stopped. No git: no base commit, no worktree.
      expect(run.log).toEqual([
        `log ${LOCAL_NOTICE}`,
        "log after: install",
        "run after npm ci",
        "log after: build",
        "run after npm run build",
        "log after: starting the app on port 4100",
        "start after npm start PORT=4100",
        "shoot http://127.0.0.1:4100/",
        "shoot http://127.0.0.1:4100/pricing",
        "stop after",
      ])
      expect(shots.map((shot) => [shot.slot, shot.route, shot.file])).toEqual([
        ["after", "/", path.join(out, "after-1.png")],
        ["after", "/pricing", path.join(out, "after-2.png")],
      ])
      expect((await fs.readdir(out)).toSorted()).toEqual(["after-1.png", "after-2.png"])
      for (const name of ["after-1.png", "after-2.png"]) {
        const bytes = new Uint8Array(await fs.readFile(path.join(out, name)))
        expect(ShipDesk.sniffImage(bytes.subarray(0, 64))?.type).toBe("image/png")
      }
      expect(run.envs.every((env) => env.PORT === "4100" && env.VECTOR_CAPTURE_TICKET === undefined)).toBe(true)
      expect(requests).toEqual([])
    } finally {
      globalThis.fetch = original
    }
  })

  test("an invalid file names each problem, exits non-zero and runs nothing", async () => {
    const { localShipJson } = await import("../../src/cli/cmd/ship")
    const text = JSON.stringify({ install: "", start: "npm start", port: 80, routes: ["https://example.com/", "/a"] })
    expect(ShipDesk.parseShipJson(text)).toBeUndefined()
    await shipJson(text)
    const problems = [
      `.vector/ship.json: "install" must be one shell command on one line (not empty, at most 1000 characters).`,
      `.vector/ship.json: "port" must be a whole number from 1024 to 65535.`,
      `.vector/ship.json: "routes" must list 1 to 4 different paths on the app, each starting with "/" (no host, no spaces, at most 200 characters).`,
    ]
    expect(await localShipJson(work)).toEqual({ kind: "invalid", problems })
    // The command prints the problems and nothing else: no notice, no browser lookup, no command run.
    const out = await capture(["--local"])
    expect(out.exitCode).toBe(1)
    expect(out.lines).toEqual(problems.map((problem) => `Error: ${problem}`))
    await fs.rm(path.join(work, ".vector"), { recursive: true })
    expect(await localShipJson(work)).toEqual({
      kind: "invalid",
      problems: ["There is no .vector/ship.json in this folder. Run this from the repository's root folder."],
    })
  })

  test("each problem is the server's own parser's verdict, field by field", async () => {
    const { shipJsonProblems } = await import("../../src/cli/cmd/ship")
    expect(shipJsonProblems(JSON.stringify(SHIP))).toEqual([])
    expect(shipJsonProblems(JSON.stringify({ start: "npm start", port: 3000 }))).toEqual([])
    const command = "must be one shell command on one line (not empty, at most 1000 characters)."
    const port = `.vector/ship.json: "port" must be a whole number from 1024 to 65535.`
    const routes = `.vector/ship.json: "routes" must list 1 to 4 different paths on the app, each starting with "/" (no host, no spaces, at most 200 characters).`
    const cases: [string, string[]][] = [
      ["{", [".vector/ship.json is not valid JSON."]],
      ["[]", [".vector/ship.json must be one JSON object."]],
      ["null", [".vector/ship.json must be one JSON object."]],
      [" ".repeat(ShipDesk.LIMITS.shipJsonBytes + 1), [".vector/ship.json is over 16 KB."]],
      [
        "{}",
        [
          `.vector/ship.json: "start" is missing: the shell command that starts the app.`,
          `.vector/ship.json: "port" is missing: the port the app answers on, from 1024 to 65535.`,
        ],
      ],
      [
        JSON.stringify({ build: "a\nb", start: " ", port: "3000" }),
        [`.vector/ship.json: "build" ${command}`, `.vector/ship.json: "start" ${command}`, port],
      ],
      [JSON.stringify({ start: "npm start", port: 3000, routes: ["/", "/"] }), [routes]],
      [JSON.stringify({ start: "npm start", port: 3000, routes: [] }), [routes]],
      [JSON.stringify({ start: "npm start", port: 3000.5, routes: ["//example.com"] }), [port, routes]],
    ]
    for (const [text, problems] of cases) {
      expect(ShipDesk.parseShipJson(text)).toBeUndefined()
      expect(shipJsonProblems(text)).toEqual(problems)
    }
  })

  test("a capture ticket, a pull request or the capture job's own refusals stop it before anything runs", async () => {
    const { localCaptureProblem } = await import("../../src/cli/cmd/ship")
    // A valid file: without the refusal the command would go on to look for the (missing) browser.
    await shipJson(JSON.stringify(SHIP))
    const ticket = await capture(["--local"], { VECTOR_CAPTURE_TICKET: TICKET })
    expect(ticket.exitCode).toBe(1)
    expect(ticket.lines).toEqual([
      "Error: --local takes no capture ticket and uploads nothing. Unset VECTOR_CAPTURE_TICKET, or capture the pull request with --pr <number>.",
    ])
    await expect(capture(["--local", "--pr", "12"])).rejects.toThrow("mutually exclusive")
    await expect(capture(["--local", "--ticket", TICKET])).rejects.toThrow("mutually exclusive")
    const oidc = await capture(["--local"], { ACTIONS_ID_TOKEN_REQUEST_URL: "https://example.com/token" })
    expect(oidc.exitCode).toBe(1)
    expect(oidc.lines).toEqual([
      "Error: This job can mint GitHub OIDC tokens. Run Ship Desk's capture in a job without id-token: write.",
    ])
    expect(localCaptureProblem({}, () => false)).toBeUndefined()
    expect(localCaptureProblem({ VECTOR_CAPTURE_TICKET: "" }, () => false)).toContain("VECTOR_CAPTURE_TICKET")
    expect(localCaptureProblem({ VECTOR_CLI_TOKEN: "vct_x" }, () => false)).toContain("VECTOR_CLI_TOKEN")
    // With neither --pr nor --local, the capture still asks for its pull request (off Windows, which it refuses first).
    if (process.platform !== "win32") {
      const neither = await capture([])
      expect(neither.exitCode).toBe(1)
      expect(neither.lines).toEqual([
        "Error: Name the pull request with --pr <number>, or try .vector/ship.json on this computer with --local.",
      ])
    }
  })
})

describe("the ticket", () => {
  test("asks with the run's own token; a refusal or no token is simply no ticket", async () => {
    const { requestTicket, runTokenFile } = await import("../../src/cli/cmd/ship")
    const seen: { url: string; authorization?: string; body?: string }[] = []
    const answer = (status: number, body: unknown) => async (url: string, init: RequestInit) => {
      seen.push({
        url,
        authorization: new Headers(init.headers).get("authorization") ?? undefined,
        body: String(init.body),
      })
      return Response.json(body, { status })
    }
    const token = "vrt_payload.signature"
    expect(
      await requestTicket({ site: "https://vectordev.ai", token, send: answer(200, { ticket: TICKET, expiresAt: 5 }) }),
    ).toEqual({ kind: "ticket", ticket: TICKET, expiresAt: 5 })
    expect(seen[0]).toEqual({
      url: "https://vectordev.ai/api/ops/uploads",
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ action: "ticket" }),
    })
    expect(
      await requestTicket({
        site: "https://vectordev.ai",
        token,
        send: answer(403, { error: { code: "SHIP_DESK_OFF", message: "Ship Desk is not on for this repository." } }),
      }),
    ).toEqual({ kind: "none", reason: "Ship Desk is not on for this repository." })
    expect(
      await requestTicket({ site: "https://vectordev.ai", token, send: answer(200, { ticket: "nope" }) }),
    ).toMatchObject({
      kind: "none",
    })
    expect(await requestTicket({ site: "https://vectordev.ai", token: "", send: answer(200, {}) })).toEqual({
      kind: "none",
      reason: "No run token.",
    })
    expect(seen).toHaveLength(3)
    expect(runTokenFile({ RUNNER_TEMP: "/tmp/r" })).toBe(path.join("/tmp/r", "vector-secrets", "run-token"))
    expect(runTokenFile({})).toBeUndefined()
  })
})

describe("INV-P1: refusals in GitHub Actions", () => {
  // The server's own refusal texts (api/_lib/ship-desk.ts): they name the account's plan and payment state, which a
  // public repository's Actions log must never show.
  const PLAN = "Your Vector Codium plan does not include Ship Desk."
  const HOLD = "Ship Desk is on hold for this account while its payment is reviewed."
  const NAMES = [
    "GITHUB_ACTIONS",
    "GITHUB_OUTPUT",
    "VECTOR_SITE_URL",
    "VECTOR_CAPTURE_TICKET",
    "VECTOR_CLI_TOKEN",
    "ACTIONS_ID_TOKEN_REQUEST_URL",
    "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
    "RUNNER_TEMP",
    "CHROME_PATH",
  ]

  /** vectordev.ai on 127.0.0.1, refusing the ticket for the plan and the capture's card for the payment hold. */
  function refusingSite() {
    const actions: string[] = []
    const site = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        expect(new URL(request.url).pathname).toBe("/api/ops/uploads")
        const body = (await request.json()) as { action?: string }
        actions.push(String(body.action))
        if (body.action === "ticket")
          return Response.json({ error: { code: "CODIUM_PERK_REQUIRED", message: PLAN } }, { status: 403 })
        return Response.json({ error: { code: "SHIP_DESK_HIDDEN", message: HOLD } }, { status: 403 })
      },
    })
    return { site, actions }
  }

  /** Both commands against the refusing site, with GITHUB_ACTIONS as given; the environment and exit code restored. */
  async function both(actions: "true" | undefined) {
    const saved = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))
    const exitCode = process.exitCode
    const { site, actions: asked } = refusingSite()
    try {
      for (const name of NAMES) delete process.env[name]
      if (actions) process.env.GITHUB_ACTIONS = actions
      process.env.VECTOR_SITE_URL = site.url.origin
      const tokenFile = path.join(work, "run-token")
      await fs.writeFile(tokenFile, "vrt_payload.signature\n")
      const ticket = await ship(["ticket", "--token-file", tokenFile])
      process.env.VECTOR_CAPTURE_TICKET = TICKET
      const capture = await ship(["capture", "--pr", "12", "--chrome", process.execPath])
      return { ticket, capture, exitCode: process.exitCode, asked }
    } finally {
      // Bun ignores `process.exitCode = undefined`, so the capture's 1 would outlive the test and fail the whole
      // `bun test` run with 0 failures; 0 is the code an unset one stands for.
      process.exitCode = exitCode ?? 0
      for (const name of NAMES)
        if (saved[name] === undefined) delete process.env[name]
        else process.env[name] = saved[name]
      site.stop(true)
    }
  }

  test("in Actions, both commands print only a fixed line, never the server's plan or payment text", async () => {
    const out = await both("true")
    expect(out.ticket).toContain("Ship Desk: no capture ticket.")
    expect(out.ticket).not.toMatch(/plan|payment|Codium/i)
    expect(out.capture).not.toMatch(/plan|payment|Codium/i)
    expect(out.exitCode).toBe(1)
    // The refusal's exit code is the command's, not the test run's.
    expect(process.exitCode ?? 0).toBe(0)
    // Off Windows the capture reaches vectordev.ai, which refuses its card; on Windows it refuses on this computer first.
    if (process.platform !== "win32") {
      expect(out.asked).toEqual(["ticket", "card"])
      expect(out.capture).toContain("Error: Ship Desk: vectordev.ai refused this capture.")
    }
  })

  test("outside Actions, the server's reason follows the fixed line", async () => {
    const out = await both(undefined)
    expect(out.ticket).toContain(`Ship Desk: no capture ticket. ${PLAN}`)
    expect(out.exitCode).toBe(1)
    expect(process.exitCode ?? 0).toBe(0)
    if (process.platform !== "win32")
      expect(out.capture).toContain(`Error: Ship Desk: vectordev.ai refused this capture. ${HOLD}`)
  })

  test("refusalLine keeps the detail out of Actions and out of an empty reason", async () => {
    const { refusalLine } = await import("../../src/cli/cmd/ship")
    expect(refusalLine("Fixed.", PLAN, { GITHUB_ACTIONS: "true" })).toBe("Fixed.")
    expect(refusalLine("Fixed.", PLAN, {})).toBe(`Fixed. ${PLAN}`)
    expect(refusalLine("Fixed.", PLAN, { GITHUB_ACTIONS: "false" })).toBe(`Fixed. ${PLAN}`)
    expect(refusalLine("Fixed.", "", {})).toBe("Fixed.")
    expect(refusalLine("Fixed.", "  ", {})).toBe("Fixed.")
    expect(refusalLine("Fixed.", undefined, {})).toBe("Fixed.")
  })
})
