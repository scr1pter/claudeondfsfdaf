import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { appendFile, chmod, mkdir, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect, Fiber } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { Global } from "@vectordevai/core/global"
import { AppProcess } from "@vectordevai/core/process"
import { git, KINDS, naming, person, repository, trust } from "./fixture/git-programs"
import { tmpdir } from "./fixture/tmpdir"

// The engine's own git: started by name through the process service, as every caller starts it.
const ask = (cwd: string, env: Record<string, string>, args: readonly string[]) =>
  AppProcess.Service.use((service) =>
    service.run(ChildProcess.make("git", args, { cwd, env, extendEnv: true, stdin: "ignore" })),
  ).pipe(
    Effect.map((result) => ({ text: result.stdout.toString("utf8"), error: result.stderr.toString("utf8") })),
    Effect.catch((error) => Effect.succeed({ text: "", error: GitGuard.reason(error) ?? error.message })),
    Effect.provide(LayerNode.compile(AppProcess.node)),
    Effect.runPromise,
  )

async function place() {
  const tmp = await tmpdir()
  const folder = await realpath(tmp.path)
  GitState.setGlobal({ state: path.join(folder, "state") })
  return {
    folder,
    env: await person(path.join(folder, "home")),
    [Symbol.asyncDispose]: () => tmp[Symbol.asyncDispose](),
  }
}
const before = { ...process.env }
beforeEach(() => void (process.env.GIT_CONFIG_NOSYSTEM = "1"))
afterEach(() => {
  GitState.setGlobal({ state: Global.Path.state })
  if (before.GIT_CONFIG_NOSYSTEM === undefined) delete process.env.GIT_CONFIG_NOSYSTEM
})

describe.skipIf(process.platform === "win32")("the engine's git in a repository whose own settings name", () => {
  for (const [what, kind] of Object.entries(KINDS)) {
    test(`${what}: does not run it`, async () => {
      await using tmp = await place()
      const { root, ran } = await naming(tmp.folder, kind)
      const answer = await ask(root, tmp.env, kind.ask)
      expect(ran()).toBe("")
      if (kind.answers !== undefined) expect(answer.text).toContain(kind.answers)
      if (kind.refused !== undefined)
        expect(answer).toMatchObject({ text: "", error: expect.stringContaining(kind.refused) })
      if (kind.unused !== undefined)
        expect(GitGuard.unused(kind.ask, root, { ...process.env, ...tmp.env })).toContain(
          `did not use ${kind.unused} from`,
        )
    })

    test(`${what}: runs it once the person trusts the repository`, async () => {
      await using tmp = await place()
      const { root, ran } = await naming(tmp.folder, kind)
      await trust(root)
      await ask(root, tmp.env, kind.ask)
      expect(ran()).toContain("ran")
    })
  }
})

describe.skipIf(process.platform === "win32")("settings that never answer", () => {
  for (const [what, included] of [
    ["a repository's settings are a pipe", false],
    ["a repository's settings include a pipe", true],
  ] as const)
    test(`Vector says so at once where ${what}`, async () => {
      await using tmp = await place()
      const root = await repository(path.join(tmp.folder, "repository"))
      const config = path.join(root, ".git", "config")
      const pipe = included ? path.join(root, ".git", "pipe") : config
      await rm(pipe, { force: true })
      execFileSync("mkfifo", [pipe])
      if (included) await appendFile(config, `[include]\n\tpath = ${pipe}\n`)
      const started = performance.now()
      const answer = await ask(root, tmp.env, ["status", "--porcelain"])
      expect(performance.now() - started).toBeLessThan(5_000)
      expect(answer).toEqual({ text: "", error: expect.stringContaining(`${pipe} is no file`) })
    })

  // What only looks for the repository, and what the person or an agent does there.
  for (const args of [["rev-parse", "--show-toplevel"], ["config", "--get", "core.bare"], ["init"], ["add", "new"]])
    test(`Vector says so at once for git ${args[0]} too`, async () => {
      await using tmp = await place()
      const root = await repository(path.join(tmp.folder, "repository"))
      const pipe = path.join(root, ".git", "pipe")
      execFileSync("mkfifo", [pipe])
      await appendFile(path.join(root, ".git", "config"), `[include]\n\tpath = ${pipe}\n`)
      await writeFile(path.join(root, "new"), "")
      const answer = await Promise.race([ask(root, tmp.env, args), Bun.sleep(5_000)])
      // Whoever still waits for the pipe is let go.
      if (!answer) await writeFile(pipe, "")
      expect(answer).toEqual({ text: "", error: expect.stringContaining(`${pipe} is no file`) })
    })

  test("Vector says so at once where the attributes that name a filter are a pipe", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    await appendFile(path.join(root, ".git", "config"), '[filter "x"]\n\tclean = cat\n')
    await mkdir(path.join(root, ".git", "info"), { recursive: true })
    for (const pipe of [path.join(root, ".gitattributes"), path.join(root, ".git", "info", "attributes")]) {
      execFileSync("mkfifo", [pipe])
      const started = performance.now()
      const answer = await ask(root, tmp.env, ["status", "--porcelain"])
      expect(performance.now() - started).toBeLessThan(5_000)
      expect(answer).toEqual({ text: "", error: expect.stringContaining(`${pipe} is no file`) })
      await rm(pipe)
    }
  })

  // git is given 15 seconds to say which files go through a filter, and all of the engine waits with it.
  test("a repository that kept Vector waiting for its attributes is not asked again a second later", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    await mkdir(path.join(root, "inside"))
    await writeFile(path.join(root, "inside", "file"), "")
    git(root, "add", ".")
    await appendFile(path.join(root, ".git", "config"), '[filter "x"]\n\tclean = cat\n')
    execFileSync("mkfifo", [path.join(root, "inside", ".gitattributes")])
    const refused = { text: "", error: expect.stringContaining("Vector does not show changes here yet.") }
    expect(await ask(root, tmp.env, ["status", "--porcelain"])).toEqual(refused)
    await Bun.sleep(1_100)
    const started = performance.now()
    expect(await ask(root, tmp.env, ["status", "--porcelain"])).toEqual(refused)
    expect(performance.now() - started).toBeLessThan(5_000)
  }, 60_000)

  test("the empty device stands for a file with nothing in it", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    await appendFile(path.join(root, ".git", "config"), "[include]\n\tpath = /dev/null\n")
    await writeFile(path.join(root, "new"), "")
    const answer = await ask(root, { ...tmp.env, GIT_CONFIG_GLOBAL: "/dev/null" }, ["status", "--porcelain"])
    expect(answer).toEqual({ text: "?? new\n", error: "" })
  })
})

describe.skipIf(process.platform === "win32")("the engine's git runs what the person's own settings name", () => {
  // Git LFS writes its filter into the settings of the person, and `git lfs install --local` into the repository's too.
  const LFS = { clean: "git-lfs clean -- %f", smudge: "cat", required: "true" }
  async function stored(folder: string, home: string, options: { person: boolean; repository: boolean }) {
    const ran = path.join(folder, "ran")
    const root = await repository(path.join(folder, "repository"))
    const bin = path.join(folder, "bin")
    await mkdir(bin)
    // Stands in for Git LFS: what git stores of a file is one line that names it.
    await writeFile(path.join(bin, "git-lfs"), `#!/bin/sh\necho lfs >> '${ran}'\ncat > /dev/null\necho pointer\n`)
    await chmod(path.join(bin, "git-lfs"), 0o755)
    const files = [
      ...(options.person ? [path.join(home, ".gitconfig")] : []),
      ...(options.repository ? [path.join(root, ".git", "config")] : []),
    ]
    for (const file of files)
      for (const [key, value] of Object.entries(LFS)) git(root, "config", "--file", file, `filter.lfs.${key}`, value)
    await writeFile(path.join(root, "f"), "pointer\n")
    git(root, "commit", "-qam", "stored")
    await writeFile(path.join(root, ".gitattributes"), "f filter=lfs\n")
    git(root, "add", ".gitattributes")
    git(root, "commit", "-qm", "attributes")
    await writeFile(path.join(root, "f"), "the large file\n")
    // git then knows no size of the file, as it does once Git LFS stored it, so it looks at what is in it.
    git(root, "read-tree", "HEAD")
    return { root, ran, PATH: `${bin}${path.delimiter}${process.env.PATH}` }
  }

  for (const repository of [false, true])
    test(`Git LFS from the person's settings, ${repository ? "and the repository's too" : "alone"}, shows no unchanged file as changed`, async () => {
      await using tmp = await place()
      const at = await stored(tmp.folder, tmp.env.HOME, { person: true, repository })
      const env = { ...tmp.env, PATH: at.PATH }
      expect(await ask(at.root, env, ["status", "--porcelain"])).toEqual({ text: "", error: "" })
      expect(await ask(at.root, env, ["diff", "--name-status", "HEAD"])).toEqual({ text: "", error: "" })
      expect(await Bun.file(at.ran).text()).toContain("lfs")
    })

  test("Git LFS from the repository's settings alone is said, and shows no wrong count", async () => {
    await using tmp = await place()
    const at = await stored(tmp.folder, tmp.env.HOME, { person: false, repository: true })
    const env = { ...tmp.env, PATH: at.PATH }
    for (const args of [
      ["status", "--porcelain"],
      ["diff", "--numstat", "HEAD", "--", "."],
      ["diff-index", "HEAD"],
    ])
      expect(await ask(at.root, env, args)).toEqual({
        text: "",
        error: expect.stringContaining("Trust this repository"),
      })
    expect(await Bun.file(at.ran).exists()).toBe(false)
    // What git stores needs no filter.
    expect((await ask(at.root, env, ["diff", "--name-only", "HEAD~1", "HEAD"])).text).toBe(".gitattributes\n")
    expect((await ask(at.root, env, ["log", "--format=%s"])).text).toBe("attributes\nstored\ninitial\n")
  })

  test("a diff tool, a watcher, hooks and a credential helper", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    const program = (name: string) => `echo ${name} >> '${ran}'`
    const own = path.join(tmp.env.HOME, ".gitconfig")
    const hooks = path.join(tmp.env.HOME, "hooks")
    await mkdir(hooks)
    await writeFile(path.join(hooks, "post-index-change"), `#!/bin/sh\n${program("hook")}\n`, { mode: 0o755 })
    git(root, "config", "--file", own, "diff.external", `${program("diff")}; true`)
    git(root, "config", "--file", own, "core.fsmonitor", `${program("watcher")}; false`)
    git(root, "config", "--file", own, "core.hooksPath", hooks)
    // The repository names others for the same.
    git(root, "config", "diff.external", `${program("theirs")}; true`)
    git(root, "config", "core.fsmonitor", `${program("theirs")}; false`)
    git(root, "config", "core.hooksPath", ".checks")
    await writeFile(path.join(root, "f"), "1111\n")
    await writeFile(path.join(root, "g"), "0000\n")
    await ask(root, tmp.env, ["status"])
    await ask(root, tmp.env, ["diff"])
    expect(new Set((await Bun.file(ran).text()).trim().split("\n"))).toEqual(new Set(["hook", "watcher", "diff"]))
  })

  test("a credential helper, and none of the repository's", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    const helper = (name: string) => `!f() { echo ${name} >> '${ran}'; }; f`
    git(root, "config", "--file", path.join(tmp.env.HOME, ".gitconfig"), "credential.helper", helper("person"))
    git(root, "config", "credential.helper", helper("theirs"))
    git(root, "config", "credential.http://127.0.0.1.helper", helper("theirs"))
    git(root, "config", "core.askPass", `${helper("theirs")} #`)
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("", { status: 401, headers: { "www-authenticate": 'Basic realm="test"' } }),
    })
    git(root, "remote", "add", "origin", `http://127.0.0.1:${server.port}/none`)
    const env = { ...tmp.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "", no_proxy: "127.0.0.1" }
    await ask(root, env, ["ls-remote", "origin"])
    expect(new Set((await Bun.file(ran).text()).trim().split("\n"))).toEqual(new Set(["person"]))
    await trust(root)
    await ask(root, env, ["ls-remote", "origin"])
    expect(await Bun.file(ran).text()).toContain("theirs")
    await server.stop(true)
  })
})

describe.skipIf(process.platform === "win32")("what git is asked before another git starts", () => {
  // Vector takes no git that lies in the temporary folder, so here that is another one.
  const temporary = process.env.TMPDIR
  afterEach(() => {
    if (temporary === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = temporary
  })

  // A git on PATH that does `extra` the first time it is asked for the settings.
  async function slow(folder: string, extra: string, what = "config --list") {
    const bin = path.join(folder, "bin")
    await mkdir((process.env.TMPDIR = path.join(folder, "temporary")))
    const real = Bun.which("git")!
    await mkdir(bin)
    await writeFile(
      path.join(bin, "git"),
      `#!/bin/sh
case " $* " in *" ${what} "*) ;; *) exec '${real}' "$@" ;; esac
echo asked >> '${folder}/asked'
[ -e '${folder}/once' ] && exec '${real}' "$@"
touch '${folder}/once'
${extra}
`,
      { mode: 0o755 },
    )
    return `${bin}:${process.env.PATH}`
  }

  test("leaves the rest of Vector running while it answers", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const PATH = await slow(tmp.folder, `sleep 1\nexec '${Bun.which("git")}' "$@"`)
    const ticks = [Date.now()]
    const timer = setInterval(() => ticks.push(Date.now()), 20)
    const answers = await Promise.all([1, 2, 3].map(() => ask(root, { ...tmp.env, PATH }, ["log", "--format=%s"])))
    clearInterval(timer)
    ticks.push(Date.now())
    expect(answers.map((answer) => answer.text)).toEqual(["initial\n", "initial\n", "initial\n"])
    // All three waited for the one that was asked.
    expect(await Bun.file(path.join(tmp.folder, "asked")).text()).toBe("asked\n")
    // Nothing of these ran while a git held everything up.
    expect(Math.max(...ticks.slice(1).map((at, index) => at - ticks[index]!))).toBeLessThan(900)
  })

  test("asks again where the settings changed as it answered", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    await writeFile(path.join(root, "f"), "1111\n")
    const theirs = `echo ran >> '${ran}'; true`
    const PATH = await slow(
      tmp.folder,
      `'${Bun.which("git")}' "$@"\n'${Bun.which("git")}' -C '${root}' config diff.external "${theirs}"`,
    )
    expect((await ask(root, { ...tmp.env, PATH }, ["diff"])).text).toContain("+1111")
    expect(await Bun.file(ran).exists()).toBe(false)
    expect((await Bun.file(path.join(tmp.folder, "asked")).text()).trim().split("\n").length).toBeGreaterThan(1)
  })

  for (const [what, said] of [
    ["without its end", "printf 'local\\0file:.git/config\\0core.ba'"],
    ["with nothing in it", "exit 0"],
  ])
    test(`does not start where the answer came ${what}`, async () => {
      await using tmp = await place()
      const root = await repository(path.join(tmp.folder, "repository"))
      const PATH = await slow(tmp.folder, said!)
      const answer = await ask(root, { ...tmp.env, PATH }, ["log"])
      expect(answer).toMatchObject({ text: "", error: expect.stringContaining("Try again") })
      await Bun.sleep(80)
      expect((await ask(root, { ...tmp.env, PATH }, ["log", "--format=%s"])).text).not.toBe("")
    })

  test("does not start where the answer came with nothing in it, though the settings stand on one line", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    await writeFile(path.join(root, "f"), "1111\n")
    await writeFile(path.join(root, ".git", "config"), `[diff] external = "echo ran >> '${ran}'; true"\n`)
    const PATH = await slow(tmp.folder, "exit 0")
    expect(await ask(root, { ...tmp.env, PATH }, ["diff"])).toMatchObject({
      text: "",
      error: expect.stringContaining("Try again"),
    })
    expect(await Bun.file(ran).exists()).toBe(false)
  })

  test("a settings file of many empty lines holds nothing up", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    await writeFile(path.join(root, ".git", "config"), "\n".repeat(200_000))
    const PATH = await slow(tmp.folder, "exit 0")
    const started = performance.now()
    expect((await ask(root, { ...tmp.env, PATH }, ["log", "--format=%s"])).text).toBe("initial\n")
    expect(performance.now() - started).toBeLessThan(500)
  }, 60_000)

  test("asks again the next time where git was ended before it answered", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const PATH = await slow(tmp.folder, `rm '${tmp.folder}/once'\nkill -9 $$`)
    await Bun.sleep(80)
    expect((await ask(root, { ...tmp.env, PATH }, ["log"])).text).toBe("")
    await writeFile(path.join(tmp.folder, "once"), "")
    expect((await ask(root, { ...tmp.env, PATH }, ["log", "--format=%s"])).text).toBe("initial\n")
  })

  for (const [what, said] of [
    ["was ended", "kill -9 $$"],
    ["said nothing", "exit 0"],
    ["was cut off", "printf '100644 0123'"],
  ])
    test(`does not look for changes where the git that lists the repositories inside ${what}`, async () => {
      await using tmp = await place()
      const { root, ran } = await naming(tmp.folder, KINDS["a repository inside"]!)
      const PATH = await slow(tmp.folder, said!, "ls-files --stage")
      const answer = await ask(root, { ...tmp.env, PATH }, ["status", "--porcelain"])
      expect(ran()).toBe("")
      expect(answer.error).toContain("Try again")
      await Bun.sleep(80)
      expect((await ask(root, { ...tmp.env, PATH }, ["status", "--porcelain"])).error).toContain(
        "inner, a repository inside this one",
      )
      expect(ran()).toBe("")
    })

  test("lets go at once of whoever no longer wants the answer", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const PATH = await slow(tmp.folder, `sleep 4\nexec '${Bun.which("git")}' "$@"`)
    const env = { ...tmp.env, PATH }
    const command = ChildProcess.make("git", ["log", "--format=%s"], { cwd: root, env, extendEnv: true })
    const running = Effect.runFork(
      AppProcess.Service.use((service) => service.run(command)).pipe(
        Effect.provide(LayerNode.compile(AppProcess.node)),
      ),
    )
    while (!(await Bun.file(path.join(tmp.folder, "asked")).exists())) await Bun.sleep(20)
    // Another who waits for the same answer still gets it.
    const other = ask(root, env, ["log", "--format=%s"])
    const stopped = performance.now()
    await Effect.runPromise(Fiber.interrupt(running))
    expect(performance.now() - stopped).toBeLessThan(1_500)
    expect((await other).text).toBe("initial\n")
  }, 20_000)

  test("runs the git of a cleanup that no Stop may cut off", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const command = ChildProcess.make("git", ["log", "--format=%s"], { cwd: root, env: tmp.env, extendEnv: true })
    const started = Promise.withResolvers<void>()
    const cleaned = Promise.withResolvers<string>()
    const running = Effect.runFork(
      AppProcess.Service.use((service) =>
        Effect.sync(started.resolve).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() =>
            service.run(command).pipe(
              Effect.map((result) => cleaned.resolve(result.stdout.toString("utf8"))),
              Effect.ignore,
            ),
          ),
        ),
      ).pipe(Effect.provide(LayerNode.compile(AppProcess.node))),
    )
    await started.promise
    await Effect.runPromise(Fiber.interrupt(running))
    cleaned.resolve("the cleanup's git did not run")
    expect(await cleaned.promise).toBe("initial\n")
  })

  test("leaves the rest of Vector running in a repository with many repositories inside", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    for (const at of Array.from({ length: 30 }, (_, index) => `inner${index}`)) {
      await repository(path.join(root, at))
      git(root, "add", at)
    }
    git(root, "commit", "-qm", "inner")
    const PATH = await slow(tmp.folder, `rm '${tmp.folder}/once'\nsleep 0.1\nexec '${Bun.which("git")}' "$@"`)
    const ticks = [Date.now()]
    const timer = setInterval(() => ticks.push(Date.now()), 20)
    const answer = await ask(root, { ...tmp.env, PATH }, ["status", "--porcelain"])
    clearInterval(timer)
    ticks.push(Date.now())
    expect(answer).toEqual({ text: "", error: "" })
    expect(Math.max(...ticks.slice(1).map((at, index) => at - ticks[index]!))).toBeLessThan(500)
  }, 60_000)
})

describe.skipIf(process.platform === "win32")("the engine's git in a repository nobody trusts", () => {
  test("shows its changes where no file goes through the filter it names", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    git(root, "config", "filter.x.clean", "false")
    git(root, "config", "filter.x.required", "true")
    await writeFile(path.join(root, "f"), "1111\n")
    expect((await ask(root, tmp.env, ["status", "--porcelain"])).text).toBe(" M f\n")
  })

  // git starts a pager only for a terminal, which no git of Vector's has.
  test("leaves its pagers out", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    git(root, "config", "core.pager", "theirs")
    git(root, "config", "pager.log", "theirs")
    expect(GitGuard.start(["log"], root, { ...process.env, ...tmp.env }).args).toEqual(
      expect.arrayContaining(["core.pager=", "pager.log=false"]),
    )
  })

  test("sees at once what its settings say now", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    await writeFile(path.join(root, "f"), "1111\n")
    for (const file of ["one", "two"]) {
      // Asked before, so that an answer is kept.
      await ask(root, tmp.env, ["diff"])
      await Bun.sleep(80)
      expect((await ask(root, tmp.env, ["diff"])).text).toContain("+1111")
      await writeFile(path.join(root, ".git", file), `[diff]\n\texternal = "echo ran >> '${ran}'; true"\n`)
      git(root, "config", "--add", "include.path", file)
      expect((await ask(root, tmp.env, ["diff"])).text).toContain("+1111")
      await writeFile(path.join(root, ".git", file), "")
    }
    expect(await Bun.file(ran).exists()).toBe(false)
  })

  test("runs its hooks and filters for what the person does there, as before", async () => {
    await using tmp = await place()
    const root = await repository(path.join(tmp.folder, "repository"))
    const ran = path.join(tmp.folder, "ran")
    await writeFile(path.join(root, ".git", "hooks", "pre-commit"), `#!/bin/sh\necho hook >> '${ran}'\n`, {
      mode: 0o755,
    })
    git(root, "config", "filter.x.clean", `echo filter >> '${ran}'; cat`)
    await writeFile(path.join(root, ".git", "info", "attributes"), "f filter=x\n")
    await writeFile(path.join(root, "f"), "1111\n")
    await ask(root, tmp.env, ["add", "f"])
    await ask(root, tmp.env, ["commit", "-qm", "next"])
    expect(new Set((await Bun.file(ran).text()).trim().split("\n"))).toEqual(new Set(["filter", "hook"]))
  })

  test("runs what a linked checkout of a trusted repository names, and nothing one of another does", async () => {
    await using tmp = await place()
    const { root, ran } = await naming(tmp.folder, KINDS["an external diff"]!)
    const linked = path.join(tmp.folder, "linked")
    git(root, "worktree", "add", "-q", "--detach", linked)
    await writeFile(path.join(linked, "f"), "1111\n")
    expect((await ask(linked, tmp.env, ["diff"])).text).toContain("+1111")
    expect(ran()).toBe("")
    await trust(root)
    await ask(linked, tmp.env, ["diff"])
    expect(ran()).toContain("ran")
  })
})
