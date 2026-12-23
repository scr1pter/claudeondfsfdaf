import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { git, plantCommondir, plantGit, plantInside, repository, temporary } from "./git.fixture"

// The GitHub and GitLab buttons and an agent's pull request, on real repositories an agent has written in. Pushes go to
// a bare repository beside them, and the sign-ins and the GitHub CLI are stand-ins, so nothing leaves this computer.
const electronMock = {
  app: { isPackaged: false, getPath: () => "/tmp", getVersion: () => "test", on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => undefined },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
mock.module("./github-auth", () => ({ createRepo: () => undefined, getGithubToken: async () => "stand-in" }))
mock.module("./gitlab-auth", () => ({ createRepo: () => undefined, getGitlabToken: () => "stand-in" }))

const github = await import("./github")
const gitlab = await import("./gitlab")
const { refreshAgentEnvironment } = await import("./external-agents")
const { usePostingEngine } = await import("./posting-check")

// Whatever a test gets wrong, git reaches only repositories on this computer.
process.env.GIT_ALLOW_PROTOCOL = "file"
const before = { PATH: process.env.PATH, SHELL: process.env.SHELL }
const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)

beforeEach(() => {
  local(false)
  // A shell Vector does not ask for its PATH, so the tests' own decides which GitHub CLI runs.
  process.env.SHELL = "/usr/bin/nu"
  usePostingEngine(
    () => Promise.reject(new Error("no engine in this test")),
    async () => 0,
  )
})
afterEach(() => {
  local(false)
  Object.assign(process.env, before)
})

/** A project whose GitHub and GitLab addresses lead to a bare repository beside it, with a new file to publish. */
async function project(folder: string) {
  const root = await repository(join(folder, "project"))
  const remote = join(folder, "remote.git")
  git(folder, "init", "-q", "--bare", remote)
  for (const address of ["https://github.com/acme/app.git", "https://gitlab.com/acme/app.git"])
    git(root, "config", "--add", `url.${remote}.pushInsteadOf`, address)
  git(root, "remote", "add", "origin", "https://github.com/acme/app.git")
  return { root, remote, marker: join(folder, "planted-ran") }
}

/**
 * A GitHub CLI that starts git in the project as the real one does (2.89): `pr create` asks for the status unless it is
 * told the branch, and `repo create --push` pushes. It writes down its arguments.
 */
async function standInGithubCli(folder: string) {
  const bin = join(folder, "bin")
  const log = join(folder, "gh.log")
  await mkdir(bin)
  await writeFile(
    join(bin, "gh"),
    `#!/bin/sh
echo "$*" >> '${log}'
case "$1 $2" in
  "--version ") echo "gh version 2.89.0";;
  "auth status") echo "Logged in to github.com account owner";;
  "pr view") git remote -v > /dev/null; exit 1;;
  "pr create")
    case " $* " in *" --head "*) ;; *) git status --porcelain > /dev/null;; esac
    echo "https://github.com/acme/app/pull/7";;
  "repo create")
    git remote add origin https://github.com/acme/app.git && git push -q --set-upstream origin HEAD
    echo "https://github.com/acme/app";;
esac
`,
    { mode: 0o755 },
  )
  process.env.PATH = [bin, process.env.PATH].join(delimiter)
  refreshAgentEnvironment()
  return { calls: () => readFile(log, "utf8") }
}

const buttons = [
  ["the GitHub button", (projectPath: string) => github.publishToGithub({ projectPath })],
  ["the GitHub button, signed in", (projectPath: string) => github.pushWithOauth({ projectPath })],
  [
    "the GitLab button",
    (projectPath: string) =>
      gitlab.pushWithOauth({
        projectPath,
        repo: { pathWithNamespace: "acme/app", httpUrl: "https://gitlab.com/acme/app.git" },
      }),
  ],
  [
    "an agent's pull request",
    (projectPath: string) => github.createPullRequest({ projectPath, title: "Update from Vector" }),
  ],
] as const

describe.skipIf(process.platform === "win32").each(buttons)("%s", (_name, press) => {
  test("commits and pushes everything with Vector Local on, and runs nothing a repository inside names", async () => {
    await using tmp = await temporary()
    const { root, remote, marker } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    await plantInside(root, marker)
    await writeFile(join(root, "new"), "new\n")
    local(true)
    expect(await press(root)).toMatchObject({ ok: true })
    expect(existsSync(marker)).toBe(false)
    expect(git(remote, "log", "-1", "--name-only", "--format=%s", "main")).toBe("Update from Vector\n\nnew\n")
    // Nothing is left to commit, and finding that out does not look inside either.
    expect(await press(root)).toMatchObject({ ok: true })
    expect(existsSync(marker)).toBe(false)
    expect(git(remote, "rev-list", "--count", "main")).toBe("3\n")
  })

  test("does the same with Vector Local off, and never runs a git from the project", async () => {
    await using tmp = await temporary()
    const { root, remote, marker } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    process.env.PATH = await plantGit(root, marker)
    refreshAgentEnvironment()
    const result = await press(root)
    expect(result).toMatchObject({ ok: true })
    expect(result.log).toContain("$ git add -A")
    expect(existsSync(marker)).toBe(false)
    expect(git(remote, "log", "-1", "--name-only", "--format=%s", "main")).toBe(
      "Update from Vector\n\nnode_modules/.bin/git\n",
    )
  })

  test("says why when Vector Local does not let git start", async () => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    await plantCommondir(root, tmp.path)
    local(true)
    const result = await press(root)
    expect(result.ok).toBe(false)
    expect(result.error).toStartWith("Vector did not run git here.")
    expect(result.error).toContain(join(root, ".git", "commondir"))
    expect(git(remote, "branch")).toBe("")
  })
})

describe.skipIf(process.platform === "win32")("the GitHub CLI in a project", () => {
  test("creates the repository without a git from the project, and pushes no repository inside it", async () => {
    await using tmp = await temporary()
    const { root, remote, marker } = await project(tmp.path)
    git(root, "remote", "remove", "origin")
    const cli = await standInGithubCli(tmp.path)
    process.env.PATH = await plantGit(root, marker)
    refreshAgentEnvironment()
    for (const enabled of [false, true]) {
      local(enabled)
      expect(await github.publishToGithub({ projectPath: root, name: "app" })).toMatchObject({
        ok: true,
        url: "https://github.com/acme/app",
      })
      expect(existsSync(marker)).toBe(false)
      expect(git(remote, "rev-list", "--count", "main")).toBe("2\n")
      git(root, "remote", "remove", "origin")
    }
    expect(await cli.calls()).toContain("repo create app --source . --push --private")
  })

  test("is told the branch of a pull request only with Vector Local on", async () => {
    await using tmp = await temporary()
    const { root } = await project(tmp.path)
    const cli = await standInGithubCli(tmp.path)
    const create = () => github.createPullRequest({ projectPath: root, title: "A title", body: "A body" })
    expect(await create()).toMatchObject({ ok: true, url: "https://github.com/acme/app/pull/7" })
    expect(await cli.calls()).toContain("pr create --title A title --body A body")
    local(true)
    expect(await create()).toMatchObject({ ok: true, url: "https://github.com/acme/app/pull/7" })
    expect(await cli.calls()).toContain("pr create --head acme:main --title A title --body A body")
  })
})
