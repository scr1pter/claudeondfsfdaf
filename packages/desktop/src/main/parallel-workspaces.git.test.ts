import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { existsSync } from "node:fs"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import {
  git,
  installFailingCheck,
  plantCommondir,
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
  removeParallelWorkspaceRecord,
} = await import("./parallel-workspaces")
const { usePostingEngine } = await import("./posting-check")

const PATH = process.env.PATH
const local = (enabled: boolean) =>
  Egress.configure(enabled ? LocalPolicy.resolve({ global: { enabled: true } }) : LocalPolicy.OFF)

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
  process.env.PATH = PATH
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
    await expect(removeParallelWorkspaceRecord(id)).rejects.toThrow(planted)
    expect(existsSync(isolatedPath)).toBe(true)
    await rm(planted)
    expect(await removeParallelWorkspaceRecord(id)).toEqual([])
    expect(existsSync(isolatedPath)).toBe(false)
    expect(git(root, "branch", "--format=%(refname:short)")).toBe("main\n")
  })
})
