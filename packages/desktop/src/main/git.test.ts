import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { GitState } from "@vectordevai/core/git-state"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { trust } from "../../../core/test/fixture/git-programs"
import { commitStaged, GIT_MISSING, gitCommand, gitEnvironment, execGit, stageAll } from "./git"
import { git, plantCommondir, plantGit, plantInside, plantLinkedBin, repository, temporary } from "./git.fixture"

const local = (enabled: boolean) => {
  // The person allows git and GitHub: without that no push or pull request starts (local-git.test.ts).
  const allow = ["github", "git-remote"].map((source) => ({ source, reason: "a test" }))
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true, allow } }) : LocalPolicy.OFF)
}
const PATH = process.env.PATH
const SYSTEM = ["/usr/bin", "/bin"].join(delimiter)
beforeEach(() => void local(false))
afterEach(() => {
  local(false)
  process.env.PATH = PATH
})

// As the person trusts a repository: git then runs what its own settings name, as these tests are about.
async function trusted(folder: string, root: string) {
  GitState.setGlobal({ state: join(folder, "state") })
  await trust(root)
}

const posix = describe.skipIf(process.platform === "win32")

posix("the git desktop main starts", () => {
  test("is never one planted in the repository, with Vector Local on or off", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const marker = join(tmp.path, "planted-ran")
    process.env.PATH = await plantGit(root, marker)
    for (const enabled of [false, true]) {
      local(enabled)
      expect((await execGit(["branch", "--show-current"], { cwd: root })).stdout).toBe("main\n")
    }
    // One left in another project Vector has run git in does not run here either.
    const other = await repository(join(tmp.path, "other"))
    expect((await execGit(["branch", "--show-current"], { cwd: other })).stdout).toBe("main\n")
    expect(existsSync(marker)).toBe(false)
  })

  // The path of the PATH folder says it is the project's, though its real path does not.
  test("is never one a link in the repository leads to", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const marker = join(tmp.path, "planted-ran")
    process.env.PATH = await plantLinkedBin(root, join(tmp.path, "elsewhere"), marker, ["git"])
    for (const enabled of [false, true]) {
      local(enabled)
      expect((await execGit(["branch", "--show-current"], { cwd: root })).stdout).toBe("main\n")
      const [planted] = process.env.PATH.split(delimiter)
      expect(gitEnvironment(root, { PATH: [planted, SYSTEM].join(delimiter) }).PATH).toBe(SYSTEM)
    }
    expect(existsSync(marker)).toBe(false)
  })

  test("finds none of its own helpers in the repository with Vector Local on, and an installed one as before", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const seen = join(tmp.path, "seen")
    const planted = join(root, ".venv", "bin")
    const installed = join(tmp.path, "programs")
    for (const [folder, who] of [
      [planted, "planted"],
      [installed, "installed"],
    ] as const) {
      await mkdir(folder, { recursive: true })
      for (const [name, text] of [
        ["git-lfs", "cat"],
        ["ssh", "exit 1"],
      ] as const)
        await writeFile(join(folder, name), `#!/bin/sh\necho ${who} ${name} >> '${seen}'\n${text}\n`, { mode: 0o755 })
    }
    git(root, "config", "filter.big.clean", "git-lfs clean -- %f")
    git(root, "config", "filter.big.required", "true")
    git(root, "remote", "add", "origin", "ssh://git@host.invalid/main.git")
    await writeFile(join(root, ".git", "info", "exclude"), ".venv\n")
    await writeFile(join(root, ".git", "info", "attributes"), "f filter=big\n")
    process.env.PATH = [planted, installed, PATH].join(delimiter)
    await trusted(tmp.path, root)
    const run = async (use: () => Promise<unknown>) => {
      await rm(seen, { force: true })
      // Its size stays the same, so git reads it through the filter to know that it changed.
      await writeFile(join(root, "f"), `${Math.floor(1000 + Math.random() * 9000)}\n`)
      await use()
      return Array.from(new Set(readFileSync(seen, "utf8").trim().split("\n")))
    }
    for (const [enabled, who] of [
      [false, "planted"],
      [true, "installed"],
    ] as const) {
      local(enabled)
      expect(await run(() => execGit(["status"], { cwd: root }))).toEqual([`${who} git-lfs`])
      expect(await run(() => stageAll({ cwd: root }))).toEqual([`${who} git-lfs`])
      expect(await run(() => execGit(["push", "origin", "main"], { cwd: root }))).toEqual([`${who} ssh`])
    }
  })

  test("is missing rather than the planted one, and the result says so", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const marker = join(tmp.path, "planted-ran")
    const [planted] = (await plantGit(root, marker)).split(delimiter)
    process.env.PATH = planted
    expect(await execGit(["status"], { cwd: root })).toMatchObject({ failed: true, code: null, stderr: GIT_MISSING })
    expect(existsSync(marker)).toBe(false)
  })

  test("gets the arguments and environment it was given with Vector Local off, in a repository the person trusts", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    await plantCommondir(root, tmp.path)
    await trusted(tmp.path, root)
    const env = { PATH, HOME: tmp.path }
    expect(gitCommand(["status", "--porcelain"], root, env)).toMatchObject({ args: ["status", "--porcelain"], env })
    expect(commitStaged("a message")).toEqual(["commit", "-m", "a message"])
  })

  test("looks inside no repository in this one with Vector Local on", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const marker = join(tmp.path, "planted-ran")
    await plantInside(root, marker)
    await trusted(tmp.path, root)
    expect((await execGit(["status", "--porcelain"], { cwd: root })).stdout).toBe(" M inner\n")
    // What this is about: with nothing in the way, git runs the planted program.
    expect(existsSync(marker)).toBe(true)
    await rm(marker)
    local(true)
    expect(await execGit(["status", "--porcelain"], { cwd: root })).toMatchObject({ failed: false, stdout: "" })
    expect(existsSync(marker)).toBe(false)
  })

  test("does not start with Vector Local on where git would read another folder's settings, and says why", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    await plantCommondir(root, tmp.path)
    local(true)
    const refused = await execGit(["status"], { cwd: root }).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(GitGuard.Refused)
    expect(String(refused)).toContain(join(root, ".git", "commondir"))
    expect(() => gitEnvironment(root, { PATH })).toThrow("Vector did not run git here.")
  })

  test("reports what git answered, and takes stdin", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    expect(await execGit(["rev-parse", "--verify", "-q", "nothing"], { cwd: root })).toMatchObject({
      failed: true,
      code: 1,
    })
    const hashed = await execGit(["hash-object", "--stdin"], { cwd: root, input: "0000\n" })
    expect(hashed).toMatchObject({ failed: false, code: 0, stdout: git(root, "rev-parse", "HEAD:f") })
  })
})

posix("staging everything", () => {
  test("with Vector Local on leaves the index git add -A does, from any folder of the repository", async () => {
    await using tmp = await temporary()
    const make = async (name: string) => {
      const root = await repository(join(tmp.path, name))
      await mkdir(join(root, "sub"))
      await mkdir(join(root, "folder"))
      for (const file of ["changed", "gone", "mode", "sub/a", "folder/x", "becomes-folder"])
        await writeFile(join(root, file), `${file}\n`)
      await writeFile(join(root, ".gitignore"), "ignored\n")
      git(root, "add", "-A")
      git(root, "commit", "-qm", "all")
      await writeFile(join(root, "changed"), "changed again\n")
      await rm(join(root, "gone"))
      await chmod(join(root, "mode"), 0o755)
      await writeFile(join(root, "sub", "new é"), "new\n")
      await writeFile(join(root, "ignored"), "ignored\n")
      await rm(join(root, "becomes-folder"))
      await mkdir(join(root, "becomes-folder"))
      await writeFile(join(root, "becomes-folder", "x"), "x\n")
      await rm(join(root, "folder"), { recursive: true })
      await symlink("sub", join(root, "folder"))
      return root
    }
    const added = await make("added")
    const staged = await make("staged")
    git(added, "add", "-A")
    local(true)
    expect(await stageAll({ cwd: join(staged, "sub") })).toMatchObject({ failed: false, code: 0 })
    expect(git(staged, "ls-files", "--stage")).toBe(git(added, "ls-files", "--stage"))
    expect(git(staged, "status", "--porcelain")).toBe(git(added, "status", "--porcelain"))
  })

  test("with Vector Local on, and the commit after it, runs nothing a repository inside names", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const marker = join(tmp.path, "planted-ran")
    await plantInside(root, marker)
    await writeFile(join(root, "new"), "new\n")
    local(true)
    expect(await stageAll({ cwd: root })).toMatchObject({ failed: false })
    expect(await execGit(commitStaged("next"), { cwd: root })).toMatchObject({ failed: false })
    expect(existsSync(marker)).toBe(false)
    expect(git(root, "log", "-1", "--name-only", "--format=%s")).toBe("next\n\nnew\n")
    // What this is about: the plain command runs it.
    local(false)
    expect(await stageAll({ cwd: root })).toMatchObject({ failed: false })
    expect(existsSync(marker)).toBe(true)
  })

  test.skipIf(process.platform !== "linux")("takes a file whose name is not text", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const place = (name: string) => Buffer.concat([Buffer.from(`${root}/`), Buffer.from(name, "latin1")])
    await writeFile(place("caf\xe9"), "0000\n")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "all")
    for (const enabled of [false, true]) {
      await writeFile(place("caf\xe9"), `${enabled}\n`)
      await writeFile(place(`n\xe9w-${enabled}`), "new\n")
      local(enabled)
      expect(await stageAll({ cwd: root })).toMatchObject({ failed: false })
      expect(git(root, "status", "--porcelain")).toBe(`M  "caf\\351"\nA  "n\\351w-${enabled}"\n`)
      expect(await execGit(commitStaged("next"), { cwd: root })).toMatchObject({ failed: false })
    }
  })

  // git takes the file as it is where the filter's settings do not say that it must run.
  test("stops where the program of a filter lies in the repository, with Vector Local on", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const bin = join(root, ".venv", "bin")
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, "strip-output"), "#!/bin/sh\nsed s/secret//\n", { mode: 0o755 })
    git(root, "config", "filter.strip.clean", "strip-output")
    await writeFile(join(root, ".git", "info", "exclude"), ".venv\n")
    await writeFile(join(root, ".gitattributes"), "f filter=strip\n")
    await writeFile(join(root, "f"), "a secret\n")
    process.env.PATH = [bin, PATH].join(delimiter)
    expect(await stageAll({ cwd: root })).toMatchObject({ failed: false })
    expect(git(root, "show", ":f")).toBe("a \n")
    git(root, "reset", "-q")
    local(true)
    expect(await stageAll({ cwd: root })).toMatchObject({
      failed: true,
      stderr: expect.stringContaining('Git did not find the program of the filter "strip-output"'),
    })
  })

  test("stops at a file git does not store", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    await symlink("f", join(root, ".gitmodules"))
    for (const enabled of [false, true]) {
      local(enabled)
      expect(await stageAll({ cwd: root })).toMatchObject({
        failed: true,
        stderr: expect.stringContaining(".gitmodules"),
      })
    }
  })

  test("says why it failed", async () => {
    await using tmp = await temporary()
    for (const enabled of [false, true]) {
      local(enabled)
      const result = await stageAll({ cwd: tmp.path })
      expect(result.failed).toBe(true)
      expect(result.stderr).toContain("not a git repository")
    }
    const root = await repository(join(tmp.path, "project"))
    await writeFile(join(root, "new"), "new\n")
    await writeFile(join(root, ".git", "index.lock"), "")
    expect(await stageAll({ cwd: root })).toMatchObject({ failed: true, stderr: expect.stringContaining("index.lock") })
  })
})

posix("the environment for a program that starts git itself", () => {
  test("finds no git in the repository, and is otherwise the one it was given with Vector Local off", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    const [planted] = (await plantGit(root, join(tmp.path, "planted-ran"))).split(delimiter)
    const path = [planted, SYSTEM].join(delimiter)
    expect(gitEnvironment(root, { PATH: path, HOME: tmp.path })).toEqual({ PATH: SYSTEM, HOME: tmp.path })
  })

  test("with Vector Local on keeps its git out of the repositories in this one, whatever the owner's config says", async () => {
    await using tmp = await temporary()
    const root = await repository(join(tmp.path, "project"))
    git(root, "config", "push.recurseSubmodules", "on-demand")
    local(true)
    const env = gitEnvironment(root, {
      PATH,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "user.name",
      GIT_CONFIG_VALUE_0: "Owner",
    })
    const value = (name: string) => execGit(["config", "--get", name], { cwd: root, env }).then((out) => out.stdout)
    local(false)
    expect(await value("push.recurseSubmodules")).toBe("no\n")
    expect(await value("submodule.recurse")).toBe("false\n")
    expect(await value("user.name")).toBe("Owner\n")
  })
})
