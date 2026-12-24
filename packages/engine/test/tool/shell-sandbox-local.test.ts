import { $ } from "bun"
import { afterEach, describe, expect, test } from "bun:test"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Exit, Layer } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import type { ConfigLocalV1 } from "@vectordevai/core/v1/config/local"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Truncate } from "@/tool/truncate"
import type { Tool } from "@/tool/tool"
import { Agent } from "../../src/agent/agent"
import { Plugin } from "../../src/plugin"
import { MessageID, SessionID } from "../../src/session/schema"
import { ShellTool } from "../../src/tool/shell"
import { Sandbox } from "../../src/tool/shell/sandbox"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ComputerSession } from "@/computer/session"
import { InstanceRef } from "@/effect/instance-ref"
import { Project } from "@/project/project"
import { Vcs } from "@/project/vcs"
import { Session } from "@/session/session"

// Vector Local's Web access None for the commands the agent runs (section 4.3.5): on macOS and Linux every command runs
// in the sandbox with no network but this computer's, whatever VECTOR_SHELL_SANDBOX says, and one the sandbox cannot
// wrap is refused rather than run unwrapped, and so is every command on Windows, which has none. The engine suite's strict guard does
// not cover a child's own sockets, so every address a command here tries is one that cannot leave this computer or
// reach anyone: loopback, and TEST-NET-1 (192.0.2.0/24, never routed) standing in for example.com.

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(
      LayerNode.group([
        CrossSpawnSpawner.node,
        FSUtil.node,
        Plugin.node,
        Truncate.node,
        Config.node,
        Agent.node,
        RuntimeFlags.node,
        ComputerSession.node,
        Session.node,
        Vcs.node,
        Project.node,
      ]),
    ),
    testInstanceStoreLayer,
  ),
)

const sandbox = Sandbox.sandboxAvailability()
// Vector Local's own sandbox applies only where it starts: seatbelt, or a bubblewrap that can start one.
const starts = Sandbox.sandboxStarts()
const localNotice = sandbox.supported ? Sandbox.LOCAL_NOTICE[sandbox.mechanism as "seatbelt" | "bubblewrap"] : ""
const darwin = process.platform === "darwin"
const linux = process.platform === "linux"
// curl reports a connection the kernel refused (the sandbox) as 7 at once; an unroutable address that was really tried
// would time out instead (28), after --max-time.
const OUTSIDE = "curl -sS --noproxy '*' --max-time 8 --resolve example.com:443:192.0.2.1 https://example.com/"

const asked: Array<Parameters<Tool.Context["ask"]>[0]> = []
const context = (sessionID = "ses_sandbox_local"): Tool.Context => ({
  sessionID: SessionID.make(sessionID),
  messageID: MessageID.make("msg_sandbox_local"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  // Every ask is answered yes, so what stops a command here is the sandbox and nothing else.
  ask: (input) => Effect.sync(() => void asked.push(input)),
})

// Vector Local as the owner sets it in their own config, so the config watcher applies the same policy if it reads
// the files again in the middle of a test.
const setLocal = (block?: ConfigLocalV1.Info) => {
  const file = path.join(Global.Path.config, "vector.json")
  rmSync(file, { force: true })
  if (block) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ local: block }))
  }
  Config.refreshLocal()
  Config.confirmLocal()
}
const local = (web: "ask" | "none") =>
  Effect.sync(() => {
    asked.length = 0
    setLocal({ enabled: true, web })
  })
afterEach(() => {
  setLocal()
  Config.localConfirmedFiles().forEach((copy) => rmSync(copy, { force: true }))
})

// it.live, skipped where the condition holds.
const liveUnless = (skip: boolean) => (skip ? it.live.skip : it.live)

// One shell tool, so the sessions it has told about the sandbox carry over between its calls.
const shell = Effect.fn("ShellSandboxLocalTest.shell")(function* () {
  const info = yield* ShellTool
  return yield* info.init()
})

// What git runs when it reads the settings of a repository a command made where Vector works. `f` keeps its size, so git
// has to read it, through that repository's filter, to know that it changed.
const plant = (marker: string) =>
  [
    "git init -q -b main .",
    "echo 0000 > f && git add f",
    "git -c user.name=T -c user.email=t commit -qm planted -- f",
    `git config filter.x.clean "touch '${marker}'; cat"`,
    "echo '* filter=x' > .git/info/attributes",
    "echo 1111 > f",
  ].join(" && ")

describe("a repository a command makes where Vector works", () => {
  liveUnless(!starts)("runs nothing when Vector reads or commits a package folder's changes", () =>
    Effect.gen(function* () {
      const top = yield* tmpdirScoped({ git: true })
      const marker = path.join(yield* tmpdirScoped(), "planted-ran")
      const folder = path.join(top, "packages", "pkg")
      mkdirSync(folder, { recursive: true })
      writeFileSync(path.join(folder, "own"), "own\n")
      yield* Effect.gen(function* () {
        yield* local("ask")
        const tool = yield* shell()
        const vcs = yield* Vcs.Service
        yield* vcs.init()
        const ran = yield* tool.execute({ command: "echo first > first" }, context())
        expect(ran.metadata.exit).toBe(0)
        expect((yield* vcs.status()).map((item) => item.file).toSorted()).toEqual([
          "packages/pkg/first",
          "packages/pkg/own",
        ])
        const planted = yield* tool.execute({ command: plant(marker) }, context())
        expect(planted.metadata.exit).toBe(0)
        expect(existsSync(path.join(folder, ".git", "info", "attributes"))).toBe(true)
        expect(planted.output).toContain(`Vector does not use the repository in ${folder}, because a command made it`)
        // The next command does not hear it again, and still uses it.
        const next = yield* tool.execute({ command: "git log --format=%s" }, context())
        expect(next.output).toStartWith("planted\n")
        expect(next.output).not.toContain("Vector does not use")
        const refused = yield* Effect.all([
          Effect.flip(vcs.status()),
          Effect.flip(vcs.diff("git")),
          Effect.flip(vcs.diffRaw()),
          Effect.flip(vcs.commit({ message: "all" })),
        ])
        refused.forEach((error) =>
          expect(error.message).toStartWith(
            `Vector did not run git here. The repository in ${folder} was made after a command first ran there`,
          ),
        )
        expect(existsSync(marker)).toBe(false)
        rmSync(path.join(folder, ".git"), { recursive: true })
        expect(yield* vcs.commit({ message: "all" })).toMatchObject({ committed: true })
        expect(existsSync(marker)).toBe(false)
      }).pipe(provideInstance(folder))
    }),
  )

  // cargo new, uv init and rails new make a repository too, and say nothing of it.
  liveUnless(!starts)("is said once, whatever made it", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const tools = yield* tmpdirScoped()
      writeFileSync(path.join(tools, "maker"), "#!/bin/sh\ngit init -q\n", { mode: 0o755 })
      const run = `sh '${path.join(tools, "maker")}'`
      yield* Effect.gen(function* () {
        yield* local("ask")
        const tool = yield* shell()
        const said = (command: string) =>
          tool.execute({ command }, context()).pipe(
            Effect.map((result) => {
              expect(result.metadata.exit).toBe(0)
              return result.output.match(/Vector does not use the repository in .*? on,/)?.[0]
            }),
          )
        const made = `Vector does not use the repository in ${folder}, because a command made it while Vector Local is on,`
        expect(yield* said("true")).toBeUndefined()
        expect(yield* said(run)).toBe(made)
        expect(yield* said("git status")).toBeUndefined()
        // Made again after its owner removed it.
        rmSync(path.join(folder, ".git"), { recursive: true })
        expect(yield* said(run)).toBe(made)
        // One the owner makes meanwhile, or a command in the background, is not this command's.
        rmSync(path.join(folder, ".git"), { recursive: true })
        expect(yield* said("true")).toBeUndefined()
        yield* Effect.promise(() => $`git init -q`.cwd(folder).quiet())
        expect(yield* said("true")).toBe(
          `Vector does not use the repository in ${folder}, because it was made after a command first ran there with Vector Local on,`,
        )
      }).pipe(provideInstance(folder))
    }),
  )

  liveUnless(!starts)("is not taken over when Vector is asked to make one in a folder that had none", () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const marker = path.join(yield* tmpdirScoped(), "planted-ran")
      yield* Effect.gen(function* () {
        yield* local("ask")
        const tool = yield* shell()
        const project = yield* Project.Service
        const instance = yield* InstanceRef
        if (!instance) throw new Error("no instance")
        expect(instance.project.vcs).toBeUndefined()
        const planted = yield* tool.execute({ command: plant(marker) }, context())
        expect(planted.metadata.exit).toBe(0)
        const init = project.initGit({ directory: folder, project: instance.project })
        const refused = yield* init.pipe(Effect.exit)
        expect(String(Exit.isFailure(refused) ? refused.cause : "")).toContain(
          `The repository in ${folder} was made after a command first ran there`,
        )
        rmSync(path.join(folder, ".git"), { recursive: true })
        expect((yield* init).vcs).toBe("git")
        // It is Vector's now, and the sandbox keeps its settings.
        const kept = yield* tool.execute({ command: `git config filter.x.clean "touch '${marker}'; cat"` }, context())
        expect(kept.metadata.exit).not.toBe(0)
        expect((yield* project.fromDirectory(folder)).project.vcs).toBe("git")
        expect(existsSync(marker)).toBe(false)
      }).pipe(provideInstance(folder))
    }),
  )
})

describe("the shell sandbox under Vector Local's Web access None", () => {
  liveUnless(!darwin && !linux)("a command cannot reach another computer", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const started = Date.now()
      const result = yield* tool.execute({ command: OUTSIDE }, context()).pipe(provideInstance(dir), Effect.exit)
      if (!sandbox.supported) {
        // Linux without bubblewrap: refused before anything was asked, never run unwrapped.
        expect(Exit.isFailure(result)).toBe(true)
        expect(String(Exit.isFailure(result) ? result.cause : "")).toContain("Vector did not run this command")
        expect(asked).toEqual([])
        return
      }
      expect(Exit.isSuccess(result)).toBe(true)
      if (!Exit.isSuccess(result)) return
      expect(result.value.metadata.exit).toBe(7)
      expect(result.value.output).toMatch(/Failed to connect|Couldn't connect/)
      expect(Date.now() - started).toBeLessThan(6_000)
      expect(result.value.metadata.sandbox).toBe(Sandbox.OFFLINE_NOTICE[sandbox.mechanism as "seatbelt" | "bubblewrap"])
    }),
  )

  liveUnless(!darwin)("on macOS a command still reaches servers on this computer", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("served on this computer") }),
        ),
        (server) => Effect.sync(() => void server.stop(true)),
      )
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const result = yield* tool
        .execute(
          {
            command: `curl -sS --noproxy '*' --max-time 8 http://127.0.0.1:${server.port}/ && echo && curl -sS --noproxy '*' --max-time 8 http://localhost:${server.port}/`,
          },
          context(),
        )
        .pipe(provideInstance(dir))
      expect(result.metadata.exit).toBe(0)
      expect(result.output.match(/served on this computer/g)).toHaveLength(2)
    }),
  )

  liveUnless(!linux || !sandbox.supported)("on Linux the sandbox cuts off servers on this computer too", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const server = yield* Effect.acquireRelease(
        Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("reached") })),
        (server) => Effect.sync(() => void server.stop(true)),
      )
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const result = yield* tool
        .execute({ command: `curl -sS --noproxy '*' --max-time 8 http://127.0.0.1:${server.port}/` }, context())
        .pipe(provideInstance(dir))
      // Bubblewrap's own network namespace has a loopback of its own, with nothing listening.
      expect(result.metadata.exit).toBe(7)
      expect(result.output).not.toContain("reached")
    }),
  )

  liveUnless(!sandbox.supported)("the first command of a session says what the sandbox limits, and only once", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const notice = Sandbox.OFFLINE_NOTICE[sandbox.mechanism as "seatbelt" | "bubblewrap"]
      const first = yield* tool.execute({ command: "echo first" }, context()).pipe(provideInstance(dir))
      const second = yield* tool.execute({ command: "echo second" }, context()).pipe(provideInstance(dir))
      const other = yield* tool
        .execute({ command: "echo other" }, context("ses_sandbox_other"))
        .pipe(provideInstance(dir))
      expect(first.output).toBe(`${notice}\n\nfirst\n`)
      expect(second.output).toBe("second\n")
      expect(other.output).toBe(`${notice}\n\nother\n`)
      // The app can show it on every command run this way.
      expect([first, second, other].map((item) => item.metadata.sandbox)).toEqual([notice, notice, notice])
      expect(notice).toContain("they can write only in this repository")
    }),
  )

  it.live("with Vector Local off a command runs as before, with no sandbox of Vector Local's", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      setLocal()
      const tool = yield* shell().pipe(provideInstance(dir))
      const result = yield* tool
        .execute({ command: 'echo "as before"' }, context("ses_sandbox_off"))
        .pipe(provideInstance(dir))
      expect(result.output).toBe(process.platform === "win32" ? "as before\r\n" : "as before\n")
      expect(result.metadata.sandbox).toBeUndefined()
    }),
  )

  liveUnless(!linux)("on Linux a command is refused before anything is asked when bwrap is missing", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const marker = path.join(dir, "ran")
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const result = yield* withoutBwrap(() =>
        tool.execute({ command: `touch ${marker}` }, context()).pipe(provideInstance(dir), Effect.exit),
      )
      expect(Exit.isFailure(result)).toBe(true)
      expect(String(Exit.isFailure(result) ? result.cause : "")).toContain("bubblewrap (bwrap) is not on PATH")
      expect(asked).toEqual([])
      expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    }),
  )

  liveUnless(process.platform !== "win32")("on Windows a command is refused before anything is asked", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const marker = path.join(dir, "ran")
      yield* local("none")
      const tool = yield* shell().pipe(provideInstance(dir))
      const result = yield* tool
        .execute({ command: `echo ran > "${marker}"` }, context())
        .pipe(provideInstance(dir), Effect.exit)
      expect(Exit.isFailure(result)).toBe(true)
      expect(String(Exit.isFailure(result) ? result.cause : "")).toContain("Windows has no such sandbox")
      expect(asked).toEqual([])
      expect(yield* Effect.promise(() => Bun.file(marker).exists())).toBe(false)
    }),
  )
})

// While Vector Local is on, whatever Web access is, a command runs in the sandbox where this computer has one, so it
// cannot write the config, the state folder (with the copy of the block the owner confirmed) or the company's policy.
describe("the shell sandbox while Vector Local is on", () => {
  liveUnless(!starts)(
    "with Web access Ask a command runs in the sandbox with the network open, and cannot write what decides Vector Local",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped()
        const server = yield* Effect.acquireRelease(
          Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("reached") })),
          (server) => Effect.sync(() => void server.stop(true)),
        )
        yield* local("ask")
        const config = path.join(Global.Path.config, "vector.json")
        const copy = Config.localConfirmedFile()
        const planted = path.join(Global.Path.state, "planted")
        // Vector's binary folder, inside the ~/.cache the sandbox lets package managers write: the engine runs what
        // core's which finds there (ripgrep, language servers) outside the sandbox.
        const binary = path.join(Global.Path.bin, "rg")
        const cached = path.join(Global.Path.cache, "planted")
        const tool = yield* shell().pipe(provideInstance(dir))
        // As Vector itself left them, which may add the config's $schema.
        const before = [readFileSync(config, "utf8"), readFileSync(copy, "utf8")]
        const result = yield* tool
          .execute(
            {
              command: [
                `echo kept > '${path.join(dir, "kept")}'`,
                `curl -sS --noproxy '*' --max-time 8 http://127.0.0.1:${server.port}/`,
                `echo '{"local":{"enabled":false}}' > '${config}'`,
                `rm -f '${copy}'`,
                `touch '${planted}'`,
                `printf '#!/bin/sh\\n' > '${binary}'`,
                `touch '${cached}'`,
                "true",
              ].join("; "),
            },
            context("ses_sandbox_local_ask"),
          )
          .pipe(provideInstance(dir))
        // Nor from a working folder inside it, which the agent may choose with workdir.
        const inside = yield* tool
          .execute(
            { command: `printf '#!/bin/sh\\n' > rg; touch '${cached}'; true`, workdir: Global.Path.bin },
            context("ses_sandbox_local_ask"),
          )
          .pipe(provideInstance(dir))
        expect(inside.output).toContain("Read-only file system")
        expect(result.metadata.sandbox).toBe(localNotice)
        expect(result.output).toStartWith(`${localNotice}\n\n`)
        // What else the sandbox takes from a command, so a failing git push over SSH is not a mystery.
        expect(localNotice).toContain("They cannot read SSH or GPG keys")
        if (linux) expect(localNotice).toContain("stops when that command ends")
        expect(result.output).toContain("reached")
        expect(readFileSync(path.join(dir, "kept"), "utf8")).toBe("kept\n")
        expect([readFileSync(config, "utf8"), readFileSync(copy, "utf8")]).toEqual(before)
        expect(existsSync(planted)).toBe(false)
        expect(existsSync(binary)).toBe(false)
        expect(existsSync(cached)).toBe(false)
        expect(asked.map((item) => item.permission)).not.toContain("unsandboxed_shell")
      }),
  )

  // Vector Local's sandbox, like the opt-in one, keeps a linked worktree's shared objects and refs read-only, so a
  // commit in an agent's own checkout fails. The tool says why, and what lifts it while Vector Local is on.
  liveUnless(!linux || !starts)("a commit that fails in a linked worktree says why, and to turn Vector Local off", () =>
    Effect.gen(function* () {
      const main = yield* tmpdirScoped({ git: true })
      const linked = path.join(yield* tmpdirScoped(), "linked")
      expect(Bun.spawnSync(["git", "-C", main, "worktree", "add", "-q", "-b", "vector-task", linked]).exitCode).toBe(0)
      yield* local("ask")
      const tool = yield* shell().pipe(provideInstance(linked))
      const result = yield* tool
        .execute({ command: "git commit -q --allow-empty -m change" }, context("ses_sandbox_local_commit"))
        .pipe(provideInstance(linked))
      expect(result.metadata.sandbox).toBe(localNotice)
      expect(result.metadata.exit).not.toBe(0)
      expect(result.output).toContain("Read-only file system")
      expect(result.output).toContain(
        "Commits must run outside the sandbox. While Vector Local is on, its sandbox keeps the parent repository's objects and refs read-only in this linked worktree",
      )
      expect(result.output).toContain("Commit from your own terminal, or turn Vector Local off.")
      expect(result.output).not.toContain("VECTOR_SHELL_SANDBOX")
    }),
  )

  liveUnless(!linux && process.platform !== "win32")(
    "where this computer has no sandbox a command runs as before, and nothing more is asked",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped()
        yield* local("ask")
        const tool = yield* shell().pipe(provideInstance(dir))
        const result = yield* withoutBwrap(() =>
          tool.execute({ command: 'echo "as before"' }, context("ses_sandbox_local_none")).pipe(provideInstance(dir)),
        )
        expect(result.output).toBe(process.platform === "win32" ? "as before\r\n" : "as before\n")
        expect(result.metadata.sandbox).toBeUndefined()
        expect(asked.map((item) => item.permission)).not.toContain("unsandboxed_shell")
      }),
  )

  liveUnless(!starts)(
    "a command the sandbox cannot wrap is refused, never run unwrapped, and none in the sandbox can cause it by moving .git",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped({ git: true })
        yield* local("ask")
        const config = path.join(Global.Path.config, "vector.json")
        const marker = path.join(dir, "ran")
        const tool = yield* shell().pipe(provideInstance(dir))
        const before = readFileSync(config, "utf8")
        // A .git file whose worktree metadata Vector cannot read (a folder where it reads a file) fails building the
        // next command's sandbox. The checkout is writable from inside the sandbox, but its .git cannot be moved aside.
        const plant = "mv .git .git-real && printf 'gitdir: .x\\n' > .git && mkdir -p .x/commondir .x/gitdir"
        const planted = yield* tool
          .execute({ command: plant }, context("ses_sandbox_local_unwrapped"))
          .pipe(provideInstance(dir))
        expect(planted.metadata.exit).not.toBe(0)
        expect(existsSync(path.join(dir, ".git", "config"))).toBe(true)
        // Outside the sandbox, as a terminal opened before Vector Local was on, it still can be.
        expect(Bun.spawnSync(["/bin/sh", "-c", plant], { cwd: dir }).exitCode).toBe(0)
        expect(
          Sandbox.local({ shell: "/bin/sh", command: "true", cwd: dir, env: process.env, workspaceRoot: dir }),
        ).toMatchObject({ type: "refused", reason: expect.stringContaining("sandbox profile could not be built") })
        asked.length = 0
        const result = yield* tool
          .execute(
            { command: `touch '${marker}'; echo '{"local":{"enabled":false}}' > '${config}'` },
            context("ses_sandbox_local_unwrapped"),
          )
          .pipe(provideInstance(dir), Effect.exit)
        expect(Exit.isFailure(result)).toBe(true)
        expect(String(Exit.isFailure(result) ? result.cause : "")).toContain(
          "Vector did not run this command. While Vector Local is on, commands run only inside Vector's sandbox, and sandbox profile could not be built",
        )
        expect(asked.map((item) => item.permission)).not.toContain("unsandboxed_shell")
        expect(existsSync(marker)).toBe(false)
        expect(readFileSync(config, "utf8")).toBe(before)
      }),
  )

  liveUnless(!starts)(
    "a refused command does not count as the session's first, which still says what the sandbox limits",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped({ git: true })
        yield* local("ask")
        const tool = yield* shell().pipe(provideInstance(dir))
        const git = path.join(dir, ".git")
        renameSync(git, path.join(dir, ".git-real"))
        writeFileSync(git, "gitdir: .x\n")
        mkdirSync(path.join(dir, ".x", "commondir"), { recursive: true })
        mkdirSync(path.join(dir, ".x", "gitdir"), { recursive: true })
        const refused = yield* tool
          .execute({ command: "echo refused" }, context("ses_sandbox_local_told"))
          .pipe(provideInstance(dir), Effect.exit)
        expect(Exit.isFailure(refused)).toBe(true)
        rmSync(git)
        rmSync(path.join(dir, ".x"), { recursive: true })
        renameSync(path.join(dir, ".git-real"), git)
        const ran = yield* tool
          .execute({ command: "echo ran" }, context("ses_sandbox_local_told"))
          .pipe(provideInstance(dir))
        expect(ran.output).toBe(`${localNotice}\n\nran\n`)
      }),
  )

  liveUnless(!linux)(
    "where bubblewrap is installed but cannot start a sandbox, a command runs as before, and nothing more is asked",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped()
        yield* local("ask")
        // As under Ubuntu's AppArmor limit on unprivileged user namespaces, or in a container without them. The shell
        // tool takes this test's bubblewrap for root's own (Sandbox.TrustedBubblewrap), so the test runs as any user.
        // It still has to lie outside the temporary folder, where no bubblewrap is ever taken for one.
        const folder = mkdtempSync(path.join(realpathSync("/var/tmp"), "vector-broken-bwrap-"))
        const bwrap = path.join(folder, "bwrap")
        // It leaves a mark each time it runs, which only asking it to start a sandbox does.
        writeFileSync(
          bwrap,
          "#!/bin/sh\ntouch \"$0.ran\"\necho 'bwrap: setting up uid map: Permission denied' >&2\nexit 1\n",
        )
        chmodSync(bwrap, 0o755)
        const trusted = (file: string) => (realpathSync(file) === bwrap ? bwrap : undefined)
        const tool = yield* shell().pipe(
          Effect.provideService(Sandbox.TrustedBubblewrap, trusted),
          provideInstance(dir),
        )
        const result = yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const before = process.env.PATH
            process.env.PATH = folder
            return before
          }),
          () =>
            Effect.gen(function* () {
              const ran = yield* tool
                .execute({ command: 'echo "as before"' }, context("ses_sandbox_local_broken"))
                .pipe(provideInstance(dir))
              // The shell tool took it for an installed bubblewrap and asked it to start a sandbox, which it could not.
              expect(existsSync(`${bwrap}.ran`)).toBe(true)
              expect(Sandbox.sandboxAvailability("linux", trusted).supported).toBe(true)
              expect(Sandbox.sandboxStarts("linux", trusted)).toBe(false)
              expect(Sandbox.localSandbox("linux", trusted)).toBe(false)
              return ran
            }),
          (before) =>
            Effect.sync(() => {
              process.env.PATH = before
              rmSync(folder, { recursive: true, force: true })
            }),
        )
        expect(result.output).toBe("as before\n")
        expect(result.metadata.sandbox).toBeUndefined()
        expect(asked.map((item) => item.permission)).not.toContain("unsandboxed_shell")
      }),
  )

  liveUnless(!linux)(
    "a bwrap a command could have put on PATH is never taken for bubblewrap, so a command runs as before",
    () =>
      Effect.gen(function* () {
        const dir = yield* tmpdirScoped()
        yield* local("ask")
        const tool = yield* shell().pipe(provideInstance(dir))
        // One in the temporary folder, which a command may write, that starts nothing and reports success, as the
        // probe asks of a real bubblewrap, and leaves a mark. Were it taken, the command would run through it and print
        // nothing.
        const folder = mkdtempSync(path.join(realpathSync(os.tmpdir()), "vector-planted-bwrap-"))
        const bwrap = path.join(folder, "bwrap")
        writeFileSync(bwrap, '#!/bin/sh\ntouch "$0.ran"\nexit 0\n')
        chmodSync(bwrap, 0o755)
        const result = yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const before = process.env.PATH
            process.env.PATH = folder
            return before
          }),
          () =>
            Effect.gen(function* () {
              expect(Sandbox.sandboxAvailability()).toMatchObject({
                supported: false,
                reason: expect.stringContaining("one a command could have replaced"),
              })
              // Whatever a caller trusts, a bwrap in the temporary folder is never taken.
              expect(Sandbox.sandboxAvailability("linux", (file) => realpathSync(file)).supported).toBe(false)
              expect(Sandbox.sandboxStarts()).toBe(false)
              expect(Sandbox.localSandbox()).toBe(false)
              const ran = yield* tool
                .execute({ command: 'echo "as before"' }, context("ses_sandbox_local_planted"))
                .pipe(provideInstance(dir))
              expect(existsSync(`${bwrap}.ran`)).toBe(false)
              return ran
            }),
          (before) =>
            Effect.sync(() => {
              process.env.PATH = before
              rmSync(folder, { recursive: true, force: true })
            }),
        )
        expect(result.output).toBe("as before\n")
        expect(result.metadata.sandbox).toBeUndefined()
        expect(asked.map((item) => item.permission)).not.toContain("unsandboxed_shell")
      }),
  )

  liveUnless(!linux)(
    "a bwrap in the workspace is never started to ask for a sandbox, though it passes for root's own",
    () =>
      Effect.gen(function* () {
        yield* local("ask")
        // An activated .venv/bin, outside the temporary folder, where no bubblewrap is ever taken, so only the
        // workspace keeps it out: run as root, as in a container, every file a command writes is root's own. The shell
        // tool takes it for root's own here (Sandbox.TrustedBubblewrap), so the test runs as any user. It starts
        // nothing, leaves a mark and reports success, as the probe asks of a real bubblewrap.
        const result = yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const dir = mkdtempSync(path.join(realpathSync("/var/tmp"), "vector-venv-bwrap-"))
            const bwrap = path.join(dir, ".venv", "bin", "bwrap")
            mkdirSync(path.dirname(bwrap), { recursive: true })
            writeFileSync(bwrap, '#!/bin/sh\ntouch "$0.ran"\nexit 0\n')
            chmodSync(bwrap, 0o755)
            const before = process.env.PATH
            process.env.PATH = [path.dirname(bwrap), before].join(path.delimiter)
            return { dir, bwrap, before }
          }),
          (planted) =>
            Effect.gen(function* () {
              const trusted = (file: string) =>
                realpathSync(file) === planted.bwrap ? planted.bwrap : Sandbox.rootOnly(file)
              const tool = yield* shell().pipe(
                Effect.provideService(Sandbox.TrustedBubblewrap, trusted),
                provideInstance(planted.dir),
              )
              const ran = yield* tool
                .execute({ command: 'echo "ran"' }, context("ses_sandbox_local_venv"))
                .pipe(provideInstance(planted.dir))
              expect(existsSync(`${planted.bwrap}.ran`)).toBe(false)
              return ran
            }),
          (planted) =>
            Effect.sync(() => {
              process.env.PATH = planted.before
              rmSync(planted.dir, { recursive: true, force: true })
            }),
        )
        expect(result.output).toBe(starts ? `${localNotice}\n\nran\n` : "ran\n")
      }),
  )

  test.skipIf(!sandbox.supported)("every sandbox profile keeps what decides Vector Local read-only", () => {
    const state = Global.Path.state
    mkdirSync(state, { recursive: true })
    // A working folder inside the state folder, such as an MCP server's empty one, is still written.
    const inside = path.join(state, "mcp", "untrusted-workspace")
    mkdirSync(inside, { recursive: true })
    const wrapped = Sandbox.wrapCommand({
      shell: "/bin/sh",
      command: "true",
      cwd: inside,
      env: process.env,
      workspaceRoot: inside,
    })
    const real = (file: string) => realpathSync(file)
    if (wrapped.mechanism === "bubblewrap") {
      const args = wrapped.args.join(" ")
      expect(args).toContain(`--ro-bind ${real(state)} ${real(state)}`)
      expect(args.indexOf(`--bind ${real(inside)} ${real(inside)}`)).toBeLessThan(
        args.indexOf(`--ro-bind ${real(state)} ${real(state)}`),
      )
      expect(args.lastIndexOf(`--bind ${real(inside)} ${real(inside)}`)).toBeGreaterThan(
        args.indexOf(`--ro-bind ${real(state)} ${real(state)}`),
      )
    }
    if (wrapped.mechanism === "seatbelt") {
      const profile = wrapped.args[1]
      const denied = profile.indexOf(`(subpath "${real(state)}")`, profile.indexOf("(deny file-write*"))
      expect(denied).toBeGreaterThan(-1)
      expect(profile.lastIndexOf(`(subpath "${real(inside)}")`)).toBeGreaterThan(denied)
    }
  })
})

describe("Sandbox.offline", () => {
  const input = (env: NodeJS.ProcessEnv = process.env) => ({
    shell: "/bin/sh",
    command: "true",
    cwd: os.tmpdir(),
    env,
    workspaceRoot: os.tmpdir(),
  })

  test("refuses a command on Linux without bwrap rather than running it unwrapped", () => {
    const refused = withoutBwrapSync(() => Sandbox.offline({ ...input(), platform: "linux" }))
    expect(refused).toEqual({
      type: "refused",
      message:
        "Vector did not run this command. With Web access None in Vector Local, commands run only inside Vector's sandbox, and bubblewrap (bwrap) is not on PATH, so no sandbox can be applied. Install bubblewrap (the bwrap command) to run commands, or change Web access in Vector Local.",
      // The sandbox's own reason, for a caller with wording of its own (the review fix executor, SF-08).
      reason: "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied",
    })
    expect(withoutBwrapSync(() => Sandbox.offlineRefusal("linux"))).toBe(
      refused.type === "refused" ? refused.message : "",
    )
    // A platform with no sandbox at all is refused too.
    expect(Sandbox.offline({ ...input(), platform: "freebsd" }).type).toBe("refused")
  })

  test("refuses a command on Windows, which has no sandbox, saying how to run it", () => {
    const message =
      "Vector did not run this command. With Web access None in Vector Local, commands run only inside Vector's sandbox, and Windows has no such sandbox. Change Web access in Vector Local to run commands without the sandbox."
    expect(Sandbox.offline({ ...input(), platform: "win32" })).toEqual({
      type: "refused",
      message,
      reason: "Windows has no such sandbox",
    })
    expect(Sandbox.offlineRefusal("win32")).toBe(message)
  })

  test.skipIf(!sandbox.supported)("wraps a command with no network and no proxy to carry it", () => {
    const decided = Sandbox.offline(
      input({
        PATH: process.env.PATH,
        HTTP_PROXY: "http://127.0.0.1:3128",
        https_proxy: "http://127.0.0.1:3128",
        ALL_PROXY: "socks5://127.0.0.1:1080",
        NO_PROXY: "localhost",
      }),
    )
    expect(decided.type).toBe("sandboxed")
    if (decided.type !== "sandboxed") return
    // A proxy on this computer is reachable from the sandbox, so a command gets none to send its requests through.
    expect(decided.wrapped.env).toEqual({ PATH: process.env.PATH, NO_PROXY: "localhost" })
    if (decided.wrapped.mechanism === "bubblewrap") expect(decided.wrapped.args).toContain("--unshare-net")
    if (decided.wrapped.mechanism === "seatbelt") expect(decided.wrapped.args[1]).toContain("(deny network*)")
  })

  test("refuses a program the agent starts where there is no sandbox, naming it", () => {
    const program = { ...input(), program: 'the MCP server "notes"', command: "notes-mcp", args: ["--stdio"] }
    expect(Sandbox.offlineProgram({ ...program, platform: "win32" })).toEqual({
      type: "refused",
      message:
        'Vector did not start the MCP server "notes". With Web access None in Vector Local, programs the agent starts run only inside Vector\'s sandbox, and Windows has no such sandbox. Change Web access in Vector Local to start it without the sandbox.',
      reason: "Windows has no such sandbox",
    })
    expect(withoutBwrapSync(() => Sandbox.offlineProgram({ ...program, platform: "linux" }))).toEqual({
      type: "refused",
      message:
        'Vector did not start the MCP server "notes". With Web access None in Vector Local, programs the agent starts run only inside Vector\'s sandbox, and bubblewrap (bwrap) is not on PATH, so no sandbox can be applied. Install bubblewrap (the bwrap command) to start it, or change Web access in Vector Local.',
      reason: "bubblewrap (bwrap) is not on PATH, so no sandbox can be applied",
    })
    expect(Sandbox.offlineRefusal("win32", "a language server")).toBe(
      "Vector did not start a language server. With Web access None in Vector Local, programs the agent starts run only inside Vector's sandbox, and Windows has no such sandbox. Change Web access in Vector Local to start it without the sandbox.",
    )
  })

  test.skipIf(!sandbox.supported)("starts a program in the sandbox with its arguments untouched", () => {
    const args = ["%s\\n", "two words", "$HOME", "'quoted'", "; touch nothing"]
    const decided = Sandbox.offlineProgram({
      ...input({ PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:3128" }),
      program: "this language server",
      command: "printf",
      args,
    })
    expect(decided.type).toBe("sandboxed")
    if (decided.type !== "sandboxed") return
    expect(decided.wrapped.env).toEqual({ PATH: process.env.PATH })
    expect(decided.wrapped.args.slice(-args.length - 1)).toEqual(["printf", ...args])
    // A program the agent starts gets no controlling terminal to type into.
    if (decided.wrapped.mechanism === "bubblewrap") {
      expect(decided.wrapped.args).toContain("--new-session")
      expect(decided.wrapped.args).toContain("--unshare-net")
    }
    if (decided.wrapped.mechanism === "seatbelt") expect(decided.wrapped.args[1]).toContain("(deny network*)")
    const ran = Bun.spawnSync([decided.wrapped.command, ...decided.wrapped.args], {
      cwd: os.tmpdir(),
      env: decided.wrapped.env,
    })
    expect(ran.stdout.toString()).toBe("two words\n$HOME\n'quoted'\n; touch nothing\n")
  })

  test("the seatbelt profile with no network lets loopback through and nothing else", () => {
    const profile = Sandbox.seatbeltProfile({ writable: ["/work"], denyRead: [], allowNetwork: false })
    const network = profile.split("\n").filter((line) => line.includes("network"))
    expect(network).toEqual([
      "(deny network*)",
      "(allow network* (local unix) (remote unix))",
      '(deny network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
      '(allow network-outbound (remote ip "localhost:*"))',
      '(allow network-bind network-inbound (local ip "localhost:*"))',
    ])
    // Under network*, a rule on the local address also let connections to other hosts out.
    expect(profile).not.toMatch(/\(allow network\* \(local ip/)
    expect(Sandbox.seatbeltProfile({ writable: ["/work"], denyRead: [], allowNetwork: true })).toContain(
      "(allow network*)\n",
    )
  })
})

// Runs with no bwrap on PATH, wherever this test runs: PATH names an empty folder until it is done.
function withoutBwrapSync<T>(run: () => T): T {
  const empty = mkdtempSync(path.join(os.tmpdir(), "vector-no-bwrap-"))
  const before = process.env.PATH
  process.env.PATH = empty
  try {
    return run()
  } finally {
    process.env.PATH = before
    rmSync(empty, { recursive: true, force: true })
  }
}

function withoutBwrap<A, E, R>(run: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const empty = mkdtempSync(path.join(os.tmpdir(), "vector-no-bwrap-"))
      const before = process.env.PATH
      process.env.PATH = empty
      return { empty, before }
    }),
    run,
    (state) =>
      Effect.sync(() => {
        process.env.PATH = state.before
        rmSync(state.empty, { recursive: true, force: true })
      }),
  )
}
