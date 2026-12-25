import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync, writeFileSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { GitGuard } from "@vectordevai/core/git-guard"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { git, plantCommondir, plantGit, plantInside, repository, temporary } from "./git.fixture"

// What the cloud, CI, pull request and coding agent screens read from a project with git, in a project an agent has
// written in. Each runs outside any sandbox.
let userData = ""
const electronMock = {
  app: { getPath: () => userData, on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => undefined },
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
const stores = new Map<string, Map<string, unknown>>()
mock.module("./store", () => ({
  getStore: (name = "default") => {
    const bucket = stores.get(name) ?? new Map<string, unknown>()
    stores.set(name, bucket)
    return {
      get: (key: string) => bucket.get(key),
      set: (key: string, value: unknown) => {
        writeFileSync(join(userData, name), "")
        bucket.set(key, value)
      },
      delete: (key: string) => bucket.delete(key),
      path: join(userData, name),
    }
  },
  removeStoreFileIfEmpty: () => undefined,
  removeStoreFile: () => undefined,
}))

const { detectCiRepo } = await import("./ci-watch")
const { applyEnv, setEnv } = await import("./cloud-console")
const { resolveCloudScope } = await import("./cloud-scope")
const { ensureEnvIgnored, envTracked } = await import("./cloud-supabase-env")
const { prepareWorkspace, refreshAgentEnvironment } = await import("./external-agents")
const { gitRemotes } = await import("./github-api")
const { readGitMetadata } = await import("./publish")

const before = { PATH: process.env.PATH, SHELL: process.env.SHELL, key: process.env.VECTOR_CREDENTIAL_KEY }
const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)

beforeAll(async () => {
  userData = await mkdtemp(join(tmpdir(), "vector-reads-data-"))
  process.env.VECTOR_CREDENTIAL_KEY = Buffer.alloc(32, 7).toString("base64")
  // A shell Vector does not ask for its PATH, so the tests' own decides which git comes first.
  process.env.SHELL = "/usr/bin/nu"
})
afterAll(async () => {
  Object.assign(process.env, { SHELL: before.SHELL })
  if (before.key === undefined) delete process.env.VECTOR_CREDENTIAL_KEY
  await rm(userData, { recursive: true, force: true })
})
beforeEach(() => void local(false))
afterEach(() => {
  local(false)
  process.env.PATH = before.PATH
})

// Every reader, with what it answers for a repository on main whose origin is acme/app.
const readers = [
  ["the commit a deployment came from", readGitMetadata, { branch: "main", commitMessage: "initial", dirty: false }],
  [
    "the repository whose CI runs show",
    detectCiRepo,
    { ok: true, repo: { owner: "acme", name: "app", branch: "main" } },
  ],
  ["the project a folder's cloud state belongs to", resolveCloudScope, {}],
  ["whether git tracks .env", envTracked, false],
  ["whether git ignores .env", ensureEnvIgnored, { added: false, tracked: false }],
  ["the GitHub remotes", gitRemotes, [{ name: "origin", url: "https://github.com/acme/app.git" }]],
  ["the checkout for a coding agent", prepareWorkspace, { isolation: "git-worktree" }],
] as const

async function project(folder: string) {
  const root = await repository(join(folder, "project"))
  git(root, "remote", "add", "origin", "https://github.com/acme/app.git")
  await writeFile(join(root, ".git", "info", "exclude"), "node_modules\n.env\n")
  return { root, marker: join(folder, "planted-ran") }
}

describe.skipIf(process.platform === "win32").each(readers)("%s", (_name, read, answer) => {
  const matches = (value: unknown) =>
    typeof answer === "object" ? expect(value).toMatchObject(answer) : expect(value).toBe(answer)

  test("is read without a git from the project", async () => {
    await using tmp = await temporary()
    const { root, marker } = await project(tmp.path)
    process.env.PATH = await plantGit(root, marker)
    refreshAgentEnvironment()
    matches(await read(root))
    expect(existsSync(marker)).toBe(false)
  })

  test("is read with Vector Local on without running what a repository inside names", async () => {
    await using tmp = await temporary()
    const { root, marker } = await project(tmp.path)
    refreshAgentEnvironment()
    await plantInside(root, marker)
    git(root, "commit", "-q", "--amend", "-m", "initial")
    local(true)
    matches(await read(root))
    expect(existsSync(marker)).toBe(false)
  })

  test("says why when Vector Local does not let git start", async () => {
    await using tmp = await temporary()
    const { root } = await project(tmp.path)
    await plantCommondir(root, tmp.path)
    refreshAgentEnvironment()
    local(true)
    const said = await read(root).then(
      (value) => JSON.stringify(value),
      (error: Error) => error.message,
    )
    expect(said).toContain("Vector did not run git here.")
    expect(said).toContain(join(root, ".git", "commondir"))
  })
})

test("a git that could not read the remotes is not taken for a repository without any", async () => {
  await using tmp = await temporary()
  const root = await repository(join(tmp.path, "project"))
  refreshAgentEnvironment()
  expect(await gitRemotes(root)).toEqual([])
  await writeFile(join(root, ".git", "config"), "[remote\n")
  await expect(gitRemotes(root)).rejects.toThrow("bad config")
})

test("a repository that belongs to someone else is not taken for one without a remote", async () => {
  await using tmp = await temporary()
  const root = await repository(join(tmp.path, "project"))
  await git(root, "remote", "add", "origin", "https://github.com/acme/app.git")
  // Git's own switch for its tests: every repository counts as another person's. A build machine's system settings can
  // trust every folder.
  process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1"
  process.env.GIT_CONFIG_NOSYSTEM = "1"
  try {
    await expect(gitRemotes(root)).rejects.toThrow("safe.directory")
    expect(await gitRemotes(tmp.path)).toEqual([])
  } finally {
    delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER
    delete process.env.GIT_CONFIG_NOSYSTEM
  }
})

test.skipIf(process.platform === "win32")("a Mac without git says how to install it", async () => {
  await using tmp = await temporary()
  const root = await repository(join(tmp.path, "project"))
  const bin = join(tmp.path, "bin")
  await mkdir(bin)
  await writeFile(
    join(bin, "git"),
    "#!/bin/sh\necho 'xcode-select: note: No developer tools were found' >&2\nexit 1\n",
    {
      mode: 0o755,
    },
  )
  process.env.PATH = `${bin}:${before.PATH}`
  refreshAgentEnvironment()
  await expect(gitRemotes(root)).rejects.toThrow("xcode-select --install")
})

test.skipIf(process.platform === "win32")(
  "no value reaches .env while git cannot say whether it is committed",
  async () => {
    await using tmp = await temporary()
    const { root } = await project(tmp.path)
    await rm(join(root, ".git", "info", "exclude"))
    await plantCommondir(root, tmp.path)
    local(true)
    setEnv(root, undefined, "PUBLIC_NAME", "shop", "public")
    await expect(applyEnv(root)).rejects.toBeInstanceOf(GitGuard.Refused)
    expect(existsSync(join(root, ".env"))).toBe(false)
    await rm(join(root, ".git", "commondir"))
    await applyEnv(root)
    expect(await readFile(join(root, ".env"), "utf8")).toContain("PUBLIC_NAME=shop")
    expect(git(root, "check-ignore", ".env")).toBe(".env\n")
  },
)
