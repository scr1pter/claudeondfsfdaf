import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { Global } from "@vectordevai/core/global"
import { Config } from "@/config/config"
import { Provider } from "@/provider/provider"
import { ReviewRoutes } from "@/review/route"
import { ZdrState } from "@/zdr/state"

// Zero data retention's switch, read from real config files in this process's own config and state folders (the
// preload's temporary XDG folders). A fresh start is a real child process with folders of its own.

const AGREEMENT = { id: "anthropic", operator: "Anthropic", attestedAt: "2026-12-04" }
const ON = { enabled: true, web: false, attested: [] }
const OFF = { enabled: false, web: false, attested: [] }
const ENVIRONMENT = [ChildEnvironment.AGENT_MARKER, "VECTOR_ZDR", "VECTOR_CONFIG_CONTENT", "VECTOR_AGENT_CONFIG"]

const configFile = () => path.join(Global.Path.config, "vector.json")
const write = (value: unknown) => {
  fs.mkdirSync(Global.Path.config, { recursive: true })
  fs.writeFileSync(configFile(), typeof value === "string" ? value : JSON.stringify(value))
}
const turnOn = () => {
  write({ zdr: { enabled: true } })
  expect(ZdrState.refresh()).toEqual(ON)
}

// The config file in the home folder that the desktop app and the terminal both read.
const sharedFile = () => path.join(Global.Path.home, ".vector", "vector.json")
const share = (value: unknown) => {
  fs.mkdirSync(path.dirname(sharedFile()), { recursive: true })
  fs.writeFileSync(sharedFile(), typeof value === "string" ? value : JSON.stringify(value))
}

const saved = new Map<string, string | undefined>()
beforeEach(() => {
  // Vector writes to the first of its config files that is there, and a test of another file may have left one.
  for (const name of ["vector.jsonc", "config.json"]) fs.rmSync(path.join(Global.Path.config, name), { force: true })
  ENVIRONMENT.forEach((key) => {
    saved.set(key, process.env[key])
    delete process.env[key]
  })
})
afterEach(() => {
  ENVIRONMENT.forEach((key) => delete process.env[key])
  // Back to off, as the owner confirms it, so the next test and this process's other calls start from nothing.
  fs.rmSync(sharedFile(), { force: true })
  write({})
  ZdrState.refresh()
  expect(ZdrState.confirm()).toEqual({ policy: OFF })
  ENVIRONMENT.forEach((key) => {
    const value = saved.get(key)
    if (value !== undefined) process.env[key] = value
  })
})

describe("ZdrState in a running Vector", () => {
  test("turning it on applies at once and is recorded; a hand edit to off is held", () => {
    turnOn()
    for (const file of ZdrState.confirmedFiles())
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ zdr: ON, copies: 2 })
    write({ zdr: { enabled: false } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().held).toEqual(["Turn off zero data retention"])
    // An agreement or the web added by hand waits too, while what tightens applies.
    write({ zdr: { enabled: true, web: true, attested: [AGREEMENT] } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().held).toEqual(["Add agreement with Anthropic", "Let the agent use the web"])
  })

  test("confirm is refused under the agent marker, and the owner's confirm applies the files", () => {
    turnOn()
    write({ zdr: { enabled: false } })
    ZdrState.refresh()
    process.env[ChildEnvironment.AGENT_MARKER] = "0"
    expect(ZdrState.confirm()).toEqual({ refused: ZdrState.AGENT_REFUSAL })
    expect(ZdrState.current()).toEqual(ON)
    delete process.env[ChildEnvironment.AGENT_MARKER]
    expect(ZdrState.confirm()).toEqual({ policy: OFF })
    expect(ZdrState.status().held).toEqual([])
  })

  test("a config Vector cannot read keeps the last confirmed policy", () => {
    turnOn()
    for (const text of ['{ "zdr": { "enabled": false, } oops', "[]"]) {
      write(text)
      expect(ZdrState.refresh()).toEqual(ON)
      expect(ZdrState.status().unreadable).toEqual([configFile()])
    }
  })

  test("VECTOR_ZDR raises it, and nothing in the environment lowers it", () => {
    write({})
    expect(ZdrState.refresh()).toEqual(OFF)
    process.env.VECTOR_ZDR = "1"
    expect(ZdrState.current()).toEqual(ON)
    turnOn()
    process.env.VECTOR_ZDR = "0"
    expect(ZdrState.current()).toEqual(ON)
  })

  test("VECTOR_CONFIG_CONTENT and the config-path overrides cannot lower it", () => {
    turnOn()
    const override = path.join(Global.Path.state, "zdr-override.json")
    fs.writeFileSync(override, JSON.stringify({ zdr: { enabled: false } }))
    try {
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify({ zdr: { enabled: false } })
      process.env.VECTOR_AGENT_CONFIG = override
      expect(ZdrState.refresh()).toEqual(ON)
      expect(ZdrState.status().held).toEqual([])
    } finally {
      fs.rmSync(override, { force: true })
    }
  })

  test("a confirmed copy deleted or garbled while Vector runs is written again at once, and the status says so", async () => {
    turnOn()
    const stop = Config.watchLocal()
    try {
      for (const file of ZdrState.confirmedFiles())
        for (const damage of [() => fs.rmSync(file), () => fs.writeFileSync(file, "not json")]) {
          const saved = fs.readFileSync(file, "utf8")
          expect(ZdrState.status().problems).toEqual([])
          damage()
          const deadline = Date.now() + 5_000
          while (ZdrState.status().problems.length === 0 && Date.now() < deadline) await Bun.sleep(20)
          expect(ZdrState.status().problems).toEqual([expect.stringContaining("wrote that record again")])
          expect(fs.readFileSync(file, "utf8")).toBe(saved)
          expect(ZdrState.current()).toEqual(ON)
          // Until the owner's next own change.
          expect(ZdrState.confirm()).toEqual({ policy: ON })
        }
    } finally {
      stop()
    }
  })

  test("a lost copy is written as this Vector knows it, beside what another one confirmed since", () => {
    turnOn()
    const [file, second] = ZdrState.confirmedFiles()
    const theirs = JSON.stringify({ zdr: OFF, copies: 2 }, null, 2)
    fs.writeFileSync(second, theirs)
    fs.rmSync(file)
    expect(ZdrState.refresh()).toEqual(ON)
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ zdr: ON, copies: 2 })
    expect(fs.readFileSync(second, "utf8")).toBe(theirs)
  })

  test("a copy that cannot be written leaves the other one, and the status says so", () => {
    turnOn()
    const [file, second] = ZdrState.confirmedFiles()
    fs.rmSync(second)
    fs.mkdirSync(second)
    try {
      expect(ZdrState.refresh()).toEqual(ON)
      expect(ZdrState.status().problems).toEqual([expect.stringContaining("couldn't write that record again")])
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ zdr: ON, copies: 2 })
      expect(fs.readdirSync(path.dirname(second)).filter((name) => name.endsWith(".tmp"))).toEqual([])
    } finally {
      fs.rmSync(second, { recursive: true, force: true })
    }
  })

  test("the config watcher refreshes it", async () => {
    const stop = Config.watchLocal()
    try {
      write({ zdr: { enabled: true } })
      const deadline = Date.now() + 5_000
      while (!ZdrState.current().enabled && Date.now() < deadline) await Bun.sleep(20)
      expect(ZdrState.current()).toEqual(ON)
    } finally {
      stop()
    }
  })

  test("children carry VECTOR_ZDR=1 while it is on, whatever their source says", () => {
    expect(ChildEnvironment.untrustedChildEnvironment({ KEPT: "1" }).VECTOR_ZDR).toBeUndefined()
    turnOn()
    expect(ChildEnvironment.untrustedChildEnvironment({ KEPT: "1", vector_zdr: "0" })).toMatchObject({
      KEPT: "1",
      VECTOR_ZDR: "1",
    })
    write({})
    ZdrState.refresh()
    ZdrState.confirm()
    expect(ChildEnvironment.untrustedChildEnvironment({ KEPT: "1" }).VECTOR_ZDR).toBeUndefined()
  })

  test("hold decides every model call while it is on, with or without a session", () => {
    const call = (session?: string) =>
      ReviewRoutes.hold({
        session: () => (session === undefined ? undefined : { id: session }),
        model: model("anthropic/claude-test"),
        options: {},
        destinations: () => ["https://api.anthropic.com/v1/messages"],
      })
    expect(call()).toBeUndefined()
    turnOn()
    // No agreement covers Anthropic, so the route rules refuse the call (review/route.test.ts covers the rest).
    const refused: ReviewRoutes.Held = {
      refusal: "unattested-provider",
      site: "global",
      context: { provider: "anthropic" },
    }
    expect(call()).toEqual(refused)
    expect(call("ses_unregistered")).toEqual(refused)
  })

  test("a change is heard, and discard writes the confirmed policy back into the config", () => {
    const heard: unknown[] = []
    const stop = ZdrState.subscribe((policy) => heard.push(policy))
    try {
      turnOn()
      write({ $schema: "https://vectordev.ai/config.json", zdr: { enabled: false, attested: [AGREEMENT] } })
      ZdrState.refresh()
      expect(ZdrState.discard()).toEqual({ policy: ON })
      expect(JSON.parse(fs.readFileSync(configFile(), "utf8"))).toEqual({
        $schema: "https://vectordev.ai/config.json",
        zdr: ON,
      })
      expect(ZdrState.status().held).toEqual([])
      expect(heard).toEqual([ON])
      // With nothing held, discard leaves the files as they are.
      write({ zdr: { enabled: true } })
      expect(ZdrState.discard()).toEqual({ policy: ON })
      expect(JSON.parse(fs.readFileSync(configFile(), "utf8"))).toEqual({ zdr: { enabled: true } })
    } finally {
      stop()
    }
  })

  test("another change keeps a change that waits in the files, still waiting", () => {
    turnOn()
    write({ zdr: { enabled: true, attested: [AGREEMENT] } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().held).toEqual(["Add agreement with Anthropic"])
    // Turning web off and removing another provider's agreement change nothing the files wait on.
    expect(ZdrState.change(() => ({ enabled: true, web: false }))).toEqual({ policy: ON })
    expect(ZdrState.change((base) => ({ attested: base.attested.filter((entry) => entry.id !== "openai") }))).toEqual({
      policy: ON,
    })
    expect(JSON.parse(fs.readFileSync(configFile(), "utf8")).zdr.attested).toEqual([AGREEMENT])
    expect(ZdrState.status().held).toEqual(["Add agreement with Anthropic"])
    // A change that loosens something else, once confirmed, applies alone; the agreement still waits.
    expect(ZdrState.change(() => ({ web: true }), true)).toEqual({ policy: { ...ON, web: true } })
    expect(ZdrState.status().held).toEqual(["Add agreement with Anthropic"])
    // Removing that provider's agreements removes the waiting one too.
    expect(
      ZdrState.change((base) => ({ attested: base.attested.filter((entry) => entry.id !== "anthropic") })),
    ).toEqual({ policy: { ...ON, web: true } })
    expect(ZdrState.status().held).toEqual([])
  })

  test("a held change is heard apart, though the policy in effect stays as it was", () => {
    const heard: string[] = []
    const stopPolicy = ZdrState.subscribe(() => heard.push("policy"))
    const stopHeld = ZdrState.subscribeHeld(() => heard.push("held"))
    try {
      turnOn()
      // An agent turns it off by hand: nothing applies, but the settings tab and the badge must learn of it.
      write({ zdr: { enabled: false } })
      expect(ZdrState.refresh()).toEqual(ON)
      expect(heard).toEqual(["policy", "held"])
      // Reading the same files again changes nothing, so nothing is heard.
      ZdrState.refresh()
      expect(heard).toEqual(["policy", "held"])
      expect(ZdrState.discard()).toEqual({ policy: ON })
      expect(heard).toEqual(["policy", "held", "held"])
    } finally {
      stopPolicy()
      stopHeld()
    }
  })
})

describe("a zdr block in the home's .vector folder, which the desktop app and the terminal both read", () => {
  test("turns it on, and taking it out again waits for the owner", () => {
    share({ zdr: { enabled: true } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status()).toMatchObject({ held: [], problems: [], unreadable: [] })
    expect(JSON.parse(fs.readFileSync(ZdrState.confirmedFile(), "utf8"))).toEqual({ zdr: ON, copies: 2 })
    // Anything the agent runs could take it out.
    share({})
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().held).toEqual(["Turn off zero data retention"])
  })

  test("loosens nothing, and the status says what it does not use", () => {
    turnOn()
    share({ zdr: { enabled: false, web: true, attested: [AGREEMENT] } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().held).toEqual([])
    expect(ZdrState.status().problems).toEqual([
      `${sharedFile()} can only make zero data retention stricter, so Vector doesn't use this from its "zdr" block: turning it off, letting the agent use the web, its agreements. Set it in Settings → Zero data retention, or with vector zdr.`,
    ])
    share("{ oops")
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status()).toMatchObject({
      problems: [`Vector can't read ${sharedFile()}, so it doesn't use a "zdr" block in it.`],
      unreadable: [],
    })
  })

  test("turns it on while the user's own config file cannot be read", () => {
    write("{ oops")
    share({ zdr: { enabled: true } })
    expect(ZdrState.refresh()).toEqual(ON)
    expect(ZdrState.status().unreadable).toEqual([configFile()])
  })

  test("the owner's own change applies, and takes out what in that file would undo it", () => {
    share({ theme: "dark", zdr: { enabled: true, web: false } })
    ZdrState.refresh()
    expect(ZdrState.change(() => ({ enabled: false }))).toEqual({ confirm: ["Turn off zero data retention"] })
    expect(ZdrState.current()).toEqual(ON)
    expect(ZdrState.change(() => ({ enabled: false }), true)).toEqual({ policy: OFF })
    expect(JSON.parse(fs.readFileSync(sharedFile(), "utf8"))).toEqual({
      theme: "dark",
      zdr: { enabled: false, web: false },
    })
    expect(ZdrState.change(() => ({ enabled: true, web: true }), true)).toEqual({ policy: { ...ON, web: true } })
    // Nothing but "enabled": false is left of the block, so it goes, and Vector's own edit is not reported.
    expect(JSON.parse(fs.readFileSync(sharedFile(), "utf8"))).toEqual({ theme: "dark" })
    expect(ZdrState.status().problems).toEqual([])
  })

  test("turning it off and on again leaves no warning about what Vector itself wrote in that file", () => {
    share({ theme: "dark", zdr: { enabled: true } })
    ZdrState.refresh()
    expect(ZdrState.change(() => ({ enabled: false }), true)).toEqual({ policy: OFF })
    expect(JSON.parse(fs.readFileSync(sharedFile(), "utf8"))).toEqual({ theme: "dark" })
    expect(ZdrState.change(() => ({ enabled: true }))).toEqual({ policy: ON })
    expect(ZdrState.status().problems).toEqual([])
    // What else the person wrote in the block stays.
    share({ zdr: { enabled: true, attested: [AGREEMENT] } })
    ZdrState.refresh()
    expect(ZdrState.change(() => ({ enabled: false }), true)).toEqual({ policy: OFF })
    expect(JSON.parse(fs.readFileSync(sharedFile(), "utf8"))).toEqual({
      zdr: { enabled: false, attested: [AGREEMENT] },
    })
  })

  test("dropping a waiting change keeps it on when that file turned it on a moment ago", () => {
    write({ zdr: { enabled: false, attested: [AGREEMENT] } })
    ZdrState.refresh()
    expect(ZdrState.status().held).toEqual(["Add agreement with Anthropic"])
    share({ zdr: { enabled: true } })
    expect(ZdrState.discard()).toEqual({ policy: ON })
    expect(JSON.parse(fs.readFileSync(sharedFile(), "utf8"))).toEqual({ zdr: { enabled: true } })
  })

  test("the config watcher reads it", async () => {
    share({})
    ZdrState.refresh()
    const stop = Config.watchLocal()
    try {
      share({ zdr: { enabled: true } })
      while (!ZdrState.current().enabled) await Bun.sleep(20)
      expect(ZdrState.current()).toEqual(ON)
    } finally {
      stop()
    }
  })
})

describe("ZdrState at the start of a Vector", () => {
  // `confirmed` is the copy in the state folder and `second` the one in the data folder.
  const run = (input: { config?: string; confirmed?: string; second?: string }) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "vector-zdr-start-"))
    const folders = {
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_STATE_HOME: path.join(root, "state"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_CACHE_HOME: path.join(root, "cache"),
    }
    const config = path.join(folders.XDG_CONFIG_HOME, "vector")
    const state = path.join(folders.XDG_STATE_HOME, "vector")
    const data = path.join(folders.XDG_DATA_HOME, "vector")
    try {
      fs.mkdirSync(config, { recursive: true })
      fs.mkdirSync(state, { recursive: true })
      fs.mkdirSync(data, { recursive: true })
      if (input.config !== undefined) fs.writeFileSync(path.join(config, "vector.json"), input.config)
      const confirmed = confirmedFileFor(config, state)
      const second = path.join(data, path.basename(confirmed))
      if (input.confirmed !== undefined) fs.writeFileSync(confirmed, input.confirmed)
      if (input.second !== undefined) fs.writeFileSync(second, input.second)
      const child = Bun.spawnSync(
        [
          process.execPath,
          "-e",
          `const { ZdrState } = await import(${JSON.stringify(path.join(import.meta.dir, "../../src/zdr/state.ts"))}); process.stdout.write(JSON.stringify(ZdrState.status()))`,
        ],
        { cwd: root, env: { PATH: process.env.PATH, HOME: root, ...folders }, stdout: "pipe", stderr: "pipe" },
      )
      if (child.exitCode !== 0) throw new Error(child.stderr.toString())
      const status = JSON.parse(child.stdout.toString()) as ReturnType<typeof ZdrState.status>
      const copies = [confirmed, second].map((file): unknown =>
        fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined,
      )
      return { policy: status.policy, held: status.held, problems: status.problems, copies }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  }
  const start = (input: { config?: string; confirmed?: string }) => {
    const result = run(input)
    return { policy: result.policy, held: result.held, recorded: result.copies[0] !== undefined }
  }

  test("with no zdr key and nothing confirmed it is off, and nothing is recorded", () => {
    expect(start({})).toEqual({ policy: OFF, held: [], recorded: false })
    expect(start({ config: JSON.stringify({ model: "test/model" }) })).toEqual({
      policy: OFF,
      held: [],
      recorded: false,
    })
  })

  test("a config Vector cannot read, with nothing confirmed, leaves it off", () => {
    expect(start({ config: '{ "zdr": { "enabled": true, } oops' })).toEqual({ policy: OFF, held: [], recorded: false })
  })

  test("once a confirmed state exists, a config Vector cannot read keeps it", () => {
    const confirmed = JSON.stringify({ zdr: ON })
    expect(start({ config: '{ "zdr": oops', confirmed })).toEqual({ policy: ON, held: [], recorded: true })
  })

  test("an edit to off made while Vector was closed is held", () => {
    const confirmed = JSON.stringify({ zdr: ON })
    expect(start({ config: JSON.stringify({ zdr: { enabled: false } }), confirmed })).toEqual({
      policy: ON,
      held: ["Turn off zero data retention"],
      recorded: true,
    })
  })

  // ZDR-8: a command outside the shell sandbox deletes, garbles or rewrites one copy and turns it off in the config.
  test("one copy missing, garbled or changed keeps the stricter setting, and is written again", () => {
    const config = JSON.stringify({ zdr: { enabled: false } })
    const saved = JSON.stringify({ zdr: { ...ON, attested: [AGREEMENT] }, copies: 2 })
    for (const damaged of [undefined, "not json", JSON.stringify({ zdr: OFF, copies: 2 })])
      for (const input of [
        { config, confirmed: damaged, second: saved },
        { config, confirmed: saved, second: damaged },
      ]) {
        const result = run(input)
        expect(result.policy).toEqual(ON)
        expect(result.held).toEqual(["Turn off zero data retention"])
        expect(result.problems).toEqual([expect.stringContaining("one was missing or changed")])
        expect(result.copies).toEqual([
          { zdr: ON, copies: 2 },
          { zdr: ON, copies: 2 },
        ])
      }
  }, 60_000)

  test("the one copy an earlier version kept gets its second without a notice", () => {
    const config = JSON.stringify({ zdr: { enabled: true } })
    expect(run({ config, confirmed: JSON.stringify({ zdr: ON }) })).toEqual({
      policy: ON,
      held: [],
      problems: [],
      copies: [
        { zdr: ON, copies: 2 },
        { zdr: ON, copies: 2 },
      ],
    })
  })

  test("a confirmed copy Vector cannot read reads as on, with no agreements", () => {
    expect(start({ confirmed: "not json" })).toEqual({
      policy: ON,
      held: ["Turn off zero data retention"],
      recorded: true,
    })
  })
})

// The confirmed copy's path for another start's folders: the path this process uses, with its folders swapped in.
function confirmedFileFor(config: string, state: string) {
  const previous = { config: Global.Path.config, state: Global.Path.state }
  const paths = Global.Path as { config: string; state: string }
  paths.config = config
  paths.state = state
  try {
    return ZdrState.confirmedFile()
  } finally {
    paths.config = previous.config
    paths.state = previous.state
  }
}

function model(name: string): Provider.Model {
  const ref = Provider.parseModel(name)
  const modalities = { text: true, audio: false, image: false, video: false, pdf: false }
  return {
    id: ref.modelID,
    providerID: ref.providerID,
    api: { id: ref.modelID, url: "https://api.anthropic.com/v1", npm: "@ai-sdk/anthropic" },
    name,
    capabilities: {
      temperature: true,
      reasoning: false,
      attachment: false,
      toolcall: true,
      input: modalities,
      output: modalities,
      interleaved: false,
    },
    cost: { input: 1, output: 2, cache: { read: 0, write: 0 } },
    limit: { context: 128_000, output: 8_000 },
    status: "active",
    options: {},
    headers: {},
    release_date: "2025-01-01",
  }
}
