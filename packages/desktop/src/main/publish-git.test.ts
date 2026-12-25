import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { OpenFolders } from "@vectordevai/core/open-folders"
import {
  git,
  installFailingCheck,
  plantCommondir,
  plantGit,
  plantInside,
  plantLinkedBin,
  repository,
  temporary,
} from "./git.fixture"

// The GitHub and GitLab buttons and an agent's pull request, on real repositories an agent has written in. Pushes go to
// a bare repository beside them, and the sign-ins and the GitHub CLI are stand-ins, so nothing leaves this computer.
const electronMock = {
  app: { isPackaged: false, getPath: () => "/tmp", getVersion: () => "test", on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => undefined },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
const signedIn = { vector: true }
mock.module("./github-auth", () => ({
  createRepo: () => undefined,
  getGithubToken: async () => (signedIn.vector ? "stand-in" : undefined),
}))
mock.module("./gitlab-auth", () => ({ createRepo: () => undefined, getGitlabToken: () => "stand-in" }))

const github = await import("./github")
const gitlab = await import("./gitlab")
const { resolveGithubAccess } = await import("./github-access")
const { refreshAgentEnvironment } = await import("./external-agents")
const { usePostingEngine } = await import("./posting-check")

// Whatever a test gets wrong, git reaches only repositories on this computer.
process.env.GIT_ALLOW_PROTOCOL = "file"
const before = { PATH: process.env.PATH, SHELL: process.env.SHELL, GH_STAND_IN_HOSTS: "" }
const local = (enabled: boolean) => {
  // The person allows git and GitHub: without that no push or pull request starts (local-git.test.ts).
  const allow = ["github", "git-remote"].map((source) => ({ source, reason: "a test" }))
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true, allow } }) : LocalPolicy.OFF)
}

beforeEach(() => {
  local(false)
  signedIn.vector = true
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
 * A GitHub CLI that starts git in the project as the real one does: `pr create` asks for the status whatever it is told
 * (2.45, 2.60), and `repo create --push` pushes. It writes down its arguments, one to a line, after its own folder.
 */
async function standInGithubCli(folder: string) {
  const bin = join(folder, "bin")
  const log = join(folder, "gh.log")
  await mkdir(bin)
  await writeFile(
    join(bin, "gh"),
    `#!/bin/sh
printf '%s\\n' "$PWD" "$@" -- >> '${log}'
case "$1 $2" in
  "--version ") echo "gh version 2.89.0";;
  "auth status") for host in ${"${GH_STAND_IN_HOSTS:-github.com}"}; do echo "Logged in to $host account owner"; done;;
  "auth token") echo "gho_owner";;
  "pr view") git remote -v > /dev/null; exit 1;;
  "pr create")
    git status --porcelain > /dev/null
    echo "https://github.com/acme/app/pull/7";;
  "api --hostname")
    case "$4" in
      repos/gone/*) echo "gh: Not Found (HTTP 404)" >&2; exit 1;;
      */pulls) echo "https://$3/acme/app/pull/7";;
      *) echo "trunk";;
    esac;;
  "repo create")
    git remote add origin https://github.com/acme/app.git && git push -q --set-upstream origin HEAD
    echo "https://github.com/acme/app";;
esac
`,
    { mode: 0o755 },
  )
  process.env.PATH = [bin, process.env.PATH].join(delimiter)
  refreshAgentEnvironment()
  /** Each call since the last look, as [its folder, ...its arguments]. */
  const calls = async () => {
    const text = await readFile(log, "utf8")
    await rm(log)
    return text
      .split("\n--\n")
      .filter(Boolean)
      .map((call) => call.split("\n"))
  }
  return { bin, calls }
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

  test("makes no commit when git cannot say whether anything is staged", async () => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    process.env.PATH = await installFailingCheck(join(tmp.path, "git"))
    refreshAgentEnvironment()
    local(true)
    const result = await press(root)
    expect(result.ok).toBe(false)
    expect(result.error).toContain("nothing was committed. fatal: the disk is slow")
    expect(git(root, "rev-list", "--count", "main")).toBe("1\n")
    expect(git(remote, "branch")).toBe("")
    // With Vector Local off git finds out for itself when it commits, and never makes an empty commit.
    local(false)
    await writeFile(join(root, "new"), "new\n")
    expect(await press(root)).toMatchObject({ ok: true })
    expect(git(remote, "rev-list", "--count", "main")).toBe("2\n")
  })

  const refusals: [name: string, refuse: (root: string) => Promise<unknown>, error: string | RegExp][] = [
    [
      "a commit check refuses",
      (root) =>
        writeFile(join(root, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho 'lint: 1 error' >&2\nexit 1\n", {
          mode: 0o755,
        }),
      "lint: 1 error",
    ],
    [
      "the commit cannot be signed",
      async (root) => {
        git(root, "config", "commit.gpgsign", "true")
        git(root, "config", "gpg.format", "openpgp")
        git(root, "config", "gpg.program", "/bin/false")
      },
      "failed to write commit object",
    ],
    [
      "another git holds the index",
      (root) => writeFile(join(root, ".git", "index.lock"), ""),
      // What git advises, in its older words and in its newer ones.
      /remove the file manually to continue|the lock file may be stale/,
    ],
  ]
  test.each(refusals)("pushes nothing and says why when %s", async (_name, refuse, error) => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    await writeFile(join(root, "new"), "new\n")
    await refuse(root)
    for (const enabled of [false, true]) {
      local(enabled)
      const result = await press(root)
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(error) })
      expect(git(remote, "branch")).toBe("")
      expect(git(root, "rev-list", "--count", "main")).toBe("1\n")
    }
  })

  test("commits and pushes nothing while the repository is on no branch", async () => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    git(root, "switch", "-q", "--detach")
    await writeFile(join(root, "new"), "new\n")
    const result = await press(root)
    expect(result.ok).toBe(false)
    expect(result.error).toContain("branch")
    expect(git(remote, "branch")).toBe("")
    expect(git(root, "rev-list", "--count", "HEAD")).toBe("1\n")
  })

  test("says why when Vector Local does not let git start", async () => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    await plantCommondir(root, join(tmp.path, "elsewhere"))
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
    expect(await cli.calls()).toContainEqual([root, ..."repo create app --source . --push --private".split(" ")])
  })

  // `gh pr create` looks inside the repositories in the one it runs in, and git has no setting that says not to.
  test("opens a pull request in no repository with Vector Local on", async () => {
    await using tmp = await temporary()
    const { root, marker } = await project(tmp.path)
    const cli = await standInGithubCli(tmp.path)
    const create = () => github.createPullRequest({ projectPath: root, title: "@A title", body: "A body" })
    expect(await create()).toMatchObject({ ok: true, url: "https://github.com/acme/app/pull/7" })
    expect(await cli.calls()).toContainEqual([root, "pr", "create", "--title", "@A title", "--body", "A body"])
    await plantInside(root, marker)
    // A fork's clone: the pull request belongs to the original.
    git(root, "remote", "add", "upstream", "git@github.com:original/app.git")
    local(true)
    expect(await create()).toMatchObject({ ok: true, url: "https://github.com/acme/app/pull/7" })
    expect(existsSync(marker)).toBe(false)
    const calls = await cli.calls()
    expect(calls.filter((call) => call[1] === "pr" && call[2] === "create")).toEqual([])
    const api = calls.filter((call) => call[1] === "api")
    expect(api.map((call) => call[0])).not.toContain(root)
    expect(api.map((call) => call.slice(1))).toEqual([
      ["api", "--hostname", "github.com", "repos/original/app", "--jq", ".default_branch"],
      [
        ...["api", "--hostname", "github.com", "repos/original/app/pulls", "--method", "POST", "--jq", ".html_url"],
        ...["--raw-field", "title=@A title", "--raw-field", "body=A body"],
        ...["--raw-field", "head=acme:main", "--raw-field", "base=trunk"],
      ],
    ])
  })

  const places: [name: string, setup: (root: string) => void, request: string[]][] = [
    [
      "in the owner's fork, where they chose it over the original",
      (root) => {
        git(root, "remote", "add", "upstream", "https://github.com/bigco/app.git")
        git(root, "config", "remote.origin.gh-resolved", "base")
      },
      ["github.com", "repos/acme/app/pulls", "head=acme:work"],
    ],
    [
      "in another repository the owner chose",
      (root) => git(root, "config", "remote.origin.gh-resolved", "bigco/app"),
      ["github.com", "repos/bigco/app/pulls", "head=acme:work"],
    ],
    [
      "for an address the settings shorten",
      (root) => {
        git(root, "config", "url.https://github.com/.insteadOf", "gh:")
        git(root, "remote", "set-url", "origin", "gh:acme/app")
      },
      ["github.com", "repos/acme/app/pulls", "head=acme:work"],
    ],
    [
      "for an account's own name in the ssh settings",
      (root) => git(root, "remote", "set-url", "origin", "git@github-work:acme/app.git"),
      ["github.com", "repos/acme/app/pulls", "head=acme:work"],
    ],
    [
      "on a company's own server",
      (root) => git(root, "remote", "set-url", "origin", "ssh://git@git.acme.test:2222/acme/app.git"),
      ["git.acme.test", "repos/acme/app/pulls", "head=acme:work"],
    ],
    [
      "not on a server without a sign-in",
      (root) => git(root, "remote", "add", "upstream", "https://gitlab.com/bigco/app.git"),
      ["github.com", "repos/acme/app/pulls", "head=acme:work"],
    ],
    [
      "between two repositories of one owner",
      (root) => git(root, "remote", "add", "upstream", "https://github.com/acme/original.git"),
      ["github.com", "repos/acme/original/pulls", "head=acme:work", "head_repo=app"],
    ],
  ]
  test.each(places)("opens a pull request %s", async (_name, setup, request) => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    const cli = await standInGithubCli(tmp.path)
    // Knows the one name, and answers any other with the name itself, as ssh does.
    await writeFile(
      join(cli.bin, "ssh"),
      `#!/bin/sh\n[ "$1" = -G ] || exit 1\ncase "$2" in github-work) echo "hostname github.com";; *) echo "hostname $2";; esac\n`,
      { mode: 0o755 },
    )
    process.env.GH_STAND_IN_HOSTS = "github.com git.acme.test"
    setup(root)
    git(root, "config", "remote.origin.pushurl", remote)
    git(root, "switch", "-q", "-c", "work")
    refreshAgentEnvironment()
    local(true)
    const result = await github.createPullRequest({ projectPath: root, title: "A title" })
    expect(result).toMatchObject({ ok: true, url: `https://${request[0]}/acme/app/pull/7` })
    expect(git(remote, "branch", "--format=%(refname:short)")).toBe("work\n")
    const sent = (await cli.calls()).filter((call) => call[1] === "api" && call[4]?.endsWith("/pulls"))
    expect(sent).toHaveLength(1)
    expect([sent[0]?.[3], sent[0]?.[4], ...(sent[0] ?? []).filter((word) => /^head(?:_repo)?=/.test(word))]).toEqual(
      request,
    )
  })

  const nowhere: [name: string, address: string | undefined, error: string][] = [
    [
      "none of its remotes leads to a server with a sign-in",
      undefined,
      "None of this repository's remotes leads to github.com,",
    ],
    [
      "GitHub does not show it",
      "https://github.com/gone/app.git",
      "Vector could not read gone/app on github.com, where the pull request goes. gh: Not Found (HTTP 404)",
    ],
  ]
  test.each(nowhere)("commits and pushes nothing when %s", async (_name, address, error) => {
    await using tmp = await temporary()
    const { root, remote } = await project(tmp.path)
    await standInGithubCli(tmp.path)
    git(root, "remote", "set-url", "origin", address ?? remote)
    git(root, "config", "remote.origin.pushurl", remote)
    await writeFile(join(root, "new"), "new\n")
    local(true)
    const result = await github.createPullRequest({ projectPath: root, title: "A title" })
    expect(result.ok).toBe(false)
    expect(result.error).toContain(error)
    expect(git(remote, "branch")).toBe("")
    expect(git(root, "rev-list", "--count", "main")).toBe("1\n")
    expect(git(root, "status", "--porcelain")).toBe("?? new\n")
  })

  // It acts with the person's sign-in, and `gh auth token` hands it over.
  test("is never one from the project, nor from one Vector has open where no project is known", async () => {
    await using tmp = await temporary()
    const { root, marker } = await project(tmp.path)
    const cli = await standInGithubCli(tmp.path)
    process.env.PATH = await plantLinkedBin(root, join(tmp.path, "elsewhere"), marker, ["gh", "git"])
    refreshAgentEnvironment()
    OpenFolders.add(root)
    signedIn.vector = false
    for (const enabled of [false, true]) {
      local(enabled)
      expect(await github.detectGithub()).toMatchObject({ ghInstalled: true, login: "owner" })
      expect(await github.detectGithub(undefined, root)).toMatchObject({ ghInstalled: true, login: "owner" })
      expect(await github.createPullRequest({ projectPath: root, title: "A title" })).toMatchObject({ ok: true })
      expect(await resolveGithubAccess()).toEqual({ token: "gho_owner", source: "gh" })
      expect(await resolveGithubAccess(root)).toEqual({ token: "gho_owner", source: "gh" })
    }
    expect(existsSync(marker)).toBe(false)
    // With none installed on PATH it is another installed one or none, but not the planted one.
    await rm(join(cli.bin, "gh"))
    await github.detectGithub(undefined, root)
    expect(existsSync(marker)).toBe(false)
  })
})
