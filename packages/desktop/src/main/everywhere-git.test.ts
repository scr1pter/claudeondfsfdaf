import { installFetchGuard } from "../../../web/test/lib/everywhere-fetch-guard"
import { expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import os from "node:os"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { createJobId } from "@vectordevai/schema/everywhere"
import { createEverywhereGit, GIT_HARDENING, runnerGitEnvironment, safeRepositoryConfig, type GitExec } from "./everywhere-git"
import { plantCommondir, plantGit, plantInside, temporary } from "./git.fixture"

installFetchGuard()

test("unknown executable config and secret-bearing inherited environment fail closed", () => {
  expect(safeRepositoryConfig("core.repositoryformatversion\n0\0remote.origin.url\nhttps://github.com/acme/app.git\0")).toBe(true)
  for (const key of ["include.path", "filter.secrets.clean", "url.ssh://attacker/.insteadof", "credential.helper", "core.gitproxy", "diff.secret.textconv"])
    expect(safeRepositoryConfig(`${key}\nanything\0`)).toBe(false)
  const env = runnerGitEnvironment({ PATH: "/bin", HOME: "/test-home", GITHUB_TOKEN: "generated-test-secret", AWS_SECRET_ACCESS_KEY: "generated-test-secret", GIT_CONFIG_COUNT: "1" })
  expect(env.GITHUB_TOKEN).toBeUndefined()
  expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined()
  expect(env.GIT_CONFIG_COUNT).toBeUndefined()
  // Not os.devNull: Git for Windows refuses \\.\nul as a config file, and reads "/dev/null" as the device.
  expect(env.GIT_CONFIG_GLOBAL).toBe("/dev/null")
})

test("stock Windows, gh, VS Code and partial-clone settings are inert and stay allowed", () => {
  // A default Git for Windows clone (symlinks off), after `gh repo set-default`, a VS Code branch and a partial clone.
  const stock = [
    "core.repositoryformatversion\n0", "core.filemode\nfalse", "core.bare\nfalse", "core.logallrefupdates\ntrue",
    "core.symlinks\nfalse", "core.ignorecase\ntrue", "core.autocrlf\ntrue",
    "remote.origin.url\nhttps://github.com/acme/app.git", "remote.origin.fetch\n+refs/heads/*:refs/remotes/origin/*",
    "remote.origin.gh-resolved\nbase", "remote.origin.promisor\ntrue", "remote.origin.partialclonefilter\nblob:none",
    "extensions.partialclone\norigin", "branch.main.remote\norigin", "branch.main.merge\nrefs/heads/main",
    "branch.fix/retry.vscode-merge-base\norigin/main", "branch.fix/retry.rebase\nfalse", "branch.fix/retry.gh-merge-base\nmain",
    "pull.rebase\nfalse", "maintenance.auto\nfalse", "maintenance.strategy\nincremental", "maintenance.gc.enabled\nfalse",
    "submodule.vendor/lib.url\nhttps://github.com/acme/lib.git", "submodule.vendor/lib.active\ntrue",
  ]
  expect(safeRepositoryConfig(`${stock.join("\0")}\0`)).toBe(true)
  for (const key of ["submodule.vendor/lib.update", "core.editor", "core.pager", "core.askpass", "gpg.program", "http.proxy",
    "http.https://github.com/.extraheader", "includeif.gitdir:/x/.path", "remote.origin.uploadpack", "remote.origin.receivepack",
    "branch.main.vscode-merge-base.extra", "maintenance.gc.command"])
    expect({ key, safe: safeRepositoryConfig(`core.symlinks\nfalse\0${key}\nanything\0`) }).toEqual({ key, safe: false })
})

test("actual git ignores hooks, holds workflow files, and detects metadata changes", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-git-"))
  const git = (...args: string[]) => execFileSync("git", ["-c", `core.hooksPath=${os.devNull}`, ...args], {
    cwd: directory, env: runnerGitEnvironment(), stdio: ["ignore", "pipe", "pipe"],
  }).toString()
  try {
    git("init", "-q", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    git("remote", "add", "origin", "git@github.com:acme/app.git")
    await writeFile(path.join(directory, "README.md"), "before\n")
    await mkdir(path.join(directory, ".husky"))
    await writeFile(path.join(directory, ".husky", "pre-commit"), "#!/bin/sh\nprintf ran > hook-ran\n")
    await chmod(path.join(directory, ".husky", "pre-commit"), 0o700)
    git("config", "core.hooksPath", ".husky")
    git("add", ".")
    git("commit", "-qm", "fixture")
    const runner = createEverywhereGit({ directory, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    expect(await runner.mapping()).toBe("mapped")
    const snapshot = await runner.snapshot()
    await writeFile(path.join(directory, "README.md"), "after\n")
    await writeFile(path.join(directory, ".husky", "pre-commit"), "#!/bin/sh\nprintf malicious > hook-ran\n")
    await mkdir(path.join(directory, ".github"))
    await writeFile(path.join(directory, ".github", "new.yml"), "unsafe: workflow\n")
    const staged = await runner.stage(snapshot, directory)
    expect(staged?.held.sort()).toEqual([".github/new.yml", ".husky/pre-commit"])
    expect(staged?.files).toBe(1)
    expect(await runner.commit(snapshot, directory, "Fixture [skip ci]")).toMatch(/^[0-9a-f]{40}$/)
    expect(await readFile(path.join(directory, "hook-ran")).catch(() => undefined)).toBeUndefined()
    git("config", "core.fsmonitor", "changed")
    expect(await runner.unchanged(snapshot)).toBe(false)
    expect(await runner.stage(snapshot, directory)).toBeUndefined()
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("the actual local remote must match the declared allowed project before work can start", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-remote-"))
  const git = (...args: string[]) => execFileSync("git", args, { cwd: directory, env: runnerGitEnvironment(), stdio: "pipe" })
  try {
    git("init", "-q")
    const runner = createEverywhereGit({ directory, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    expect(await runner.mapping()).toBe("other-repository")
    git("remote", "add", "origin", "https://github.com/acme/other.git")
    expect(await runner.mapping()).toBe("other-repository")
    git("remote", "set-url", "origin", "https://github.com.evil.invalid/acme/app.git")
    expect(await runner.mapping()).toBe("other-repository")
    git("remote", "set-url", "origin", "ssh://git@github.com/ACME/APP.git")
    expect(await runner.mapping()).toBe("mapped")
    // What a default Git for Windows clone and `gh repo set-default` write to the actual local config.
    git("config", "core.symlinks", "false")
    git("config", "remote.origin.gh-resolved", "base")
    expect(await runner.mapping()).toBe("mapped")
    git("config", "include.path", "ignored-fixture-config")
    expect(await runner.mapping()).toBe("unsafe-config")
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("a failing git command names git's own reason, at most 2 KB of it, and never its arguments", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-failure-"))
  try {
    execFileSync("git", ["init", "-q"], { cwd: directory, env: runnerGitEnvironment(), stdio: "pipe" })
    // An out-of-range repository format version: git exits 128 reading it, with about 3 KB of stderr.
    await writeFile(path.join(directory, ".git", "config"), `[core]\n\trepositoryformatversion = ${"9".repeat(3000)}\n`)
    const runner = createEverywhereGit({ directory, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const prefix = "The Everywhere git operation failed: "
    const message = await runner.run(["rev-parse", "--git-common-dir"]).then(() => "resolved", (error: Error) => error.message)
    expect(message).toStartWith(`${prefix}fatal: bad numeric config value`)
    expect(message.length).toBeLessThanOrEqual(prefix.length + 2048)
    // The hardening flags are arguments: a child-process error message would quote them.
    expect(message).not.toContain("core.hooksPath")
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test("network git uses a canonical URL and job-specific ref rather than shared FETCH_HEAD", async () => {
  const calls: readonly string[][] = []
  const mutable = calls as string[][]
  const directory = await realpath(os.tmpdir())
  const runner = createEverywhereGit({ directory: os.tmpdir(), repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" },
    execute: async ({ args }) => { mutable.push([...args]); return args.includes("config") ? "remote.origin.url\nhttps://github.com/acme/app.git\0" : args.includes("--git-path") ? path.join(directory, `vector-fixture-${jid}-config.worktree`) : args.some((arg) => ["--show-toplevel", "--absolute-git-dir", "--git-common-dir"].includes(arg)) ? directory : args.includes("rev-parse") ? "a".repeat(40) : "" } })
  const snapshot = { directory, gitDirectory: directory, commonDirectory: directory, config: [], pushUrl: "https://github.com/acme/app.git", baseSha: "a".repeat(40) }
  const jid = createJobId(Date.now())
  await runner.fetch(snapshot, "main", jid)
  await runner.push(snapshot, os.tmpdir(), "vector/ve-abcdefghijkl")
  expect(mutable.every((args) => GIT_HARDENING.every((flag) => args.includes(flag)))).toBe(true)
  const pushed = mutable.find((args) => args.includes("push"))!
  expect(pushed).toContain("https://github.com/acme/app.git")
  expect(pushed).toContain("HEAD:refs/heads/vector/ve-abcdefghijkl")
  expect(pushed).not.toContain("origin")
  expect(pushed).not.toContain("--force")
  expect(mutable.find((args) => args.includes("fetch"))).toContain(`refs/heads/main:refs/vector-everywhere/${jid}`)
})

test("Vector Local decides each fetch and push as git-remote on github.com before git or its credentials start", async () => {
  const calls: string[][] = []
  const directory = await realpath(os.tmpdir())
  const jid = createJobId(Date.now())
  // What each git call the fetch and push make answers, by the argument that names it, in this order.
  const answer = (args: readonly string[]) => {
    // The snapshot check reads the repository config: one GitHub remote and nothing executable.
    if (args.includes("config")) return "remote.origin.url\nhttps://github.com/acme/app.git\0"
    // A config.worktree that does not exist, so only the local config is read.
    if (args.includes("--git-path")) return path.join(directory, `vector-fixture-${jid}-config.worktree`)
    if (args.some((arg) => ["--show-toplevel", "--absolute-git-dir", "--git-common-dir"].includes(arg)))
      return directory
    // The fetched ref's commit, which the fetch reads back after git fetch.
    if (args.includes("rev-parse")) return "a".repeat(40)
    return ""
  }
  const runner = createEverywhereGit({
    directory: os.tmpdir(),
    repository: "acme/app",
    identity: { name: "Fixture", email: "fixture@example.invalid" },
    authenticate: async () => {
      calls.push(["authenticate"])
      return undefined
    },
    execute: async ({ args }) => {
      calls.push([...args])
      return answer(args)
    },
  })
  const snapshot = {
    directory,
    gitDirectory: directory,
    commonDirectory: directory,
    config: [],
    pushUrl: "https://github.com/acme/app.git",
    baseSha: "a".repeat(40),
  }
  const words = ["authenticate", "fetch", "push"]
  const network = () => calls.flatMap((args) => args.find((word) => words.includes(word)) ?? [])
  // The fetch is logged as GET and the push, which carries the commits, as POST.
  const lines = (decision: string, rule: string) =>
    ["GET", "POST"].map((method) =>
      expect.objectContaining({
        source: "git-remote",
        purpose: "git-remote",
        origin: "https://github.com",
        method,
        decision,
        rule,
      }),
    )
  try {
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    await expect(runner.fetch(snapshot, "main", jid)).rejects.toThrow("Vector Local blocks the Everywhere git fetch")
    // A refused push never started, so it answers false (the runner then settles held), never an ambiguous failure.
    expect(await runner.push(snapshot, os.tmpdir(), "vector/ve-abcdefghijkl")).toBe(false)
    expect(network()).toEqual([])
    expect(Egress.events().slice(-2)).toEqual(lines("block", "not-listed"))
    Egress.configure(
      LocalPolicy.resolve({
        global: { enabled: true, allow: [{ source: "git-remote", reason: "Fixture", added_at: 1, added_by: "app" }] },
      }),
    )
    await runner.fetch(snapshot, "main", jid)
    expect(await runner.push(snapshot, os.tmpdir(), "vector/ve-abcdefghijkl")).toBe(true)
    expect(network()).toEqual(["authenticate", "fetch", "authenticate", "push"])
    expect(Egress.events().slice(-2)).toEqual(lines("allow", "allowed-source"))
  } finally {
    Egress.configure(LocalPolicy.OFF)
  }
})

test("core.worktree cannot redirect snapshot or publication outside the allowed canonical directory", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "everywhere-place-"))
  const outside = await mkdtemp(path.join(os.tmpdir(), "everywhere-outside-"))
  const git = (...args: string[]) => execFileSync("git", ["-c", `core.hooksPath=${os.devNull}`, ...args], {
    cwd: directory, env: runnerGitEnvironment(), stdio: ["ignore", "pipe", "pipe"],
  }).toString()
  try {
    git("init", "-q", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    git("remote", "add", "origin", "https://github.com/acme/app.git")
    await writeFile(path.join(directory, "README.md"), "allowed\n")
    await writeFile(path.join(outside, "README.md"), "outside\n")
    git("add", ".")
    git("commit", "-qm", "fixture")
    const runner = createEverywhereGit({ directory, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    git("config", "core.worktree", outside)
    await expect(runner.snapshot()).rejects.toThrow("The Everywhere working directory does not match")
    git("config", "--unset", "core.worktree")
    const snapshot = await runner.snapshot()
    expect(snapshot.directory).toBe(await realpath(directory))
    expect(await runner.stage(snapshot, outside)).toBeUndefined()
    expect(await runner.commit(snapshot, outside, "Refused [skip ci]")).toBeUndefined()
    expect(await runner.push(snapshot, outside, "vector/ve-abcdefghijkl")).toBe(false)
    expect(await readFile(path.join(outside, "README.md"), "utf8")).toBe("outside\n")
    expect(git("status", "--porcelain")).toBe("")
  } finally {
    await rm(directory, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

async function linkedRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "everywhere-linked-"))
  const project = path.join(root, "project")
  const worktree = path.join(root, "worktree")
  await mkdir(project)
  const git = (...args: string[]) => execFileSync("git", [...GIT_HARDENING, ...args], {
    cwd: project, env: runnerGitEnvironment(), stdio: ["ignore", "pipe", "pipe"],
  }).toString()
  git("init", "-q", "-b", "main")
  git("config", "user.name", "Fixture")
  git("config", "user.email", "fixture@example.invalid")
  git("config", "extensions.worktreeConfig", "true")
  git("remote", "add", "origin", "https://github.com/acme/app.git")
  await writeFile(path.join(project, "README.md"), "allowed\n")
  git("add", ".")
  git("commit", "-qm", "fixture")
  git("worktree", "add", "--detach", worktree, "HEAD")
  return { root, project, worktree, git }
}

test("active config.worktree includes, filters and URL rewrites are refused before network or writes", async () => {
  const f = await linkedRepository()
  let authentications = 0
  const runner = createEverywhereGit({ directory: f.worktree, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" },
    authenticate: async () => { authentications++; return undefined } })
  try {
    // A newly created linked worktree legitimately has no config.worktree file.
    expect(await runner.mapping()).toBe("mapped")
    for (const key of ["include.path", "filter.fixture.clean", "url.https://rewrite.invalid/.insteadOf"]) {
      const snapshot = await runner.snapshot()
      f.git("-C", f.worktree, "config", "--worktree", key, "fixture-missing")
      expect(await runner.mapping()).toBe("unsafe-config")
      await expect(runner.snapshot()).rejects.toThrow("Everywhere refuses executable repository configuration")
      await expect(runner.fetch(snapshot, "main", createJobId(Date.now()))).rejects.toThrow("Everywhere git authority changed")
      expect(await runner.stage(snapshot, f.worktree)).toBeUndefined()
      expect(await runner.commit(snapshot, f.worktree, "Refused [skip ci]")).toBeUndefined()
      expect(await runner.push(snapshot, f.worktree, "vector/ve-abcdefghijkl")).toBe(false)
      f.git("-C", f.worktree, "config", "--worktree", "--unset", key)
    }
    f.git("-C", f.worktree, "config", "--worktree", "remote.origin.url", "https://github.com/acme/other.git")
    expect(await runner.mapping()).toBe("other-repository")
    expect(authentications).toBe(0)
    expect(f.git("-C", f.worktree, "status", "--porcelain")).toBe("")
  } finally { await rm(f.root, { recursive: true, force: true }) }
})

test("a switched .git pointer cannot reuse old metadata hashes to authorize another git directory", async () => {
  const f = await linkedRepository()
  let authentications = 0
  const runner = createEverywhereGit({ directory: f.worktree, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" },
    authenticate: async () => { authentications++; return undefined } })
  try {
    const snapshot = await runner.snapshot()
    const originalConfig = await readFile(path.join(snapshot.commonDirectory, "config"), "utf8")
    const replacement = path.join(f.root, "replacement.git")
    f.git("init", "--bare", "-q", replacement)
    f.git("--git-dir", replacement, "config", "core.bare", "false")
    f.git("--git-dir", replacement, "config", "core.worktree", f.worktree)
    f.git("--git-dir", replacement, "config", "remote.origin.url", "https://github.com/acme/app.git")
    await writeFile(path.join(f.worktree, ".git"), `gitdir: ${replacement.replaceAll("\\", "/")}\n`)
    expect(await readFile(path.join(snapshot.commonDirectory, "config"), "utf8")).toBe(originalConfig)
    expect(await runner.unchanged(snapshot)).toBe(false)
    await expect(runner.fetch(snapshot, "main", createJobId(Date.now()))).rejects.toThrow("Everywhere git authority changed")
    expect(await runner.stage(snapshot, f.worktree)).toBeUndefined()
    expect(await runner.commit(snapshot, f.worktree, "Refused [skip ci]")).toBeUndefined()
    expect(await runner.push(snapshot, f.worktree, "vector/ve-abcdefghijkl")).toBe(false)
    expect(authentications).toBe(0)
    expect(await readFile(path.join(f.worktree, "README.md"), "utf8")).toBe("allowed\n")
  } finally { await rm(f.root, { recursive: true, force: true }) }
})

test.skipIf(process.platform === "win32")("the runner never starts a git from the repository, with Vector Local off or on", async () => {
  const f = await linkedRepository()
  // Vector takes no program from the temporary folder, so that is another one here than the one the repository is in.
  await using _ = await temporary()
  const marker = path.join(f.root, "ran")
  const before = process.env.PATH
  try {
    process.env.PATH = await plantGit(f.project, marker)
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    for (const enabled of [false, true]) {
      Egress.configure(LocalPolicy.resolve({ global: { enabled } }))
      expect(await runner.mapping()).toBe("mapped")
      expect((await runner.run(["rev-parse", "HEAD"])).trim()).toMatch(/^[0-9a-f]{40}$/)
    }
    expect(await readFile(marker).catch(() => undefined)).toBeUndefined()
  } finally {
    process.env.PATH = before
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})

// A job's commands run in the offline sandbox whether or not Vector Local is on, so git must never run what one wrote.
test.skipIf(process.platform === "win32").each([true, false])("stage and commit never run what a repository in the worktree names (Vector Local on: %p)", async (enabled) => {
  const f = await linkedRepository()
  const marker = path.join(f.root, "ran")
  try {
    await plantInside(f.project, marker)
    Egress.configure(LocalPolicy.resolve({ global: { enabled } }))
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const snapshot = await runner.snapshot()
    await writeFile(path.join(f.project, "README.md"), "after\n")
    await writeFile(path.join(f.project, "new.txt"), "new\n")
    await mkdir(path.join(f.project, ".github"))
    await writeFile(path.join(f.project, ".github", "new.yml"), "unsafe: workflow\n")
    const staged = await runner.stage(snapshot, f.project)
    expect({ held: staged?.held, files: staged?.files }).toEqual({ held: [".github/new.yml"], files: 2 })
    expect(await runner.commit(snapshot, f.project, "Fixture [skip ci]")).toMatch(/^[0-9a-f]{40}$/)
    expect(await readFile(marker).catch(() => undefined)).toBeUndefined()
    expect(f.git("show", "--format=", "--name-only", "HEAD").trim().split("\n")).toEqual(["README.md", "new.txt"])
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})

test.skipIf(process.platform !== "linux")("with Vector Local on, staging leaves no file out without saying so", async () => {
  const f = await linkedRepository()
  try {
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const snapshot = await runner.snapshot()
    // git does not store a link of this name.
    await symlink("README.md", path.join(f.project, ".gitmodules"))
    await expect(runner.stage(snapshot, f.project)).rejects.toThrow(".gitmodules")
    await rm(path.join(f.project, ".gitmodules"))
    // A name in bytes that are no text.
    await writeFile(Buffer.concat([Buffer.from(`${f.project}/n`), Buffer.from([0xe9]), Buffer.from("w")]), "new\n")
    expect((await runner.stage(snapshot, f.project))?.files).toBe(1)
    expect(await runner.commit(snapshot, f.project, "Fixture [skip ci]")).toMatch(/^[0-9a-f]{40}$/)
    expect(f.git("show", "--format=", "--name-only", "HEAD").trim()).toBe('"n\\351w"')
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})

// The owner's repository has a submodule whose folder is empty in the job's worktree, and a command of the job makes it a
// repository at the same commit. `git add` and `git commit` would ask that one for its status, and run what it names.
test.skipIf(process.platform === "win32").each([true, false])("a submodule's folder that became a repository runs nothing (Vector Local on: %p)", async (enabled) => {
  const f = await linkedRepository()
  const marker = path.join(f.root, "ran")
  const inner = path.join(f.project, "vendor", "lib")
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "user.name=a", "-c", "user.email=a@example.invalid", ...args],
    { cwd, env: runnerGitEnvironment(), encoding: "utf8" }).trim()
  try {
    await mkdir(inner, { recursive: true })
    git(inner, "init", "-q")
    await writeFile(path.join(inner, "lib.txt"), "x\n")
    git(inner, "add", "lib.txt")
    git(inner, "commit", "-qm", "lib")
    const sha = git(inner, "rev-parse", "HEAD")
    await writeFile(path.join(f.project, ".gitmodules"), '[submodule "vendor/lib"]\n\tpath = vendor/lib\n\turl = https://github.com/acme/lib.git\n')
    git(f.project, "update-index", "--add", "--cacheinfo", `160000,${sha},vendor/lib`)
    git(f.project, "add", ".gitmodules")
    git(f.project, "commit", "-qm", "submodule")
    git(inner, "config", "core.fsmonitor", `touch '${marker}'; false`)
    git(inner, "config", "filter.x.clean", `touch '${marker}'; cat`)
    await writeFile(path.join(inner, ".git", "info", "attributes"), "* filter=x\n")
    await writeFile(path.join(inner, "lib.txt"), "y\n")
    await rm(marker, { force: true })
    // The planted programs do run for a git that looks inside.
    execFileSync("git", ["status"], { cwd: f.project, env: runnerGitEnvironment(), stdio: "ignore" })
    expect(await readFile(marker, "utf8").catch(() => undefined)).toBe("")
    await rm(marker)
    Egress.configure(LocalPolicy.resolve({ global: { enabled } }))
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const snapshot = await runner.snapshot()
    await writeFile(path.join(f.project, "new.txt"), "new\n")
    expect((await runner.stage(snapshot, f.project))?.files).toBe(1)
    expect(await runner.commit(snapshot, f.project, "Fixture [skip ci]")).toMatch(/^[0-9a-f]{40}$/)
    // Nothing staged any more, so only a commit that may be empty never looks for changes.
    expect(await runner.commit(snapshot, f.project, "Fixture [skip ci]")).toMatch(/^[0-9a-f]{40}$/)
    expect(await readFile(marker).catch(() => undefined)).toBeUndefined()
    expect(f.git("show", "--format=", "--name-only", "HEAD^").trim()).toBe("new.txt")
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})

test("stage and commit ask git for the same whether or not Vector Local is on, and never to look for changes itself", async () => {
  const f = await linkedRepository()
  const seen: string[][] = []
  const execute: GitExec = async (input) => {
    seen.push(input.args.slice(GIT_HARDENING.length))
    return execFileSync("git", [...input.args], { cwd: input.directory, env: input.env, encoding: "latin1", input: input.input })
  }
  try {
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", execute, identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const [off, on] = await [false, true].reduce<Promise<string[][][]>>(async (before, enabled) => {
      const done = await before
      Egress.configure(LocalPolicy.resolve({ global: { enabled } }))
      const snapshot = await runner.snapshot()
      seen.length = 0
      await writeFile(path.join(f.project, "README.md"), `Local ${enabled}\n`)
      expect((await runner.stage(snapshot, f.project))?.files).toBe(1)
      await runner.commit(snapshot, f.project, "Fixture [skip ci]")
      return [...done, [...seen]]
    }, Promise.resolve([]))
    expect(off).toEqual(on!)
    expect(off!.filter((args) => args[0] === "add")).toEqual([])
    expect(off!.filter((args) => args.includes("commit"))).toEqual([
      ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--no-verify", "--allow-empty", "-m", "Fixture [skip ci]"],
    ])
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})

test("a git Vector Local refuses maps nothing, stages nothing and says why on this computer", async () => {
  const f = await linkedRepository()
  const elsewhere = path.join(f.root, "elsewhere")
  const reasons: string[] = []
  try {
    await mkdir(elsewhere)
    const runner = createEverywhereGit({ directory: f.project, repository: "acme/app", refused: (reason) => reasons.push(reason),
      identity: { name: "Fixture", email: "fixture@example.invalid" } })
    const snapshot = await runner.snapshot()
    await plantCommondir(f.project, elsewhere)
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    expect(await runner.mapping()).toBe("unavailable")
    const refused = await runner.stage(snapshot, f.project).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(GitGuard.Refused)
    expect(await runner.push(snapshot, f.project, "vector/ve-abcdefghijkl")).toBe(false)
    expect(new Set(reasons)).toEqual(new Set([(refused as Error).message]))
    expect(reasons[0]).toStartWith("Vector did not run git here.")
    expect(reasons[0]).toContain("commondir")
  } finally {
    Egress.configure(LocalPolicy.OFF)
    await rm(f.root, { recursive: true, force: true })
  }
})
