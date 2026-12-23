import { afterEach, describe, expect, test } from "bun:test"
import { $ } from "bun"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { ChildProcess } from "effect/unstable/process"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Git } from "@vectordevai/core/git"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { AppProcess } from "@vectordevai/core/process"
import { AbsolutePath, RelativePath } from "@vectordevai/core/schema"
import { tmpdir } from "./fixture/tmpdir"

const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)
afterEach(() => void local(false))

// The engine's own git: started by name through the process service, as every caller starts it.
const git = (cwd: string, ...args: string[]) =>
  AppProcess.Service.use((service) =>
    service.run(ChildProcess.make("git", args, { cwd, extendEnv: true, stdin: "ignore" })),
  ).pipe(
    Effect.map((result) => ({ code: result.exitCode, text: result.stdout.toString("utf8"), error: "" })),
    Effect.catch((error) => Effect.succeed({ code: -1, text: "", error: error.message })),
    Effect.provide(LayerNode.compile(AppProcess.node)),
    Effect.runPromise,
  )

// One tracked file, `f`, whose content always has the same length: git then has to read a changed one, through the
// clean filter its attributes name, to know that it changed.
async function repository(root: string) {
  await $`git init -q -b main ${root}`.quiet()
  await $`git config user.name Test`.cwd(root).quiet()
  await $`git config user.email test`.cwd(root).quiet()
  await fs.writeFile(path.join(root, "f"), "0000\n")
  await $`git add f && git commit -qm initial`.cwd(root).quiet()
}

/** What a command leaves in a Git folder it may write: a filter, whose program leaves `marker` where it runs. */
async function plant(gitFolder: string, marker: string) {
  await $`git config --file ${path.join(gitFolder, "config")} filter.x.clean ${`touch '${marker}'; cat`}`.quiet()
  await fs.mkdir(path.join(gitFolder, "info"), { recursive: true })
  await fs.writeFile(path.join(gitFolder, "info", "attributes"), "* filter=x\n")
}

describe.skipIf(process.platform === "win32")("the engine's git in a repository a command may write", () => {
  test("does not run git inside a repository the index holds, but still sees the commit it is at", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await $`git add inner && git commit -qm inner`.cwd(outer).quiet()
    await plant(path.join(inner, ".git"), marker)
    await fs.writeFile(path.join(inner, "f"), "1111\n")
    const commands = [
      ["status", "--porcelain=v1", "--untracked-files=all", "--no-renames", "-z", "--", "."],
      ["-c", "core.fsmonitor=false", "diff", "--no-ext-diff", "--name-status", "-z", "HEAD", "--", "."],
      ["diff-files", "--name-only", "-z", "--", "."],
    ]
    for (const args of commands) {
      // What this is about: with nothing in the way, git runs the planted program.
      await git(outer, ...args)
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      local(true)
      expect(await git(outer, ...args)).toMatchObject({ code: 0, text: "" })
      expect(existsSync(marker)).toBe(false)
      local(false)
    }

    await fs.writeFile(path.join(inner, "g"), "new\n")
    await $`git -c filter.x.clean= add g && git -c filter.x.clean= commit -qm next`.cwd(inner).quiet()
    local(true)
    expect((await git(outer, "status", "--porcelain")).text).toBe(" M inner\n")
    expect((await git(outer, "diff", "HEAD", "--", "inner")).text).toContain("+Subproject commit")
    expect(existsSync(marker)).toBe(false)
  })

  test("a V2 snapshot of the folder runs nothing in a repository inside it", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const inner = path.join(outer, "inner")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(outer)
    await repository(inner)
    await plant(path.join(inner, ".git"), marker)
    local(true)
    const files = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* Git.Service
        const store = yield* service.repo.create({
          worktree: AbsolutePath.make(outer),
          gitDirectory: AbsolutePath.make(path.join(tmp.path, "store")),
        })
        const capture = service.tree.capture({ repository: store, scopes: [RelativePath.make(".")] })
        const before = yield* capture
        yield* Effect.promise(() => fs.writeFile(path.join(inner, "f"), "1111\n"))
        yield* Effect.promise(() => fs.writeFile(path.join(outer, "f"), "1111\n"))
        const after = yield* capture
        return yield* service.tree.files({ repository: store, from: before, to: after })
      }).pipe(Effect.provide(LayerNode.compile(Git.node))),
    )
    expect(files.map(String)).toEqual(["f"])
    expect(existsSync(marker)).toBe(false)
  })

  test("refuses a Git folder that reads another folder's settings", async () => {
    await using tmp = await tmpdir()
    const main = path.join(tmp.path, "main")
    const linked = path.join(tmp.path, "linked")
    const other = path.join(tmp.path, "other")
    const marker = path.join(tmp.path, "planted-ran")
    await repository(main)
    await $`git worktree add -q --detach ${linked}`.cwd(main).quiet()
    await repository(other)
    await plant(path.join(other, ".git"), marker)
    for (const dir of [main, linked]) await fs.writeFile(path.join(dir, "f"), "1111\n")
    local(true)
    // A linked checkout names the repository that holds it, as git writes it.
    for (const dir of [main, linked]) expect((await git(dir, "status", "--porcelain")).text).toBe(" M f\n")

    for (const [dir, folder] of [
      [main, path.join(main, ".git")],
      [linked, path.join(main, ".git", "worktrees", "linked")],
    ] as const) {
      const file = path.join(folder, "commondir")
      const before = await fs.readFile(file, "utf8").catch(() => undefined)
      await fs.writeFile(file, path.join(other, ".git") + "\n")
      const refused = await git(dir, "status", "--porcelain")
      expect(refused.code).toBe(-1)
      expect(refused.error).toContain(`${file} makes git read another folder's settings`)
      expect((await git(tmp.path, "--git-dir", folder, "--work-tree", dir, "status")).error).toContain(file)
      expect(existsSync(marker)).toBe(false)
      // With Vector Local off nothing is decided, and git does what the file says.
      local(false)
      await git(dir, "status", "--porcelain")
      expect(existsSync(marker)).toBe(true)
      await fs.rm(marker)
      local(true)
      if (before === undefined) await fs.rm(file)
      else await fs.writeFile(file, before)
      expect((await git(dir, "status", "--porcelain")).text).toBe(" M f\n")
    }
  })

  test("refuses to run git in each submodule where one is a repository of its own", async () => {
    await using tmp = await tmpdir()
    const outer = path.join(tmp.path, "outer")
    const source = path.join(tmp.path, "source")
    await repository(outer)
    await repository(source)
    await $`git -c protocol.file.allow=always submodule --quiet add ${source} lib`.cwd(outer).quiet()
    local(true)
    const reset = ["submodule", "foreach", "--quiet", "--recursive", "git", "reset", "-q", "--hard"]
    expect((await git(outer, ...reset)).code).toBe(0)
    await fs.rm(path.join(outer, "lib"), { recursive: true })
    await repository(path.join(outer, "lib"))
    expect((await git(outer, ...reset)).error).toContain(`${path.join(outer, "lib")} is a repository of its own`)
    local(false)
    expect((await git(outer, ...reset)).code).toBe(0)
  })
})

test("only the commands that would look inside another repository change, and only with Vector Local on", () => {
  const commands = [
    [
      ["status", "--porcelain"],
      ["status", "--ignore-submodules=dirty", "--porcelain"],
    ],
    [
      ["-C", "status", "log", "-1"],
      ["-C", "status", "log", "-1"],
    ],
    [
      ["-c", "a=b", "diff", "--no-index", "--", "x", "y"],
      ["-c", "a=b", "diff", "--ignore-submodules=dirty", "--no-index", "--", "x", "y"],
    ],
    [
      ["--git-dir", "s", "diff-files", "-z"],
      ["--git-dir", "s", "diff-files", "--ignore-submodules=all", "-z"],
    ],
    [
      ["fetch", "origin"],
      ["fetch", "--no-recurse-submodules", "origin"],
    ],
    [
      ["commit", "-m", "status"],
      ["commit", "-m", "status"],
    ],
    [["--version"], ["--version"]],
  ]
  for (const [before] of commands) expect(GitGuard.args(before!)).toEqual(before!)
  local(true)
  for (const [before, after] of commands) expect(GitGuard.args(before!)).toEqual(after!)
})
