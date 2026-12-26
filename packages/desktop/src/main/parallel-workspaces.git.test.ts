import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { GitState } from "@vectordevai/core/git-state"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { trust } from "../../../core/test/fixture/git-programs"
import {
  git,
  installFailingCheck,
  plantCommondir,
  plantFilter,
  plantGit,
  plantInside,
  repository,
  temporary,
} from "./git.fixture"

// Parallel workspaces on a repository an agent has written in, with a real git and Vector's own store in memory.
let userData = ""
const store = new Map<string, Map<string, unknown>>()
const electronMock = {
  app: { isPackaged: false, getPath: () => userData, getVersion: () => "test", on: () => undefined },
  safeStorage: { isEncryptionAvailable: () => false },
  shell: { openExternal: async () => undefined, openPath: async () => "" },
  BrowserWindow: class {},
  ipcMain: { handle: () => undefined, on: () => undefined },
  Notification: class {
    static isSupported() {
      return false
    }
  },
  dialog: {},
  clipboard: {},
  systemPreferences: {},
  utilityProcess: {},
  net: {},
}
mock.module("electron", () => ({ default: electronMock, ...electronMock }))
mock.module("./store", () => ({
  getStore: (name = "default") => {
    const bucket = store.get(name) ?? new Map<string, unknown>()
    store.set(name, bucket)
    return {
      get: (key: string) => bucket.get(key),
      set: (key: string, value: unknown) => bucket.set(key, value),
      delete: (key: string) => bucket.delete(key),
      path: join(userData, `${name}.json`),
    }
  },
  removeStoreFileIfEmpty: () => undefined,
}))

const {
  createParallelWorkspace,
  discardParallelWorkspace,
  mainWorkingTreeDiff,
  mergeParallelWorkspace,
  openParallelWorkspacePullRequest,
  removeParallelWorkspaceRecord,
} = await import("./parallel-workspaces")
const { refreshAgentEnvironment } = await import("./external-agents")
const { usePostingEngine } = await import("./posting-check")

const { PATH, SHELL } = process.env
const local = (enabled: boolean) => {
  // The person allows git and GitHub: without that no push or pull request starts (local-git.test.ts).
  const allow = ["github", "git-remote"].map((source) => ({ source, reason: "a test" }))
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true, allow } }) : LocalPolicy.OFF)
}

beforeEach(() => {
  local(false)
  store.clear()
  usePostingEngine(
    () => Promise.reject(new Error("no engine in this test")),
    async () => 0,
  )
})
afterEach(() => {
  local(false)
  Object.assign(process.env, { PATH, SHELL })
  refreshAgentEnvironment()
})

/** A project with a workspace beside it whose agent changed `f` and added `new`. */
async function workspace(folder: string, prepare: (root: string, marker: string) => Promise<unknown>) {
  userData = join(folder, "data")
  await mkdir(userData)
  const root = await repository(join(folder, "project"))
  const marker = join(folder, "planted-ran")
  await prepare(root, marker)
  const created = await createParallelWorkspace({
    name: "Edit",
    taskPrompt: "Edit",
    parentSessionId: "ses-1",
    sourcePath: root,
  })
  expect(created.isolation).toBe("git-worktree")
  await writeFile(join(created.isolatedPath, "f"), "2222\n")
  await writeFile(join(created.isolatedPath, "new"), "new\n")
  return { root, marker, id: created.id, isolatedPath: created.isolatedPath }
}

describe.skipIf(process.platform === "win32")("parallel workspaces in a repository an agent has written in", () => {
  test("make, merge and commit with Vector Local on, and run nothing a repository inside names", async () => {
    await using tmp = await temporary()
    local(true)
    const { root, marker, id } = await workspace(tmp.path, plantInside)
    await mainWorkingTreeDiff(root)
    const merged = await mergeParallelWorkspace(id, false, { message: "Take the edit" })
    expect(merged).toMatchObject({ status: "merged", error: undefined })
    expect(merged.finalSummary).toContain("Committed to main:")
    expect(git(root, "log", "-1", "--name-only", "--format=%s")).toBe("Take the edit\n\nf\nnew\n")
    expect(existsSync(marker)).toBe(false)
  })

  test("keep the merge but commit nothing when git did not find a filter's program", async () => {
    await using tmp = await temporary()
    local(true)
    const { root, id } = await workspace(tmp.path, async (root) => {
      await writeFile(join(root, ".gitattributes"), "f filter=gone\n")
      git(root, "add", ".gitattributes")
      git(root, "commit", "-qm", "filter")
      git(root, "config", "filter.gone.clean", "vector-test-no-such-program")
      // Its own filter runs because the person trusts the repository.
      GitState.setGlobal({ state: join(tmp.path, "state") })
      await trust(root)
    })
    const merged = await mergeParallelWorkspace(id, false, { message: "Take the edit" })
    expect(merged.status).toBe("merged")
    expect(merged.error).toContain('Git did not find the program of the filter "vector-test-no-such-program"')
    expect(git(root, "log", "-1", "--format=%s").trim()).toBe("filter")
    expect(await readFile(join(root, "f"), "utf8")).toBe("2222\n")
  })

  // Git itself says what is new in a submodule only by running there with that one's own settings.
  test("stop for what is new in a submodule, keep what it ignores, and run nothing its settings name", async () => {
    await using tmp = await temporary()
    local(true)
    const { root, marker, id, isolatedPath } = await workspace(tmp.path, async (root) => {
      const inner = await repository(join(root, "inner"))
      await writeFile(join(inner, ".gitignore"), "*.env\n")
      git(inner, "add", ".gitignore")
      git(inner, "commit", "-qm", "ignore")
      git(root, "add", "inner")
      git(root, "commit", "-qm", "inner")
    })
    const inner = join(isolatedPath, "inner")
    git(isolatedPath, "clone", "-q", join(root, "inner"), "inner")
    await plantFilter(inner, marker)
    await writeFile(join(inner, "f"), "1111\n")
    await expect(mergeParallelWorkspace(id)).rejects.toThrow("inner is its own Git repository or a submodule")
    expect(existsSync(marker)).toBe(false)

    await writeFile(join(inner, "f"), "0000\n")
    await writeFile(join(inner, "keys.env"), "by hand\n")
    const merged = await mergeParallelWorkspace(id)
    expect(merged).toMatchObject({ status: "merged", error: undefined })
    expect(await readFile(join(merged.checkpointPath!, "..", "left-behind", "inner", "keys.env"), "utf8")).toBe(
      "by hand\n",
    )
    expect(existsSync(marker)).toBe(false)
  })

  // `gh pr create` asks git for the status of the repository it runs in, which looks inside the ones in it.
  test("open a pull request of the reviewed files with Vector Local on, and run nothing", async () => {
    await using tmp = await temporary()
    const remote = join(tmp.path, "remote.git")
    const log = join(tmp.path, "gh.log")
    const bin = join(tmp.path, "bin")
    await mkdir(bin)
    git(tmp.path, "init", "-q", "--bare", "-b", "main", remote)
    await writeFile(
      join(bin, "gh"),
      `#!/bin/sh
{ printf '%s ' "$PWD" "$@" | tr '\\n' ' '; echo; } >> '${log}'
case "$1 $2" in
  "--version ") echo "gh version 2.89.0";;
  "auth status") echo "Logged in to git.acme.test account owner";;
  "api --hostname") echo "https://git.acme.test/acme/app/pull/7";;
  *) exit 1;;
esac
`,
      { mode: 0o755 },
    )
    // Stands in for a company's own server, whose name leads nowhere, with the repository beside the project.
    await writeFile(
      join(bin, "ssh"),
      `#!/bin/sh
[ "$1" = -G ] && exec echo "hostname $2"
for last; do :; done
exec git "$(expr "$last" : 'git-\\([a-z-]*\\)')" '${remote}'
`,
      { mode: 0o755 },
    )
    // The login shell would put its own folders, and a real gh in them, first.
    Object.assign(process.env, { PATH: [bin, PATH].join(delimiter), SHELL: "/bin/false" })
    refreshAgentEnvironment()
    local(true)
    const { marker, id } = await workspace(tmp.path, async (root, marker) => {
      await plantInside(root, marker)
      git(root, "remote", "add", "origin", "git@git.acme.test:acme/app.git")
      git(root, "push", "-q", remote, "main")
      // The CLI would choose this one, and an agent's work goes where its branch is.
      git(root, "remote", "add", "upstream", "git@git.acme.test:original/app.git")
    })
    const opened = await openParallelWorkspacePullRequest(id)
    expect(opened.pullRequestUrl).toBe("https://git.acme.test/acme/app/pull/7")
    expect(git(remote, "log", "--name-only", "--format=%s", `main..${opened.gitBranch}`)).toBe("Edit\n\nf\nnew\n")
    expect(existsSync(marker)).toBe(false)
    const calls = (await readFile(log, "utf8")).split("\n")
    expect(calls.filter((call) => call.includes("pr create"))).toEqual([])
    const [sent, ...more] = calls.filter((call) => call.includes(" api "))
    expect(more).toEqual([])
    expect(sent).toContain("api --hostname git.acme.test repos/acme/app/pulls --method POST")
    expect(sent).toContain(`--raw-field head=acme:${opened.gitBranch} --raw-field base=main`)
  })

  test("never run a git from the project, with Vector Local off", async () => {
    await using tmp = await temporary()
    const { root, marker, id } = await workspace(tmp.path, async (root, marker) => {
      process.env.PATH = await plantGit(root, marker)
      await writeFile(join(root, ".git", "info", "exclude"), "node_modules\n")
    })
    expect(await mergeParallelWorkspace(id, false, { message: "Take the edit" })).toMatchObject({ status: "merged" })
    expect(git(root, "log", "-1", "--format=%s")).toBe("Take the edit\n")
    expect(existsSync(marker)).toBe(false)
  })

  test("make no commit when git cannot say whether anything is staged", async () => {
    await using tmp = await temporary()
    local(true)
    const { root, id } = await workspace(tmp.path, async () => undefined)
    process.env.PATH = await installFailingCheck(join(tmp.path, "git"))
    const merged = await mergeParallelWorkspace(id, false, { message: "Take the edit" })
    expect(merged.status).toBe("merged")
    expect(merged.error).toContain("nothing was committed. fatal: the disk is slow")
    expect(git(root, "log", "-1", "--format=%s")).toBe("initial\n")
  })

  test("say why when Vector Local does not let git start", async () => {
    await using tmp = await temporary()
    local(true)
    const { root, id, isolatedPath } = await workspace(tmp.path, async () => undefined)
    await plantCommondir(root, tmp.path)
    const planted = join(root, ".git", "commondir")
    await expect(mainWorkingTreeDiff(root)).rejects.toThrow(planted)
    await expect(
      createParallelWorkspace({ name: "Next", taskPrompt: "Next", parentSessionId: "ses-1", sourcePath: root }),
    ).rejects.toThrow(planted)
    await expect(mergeParallelWorkspace(id)).rejects.toThrow(planted)

    // Nothing of a workspace goes while git cannot take its checkout out of the repository, and it says so.
    const discarded = await discardParallelWorkspace(id)
    const left = `Vector left the isolated copy in ${isolatedPath}. Vector did not run`
    expect(discarded.logs.join("\n")).toContain(left)
    expect(discarded).toMatchObject({
      status: "discarded",
      error: expect.stringContaining(left),
      lastAction: "Discarded; the isolated copy is still on this computer",
    })
    // Remove asks first, as the folder holds a file the repository does not.
    const asked = async () => ({
      question: await removeParallelWorkspaceRecord(id).then(
        () => "",
        (error: Error) => error.message,
      ),
    })
    const shown = await asked()
    expect(shown.question).toContain("1 file in its folder is not the same in the repository, and is deleted too: new")
    await expect(removeParallelWorkspaceRecord(id, shown)).rejects.toThrow(planted)
    expect(existsSync(isolatedPath)).toBe(true)
    await rm(planted)
    expect(await removeParallelWorkspaceRecord(id, await asked())).toEqual([])
    expect(existsSync(isolatedPath)).toBe(false)
    expect(git(root, "branch", "--format=%(refname:short)")).toBe("main\n")
  })
})
