import { AgentBrief } from "@vectordevai/core/agent-brief"
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { ParallelWorkspaceRecord } from "./parallel-workspaces"

// The everyday unit checks run this file on Windows too: there git writes "/" between folders and the names in a
// managed copy have "\\". The longer review and merge tests run on Linux.

let userDataPath = ""
const store = new Map<string, Map<string, unknown>>()
// parallel-workspaces pulls in the cloud and publish modules transitively, so
// the stub has to cover every electron export they touch at module load.
const electronMock = {
  app: { isPackaged: false, getPath: () => userDataPath, getVersion: () => "test", on: () => undefined },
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
    if (!store.has(name)) store.set(name, new Map())
    const bucket = store.get(name)!
    return {
      get: (key: string) => bucket.get(key),
      set: (key: string, value: unknown) => bucket.set(key, value),
      delete: (key: string) => bucket.delete(key),
      path: join(userDataPath, `${name}.json`),
    }
  },
  removeStoreFileIfEmpty: () => undefined,
}))

const {
  createParallelWorkspace,
  discardParallelWorkspace,
  listParallelWorkspaces,
  mergeParallelWorkspace,
  mergeParallelWorkspaceSelection,
  parallelAgentPrompt,
  refreshParallelWorkspace,
  removeParallelWorkspaceRecord,
  runGit,
  useWorkspaceEngine,
} = await import("./parallel-workspaces")

let sourcePath = ""
// Git for Windows may write Windows line ends. These tests are about which files are touched.
const text = async (path: string) => (await readFile(path, "utf8")).replaceAll("\r\n", "\n")
const exists = async (path: string) => Boolean(await stat(path).catch(() => undefined))
// A junction is the link to a folder that Windows lets everyone make. Other systems ignore the kind.
const linkFolder = (target: string, path: string) => symlink(target, path, "junction")
const slashes = (value: string) => value.replaceAll("\\", "/")
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "",
    (error: Error) => slashes(error.message),
  )

async function put(root: string, file: string, content: string) {
  await mkdir(dirname(join(root, file)), { recursive: true })
  await writeFile(join(root, file), content)
}

const idle = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ data: {} }) })
afterAll(() => idle.stop(true))

beforeEach(async () => {
  useWorkspaceEngine(async () => ({ url: idle.url.href, username: null, password: null }))
  userDataPath = await mkdtemp(join(tmpdir(), "vector-paths-"))
  sourcePath = join(userDataPath, "source")
  await mkdir(sourcePath, { recursive: true })
  store.clear()
})

afterEach(async () => {
  await rm(userDataPath, { recursive: true, force: true })
})

test("the chat finds the person's task in the instructions an agent gets, and no folder of this computer", async () => {
  await put(sourcePath, "README.md", "shop\n")
  const record = await createParallelWorkspace({
    name: "Agent 3",
    taskPrompt: "Add a news page\n\nTask: one page",
    parentSessionId: "ses-1",
    sourcePath,
  })
  const read = AgentBrief.read(parallelAgentPrompt(record))
  expect(read?.task).toBe("Add a news page\n\nTask: one page")
  expect(read?.instructions).toContain("must remain untouched")
  expect(read?.instructions).not.toContain(userDataPath)
})

test("agents are named after their task, each once in the repository, also those of a worktree of it", async () => {
  await runGit(["init", "-q", "-b", "main"], sourcePath)
  await put(sourcePath, "README.md", "shop\n")
  await runGit(["add", "-A"], sourcePath)
  await runGit(
    ["-c", "user.name=Vector Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"],
    sourcePath,
  )
  const worktree = join(userDataPath, "tree")
  await runGit(["worktree", "add", "-q", "-b", "side", worktree], sourcePath)
  const task = "Add a news page, with the three newest posts first and a link to each.\nKeep the style."
  const launch = (input: Partial<Parameters<typeof createParallelWorkspace>[0]> & { sourcePath: string }) =>
    createParallelWorkspace({ taskPrompt: task, ...input })
  const first = await launch({ sourcePath, parentSessionId: "ses-1", nameFromTask: true })
  const second = await launch({ sourcePath: worktree, parentSessionId: "ses-2", nameFromTask: true })
  expect(first.name).toBe("Add a news page, with the three newest")
  expect(second.name).toBe("Add a news page, with the three newest (2)")
  // No word is left out in the middle: "to" would still fit after "handling", which does not.
  const third = await launch({
    sourcePath,
    parentSessionId: "ses-1",
    nameFromTask: true,
    taskPrompt: "Rewrite the sign-in and the session handling to a new form",
  })
  expect(third.name).toBe("Rewrite the sign-in and the session")
  // Neither a rule nor the fence of a code block is a name.
  const fenced = await launch({
    sourcePath,
    parentSessionId: "ses-1",
    nameFromTask: true,
    taskPrompt: "---\n```ts\nconst a = 1\n```\nExplain this",
  })
  expect(fenced.name).toBe("const a = 1")
  // Without the redesign's flag the names stay numbers, and are no longer given twice.
  expect((await launch({ sourcePath, parentSessionId: "ses-1" })).name).toBe("Agent 1")
  expect((await launch({ sourcePath, parentSessionId: "ses-2" })).name).toBe("Agent 2")
  expect((await launch({ sourcePath, parentSessionId: "ses-3", name: "News" })).name).toBe("News")
  // It merges into the worktree it came from, and the repository's own list has it too.
  expect(first.repositoryPath).toBeUndefined()
  expect(slashes(second.sourcePath)).toEndWith("/tree")
  // Git names the repository by its real path.
  expect(listParallelWorkspaces({ sourcePath: await realpath(sourcePath) }).map((record) => record.id)).toContain(
    second.id,
  )
  expect(listParallelWorkspaces({ sourcePath: worktree }).map((record) => record.id)).toEqual([second.id])
})

describe.each(["git-worktree", "copy"] as const)("names in folders, in a %s", (isolation) => {
  async function agent() {
    await put(sourcePath, ".gitignore", "*.local\n")
    await put(sourcePath, "docs/guide/in.txt", "before\n")
    await put(sourcePath, "docs/guide/old.txt", "old\n")
    await runGit(["init", "-q", "-b", "main"], sourcePath)
    await runGit(["add", "-A"], sourcePath)
    await runGit(
      ["-c", "user.name=Vector Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"],
      sourcePath,
    )
    // A repository with work that is not committed is copied.
    if (isolation === "copy") await put(sourcePath, "open.txt", "not committed\n")
    const record = await createParallelWorkspace({
      name: "Edit",
      taskPrompt: "Edit",
      parentSessionId: "ses-1",
      sourcePath,
    })
    expect(record.isolation).toBe(isolation)
    return record
  }

  test("changed, new and deleted files arrive, and Remove then has nothing to ask", async () => {
    const record = await agent()
    await put(record.isolatedPath, "docs/guide/in.txt", "after\n")
    await put(record.isolatedPath, "docs/new/deep/made.txt", "made\n")
    await rm(join(record.isolatedPath, "docs", "guide", "old.txt"))
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.mergeState).toBe("merged")
    expect(await text(join(sourcePath, "docs", "guide", "in.txt"))).toBe("after\n")
    expect(await text(join(sourcePath, "docs", "new", "deep", "made.txt"))).toBe("made\n")
    expect(await exists(join(sourcePath, "docs", "guide", "old.txt"))).toBe(false)
    // What arrived counts as merged, and is not named as left behind.
    expect(merged.finalSummary ?? "").not.toContain("Not merged")
    await removeParallelWorkspaceRecord(record.id)
    expect(await exists(record.isolatedPath)).toBe(false)
    expect(await text(join(sourcePath, "docs", "new", "deep", "made.txt"))).toBe("made\n")
  })

  test("Remove keeps work that was not merged until it was asked about", async () => {
    const record = await agent()
    const file = join(record.isolatedPath, "docs", "guide", "keys.local")
    await put(record.isolatedPath, "docs/guide/keys.local", "by hand\n")
    // A copy shows ignored files in its review, so there it is unreviewed work.
    expect(await refusal(removeParallelWorkspaceRecord(record.id))).toContain(
      isolation === "copy" ? "unreviewed changes" : "docs/guide/keys.local",
    )
    expect(await text(file)).toBe("by hand\n")
  })

  test("a merge neither writes nor deletes through a folder that is a link now", async () => {
    const record = await agent()
    await put(record.isolatedPath, "docs/guide/in.txt", "after\n")
    await put(record.isolatedPath, "docs/new.txt", "new\n")
    await rm(join(record.isolatedPath, "docs", "guide", "old.txt"))
    await rename(join(sourcePath, "docs"), join(sourcePath, "moved"))
    await linkFolder(join(sourcePath, "moved"), join(sourcePath, "docs"))
    const files = (await refreshParallelWorkspace(record.id)).changedFiles
    expect(files.map(slashes).toSorted()).toEqual(["docs/guide/in.txt", "docs/guide/old.txt", "docs/new.txt"])
    const merges = [
      ...files.map((file) => () => mergeParallelWorkspaceSelection(record.id, { files: [file] }, true)),
      () => mergeParallelWorkspace(record.id),
      () => mergeParallelWorkspace(record.id, true),
    ]
    for (const merge of merges) {
      const refused = await merge()
      expect(refused.mergeState).toBe("none")
      expect(refused.error).toContain("docs is a link to another folder now")
    }
    expect(await text(join(sourcePath, "moved", "guide", "in.txt"))).toBe("before\n")
    expect(await text(join(sourcePath, "moved", "guide", "old.txt"))).toBe("old\n")
    expect(await exists(join(sourcePath, "moved", "new.txt"))).toBe(false)
    expect(await text(join(record.isolatedPath, "docs", "guide", "in.txt"))).toBe("after\n")
  })

  // What Vector closing during a merge leaves: begun, with the list and copies in the checkpoint. The agent deleted the
  // file, and the merge had done the same in the repository.
  async function interrupted() {
    const record = await agent()
    await rm(join(record.isolatedPath, "docs", "guide", "in.txt"))
    await rm(join(sourcePath, "docs", "guide", "in.txt"))
    const checkpoint = join(userDataPath, "main-checkpoints", record.id, "interrupted")
    const files = [join("docs", "guide", "in.txt")].map((file) => (isolation === "copy" ? file : slashes(file)))
    await put(checkpoint, "overwritten/docs/guide/in.txt", "before\n")
    await writeFile(join(checkpoint, "merge-files.json"), JSON.stringify({ files, indexed: files }))
    const bucket = store.get("parallel-workspaces-state")!
    bucket.set(
      "records",
      (bucket.get("records") as ParallelWorkspaceRecord[]).map((item) => ({
        ...item,
        mergeStartedAt: new Date().toISOString(),
        mergeCheckpointPath: join(checkpoint, "main-state.patch"),
      })),
    )
    return record
  }

  test("Discard puts back what a merge that stopped half-way deleted", async () => {
    const record = await interrupted()
    expect((await discardParallelWorkspace(record.id)).mergeState).toBe("discarded")
    expect(await text(join(sourcePath, "docs", "guide", "in.txt"))).toBe("before\n")
  })

  test("Discard takes back nothing through a folder that is a link now", async () => {
    const record = await interrupted()
    await rename(join(sourcePath, "docs"), join(sourcePath, "moved"))
    await linkFolder(join(sourcePath, "moved"), join(sourcePath, "docs"))
    await put(sourcePath, "moved/guide/in.txt", "the person's own words\n")
    expect(await refusal(discardParallelWorkspace(record.id))).toContain("docs/guide/in.txt")
    expect(await text(join(sourcePath, "moved", "guide", "in.txt"))).toBe("the person's own words\n")
  })
})
