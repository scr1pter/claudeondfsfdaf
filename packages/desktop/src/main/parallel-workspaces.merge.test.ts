import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { ParallelWorkspaceRecord } from "./parallel-workspaces"
import { parseUnifiedDiff } from "./unified-diff"

let userDataPath = ""
const store = new Map<string, Map<string, unknown>>()
let onWrite = (_name: string, _value: unknown) => {}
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
      set: (key: string, value: unknown) => {
        bucket.set(key, value)
        onWrite(name, value)
      },
      delete: (key: string) => bucket.delete(key),
      path: join(userDataPath, `${name}.json`),
    }
  },
  removeStoreFileIfEmpty: () => undefined,
}))

const {
  createParallelWorkspace,
  discardParallelWorkspace,
  getParallelWorkspace,
  interruptEngineSession,
  listParallelWorkspaces,
  mainWorkingTreeDiff,
  mergeParallelWorkspace,
  mergeParallelWorkspaceSelection,
  refreshParallelWorkspace,
  rollBackUnfinishedMerge,
  runParallelWorkspace,
  stopParallelWorkspace,
  runGit,
  removeParallelWorkspaceRecord,
} = await import("./parallel-workspaces")

async function commitAll(path: string) {
  await runGit(["init", "-q"], path)
  await runGit(["add", "."], path)
  await runGit(["-c", "user.name=Vector Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"], path)
}

function workspace(sourcePath: string, name = "Edit") {
  return createParallelWorkspace({ name, taskPrompt: name, parentSessionId: "ses-1", sourcePath })
}

// These tests stop a merge part-way by making a folder read-only. That stops a write only on POSIX, and not for root.
const writeCanFail = process.platform !== "win32" && process.getuid?.() !== 0

// What a merge Vector closed part-way through leaves in the record.
function markMergeStarted(id: string) {
  const bucket = store.get("parallel-workspaces-state")!
  const records = bucket.get("records") as ParallelWorkspaceRecord[]
  bucket.set(
    "records",
    records.map((record) => (record.id === id ? { ...record, mergeStartedAt: new Date().toISOString() } : record)),
  )
}

describe("merging a workspace Vector closed part-way through", () => {
  let sourcePath = ""

  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), "vector-merge-"))
    sourcePath = join(userDataPath, "source")
    await mkdir(sourcePath, { recursive: true })
    store.clear()
  })

  afterEach(async () => {
    await rm(userDataPath, { recursive: true, force: true })
  })

  test("a git worktree whose patch already landed finishes by copying only what is left", async () => {
    await writeFile(join(sourcePath, "app.txt"), "one\ntwo\n")
    await runGit(["init", "-q"], sourcePath)
    await runGit(["add", "."], sourcePath)
    await runGit(
      ["-c", "user.name=Vector Test", "-c", "user.email=test@example.com", "commit", "-qm", "base"],
      sourcePath,
    )
    const created = await createParallelWorkspace({
      name: "Edit",
      taskPrompt: "Edit",
      parentSessionId: "ses-1",
      sourcePath,
    })
    expect(created.isolation).toBe("git-worktree")
    await writeFile(join(created.isolatedPath, "app.txt"), "one\nTWO\n")
    await writeFile(join(created.isolatedPath, "new.txt"), "added\n")
    // Vector closed after `git apply` wrote the tracked change and before it copied the untracked file.
    await writeFile(join(created.sourcePath, "app.txt"), "one\nTWO\n")

    // Without the record of the earlier attempt, the patch no longer applies.
    expect((await mergeParallelWorkspace(created.id)).status).toBe("failed")
    markMergeStarted(created.id)
    const merged = await mergeParallelWorkspace(created.id)

    expect(merged.status).toBe("merged")
    expect(merged.finalSummary).toBe("Merged 2 changed files into the repository.")
    expect(await Bun.file(join(created.sourcePath, "app.txt")).text()).toBe("one\nTWO\n")
    expect(await Bun.file(join(created.sourcePath, "new.txt")).text()).toBe("added\n")
    expect(await stat(created.isolatedPath).catch(() => undefined)).toBeUndefined()
  })

  test("a copy whose files already reached the source merges the rest", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    await writeFile(join(sourcePath, "b.txt"), "before\n")
    const created = await createParallelWorkspace({
      name: "Edit",
      taskPrompt: "Edit",
      parentSessionId: "ses-1",
      sourcePath,
    })
    expect(created.isolation).toBe("copy")
    await writeFile(join(created.isolatedPath, "a.txt"), "after\n")
    await writeFile(join(created.isolatedPath, "b.txt"), "after\n")
    await writeFile(join(sourcePath, "a.txt"), "after\n")
    markMergeStarted(created.id)
    const merged = await mergeParallelWorkspace(created.id)

    expect(merged.status).toBe("merged")
    expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("after\n")
    expect(await Bun.file(join(sourcePath, "b.txt")).text()).toBe("after\n")
  })

  test("a copy that no longer exists is never merged, so its files are not deleted from the source", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    const created = await createParallelWorkspace({
      name: "Edit",
      taskPrompt: "Edit",
      parentSessionId: "ses-1",
      sourcePath,
    })
    await writeFile(join(created.isolatedPath, "a.txt"), "after\n")
    // Refresh while the copy exists so the record lists a.txt as changed, then lose the copy.
    await refreshParallelWorkspace(created.id)
    await rm(created.isolatedPath, { recursive: true, force: true })

    await expect(mergeParallelWorkspace(created.id)).rejects.toThrow("isolated copy no longer exists")
    expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("before\n")
    expect(getParallelWorkspace(created.id)?.mergeState).toBe("none")
  })

  test.skipIf(!writeCanFail)(
    "a git apply that stopped between files is undone at once, and the workspace then merges afresh",
    async () => {
      await mkdir(join(sourcePath, "sub"))
      await writeFile(join(sourcePath, "a.txt"), "one\n")
      await writeFile(join(sourcePath, "sub", "b.txt"), "one\n")
      await commitAll(sourcePath)
      const created = await workspace(sourcePath)
      expect(created.isolation).toBe("git-worktree")
      await writeFile(join(created.isolatedPath, "a.txt"), "TWO\n")
      await writeFile(join(created.isolatedPath, "sub", "b.txt"), "TWO\n")
      // git apply writes a.txt, cannot replace sub/b.txt, and stops there without updating the index.
      await chmod(join(sourcePath, "sub"), 0o555)
      const stopped = await mergeParallelWorkspace(created.id).finally(() => chmod(join(sourcePath, "sub"), 0o755))
      expect(stopped.status).toBe("failed")
      expect(stopped.lastAction).toBe("Merge blocked")
      expect(stopped.mergeFailure).toBe("error")
      expect(stopped.mergeStartedAt).toBeUndefined()
      expect(stopped.logs.some((log) => log.includes("putting 1 file back as it was before it began"))).toBe(true)
      expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("one\n")
      expect(await Bun.file(join(sourcePath, "sub", "b.txt")).text()).toBe("one\n")
      expect((await runGit(["status", "--porcelain"], sourcePath)).stdout.trim()).toBe("")
      // What the stopped merge had written is kept, not destroyed.
      expect(await Bun.file(join(dirname(stopped.checkpointPath!), "rolled-back", "overwritten", "a.txt")).text()).toBe(
        "TWO\n",
      )

      const merged = await mergeParallelWorkspace(created.id)
      expect(merged.status).toBe("merged")
      expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("TWO\n")
      expect(await Bun.file(join(sourcePath, "sub", "b.txt")).text()).toBe("TWO\n")
    },
  )

  test.skipIf(!writeCanFail)("a git apply Vector closed during part-way is undone on request", async () => {
    await mkdir(join(sourcePath, "sub"))
    await writeFile(join(sourcePath, "a.txt"), "one\n")
    await writeFile(join(sourcePath, "sub", "b.txt"), "one\n")
    await commitAll(sourcePath)
    const created = await workspace(sourcePath)
    await writeFile(join(created.isolatedPath, "a.txt"), "TWO\n")
    await writeFile(join(created.isolatedPath, "sub", "b.txt"), "TWO\n")
    // What Vector had written when it closed, after git apply wrote a.txt and before it reached sub/b.txt.
    let began: unknown
    onWrite = (name, value) => {
      const record = (value as ParallelWorkspaceRecord[]).find((item) => item.id === created.id)
      if (name === "parallel-workspaces-state" && record?.mergeStartedAt) began = structuredClone(value)
    }
    await chmod(join(sourcePath, "sub"), 0o555)
    await mergeParallelWorkspace(created.id).finally(() => chmod(join(sourcePath, "sub"), 0o755))
    onWrite = () => {}
    store.get("parallel-workspaces-state")!.set("records", began)
    await writeFile(join(sourcePath, "a.txt"), "TWO\n")
    expect(getParallelWorkspace(created.id)?.mergeStartedAt).toBeDefined()

    await rollBackUnfinishedMerge(created.id)
    const undone = getParallelWorkspace(created.id)!
    expect(undone.mergeStartedAt).toBeUndefined()
    expect(undone.logs[0]).toContain("putting 1 file back as it was before it began")
    expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("one\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout.trim()).toBe("")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
  })

  test.each([false, true])(
    "a change that conflicts with one committed in the repository is refused before anything is written (force %p)",
    async (force) => {
      await writeFile(join(sourcePath, "app.txt"), "one\ntwo\nthree\n")
      await commitAll(sourcePath)
      const created = await workspace(sourcePath)
      expect(created.isolation).toBe("git-worktree")
      await writeFile(join(created.isolatedPath, "app.txt"), "one\nTWO-agent\nthree\n")
      // The user commits their own edit to the same line while the agent works. `git apply --3way --check` passes this
      // patch, saying only that it applies with conflicts.
      await writeFile(join(sourcePath, "app.txt"), "one\nTWO-user\nthree\n")
      await runGit(["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qam", "user edit"], sourcePath)
      const blocked = await mergeParallelWorkspace(created.id, force)

      expect(blocked.status).toBe("failed")
      expect(blocked.lastAction).toBe("Merge blocked")
      expect(blocked.mergeFailure).toBe("conflict")
      expect(blocked.error).toContain("Merge conflict detected.")
      expect(blocked.error).toContain("Applied patch to 'app.txt' with conflicts.")
      expect(blocked.mergeStartedAt).toBeUndefined()
      expect(await Bun.file(join(sourcePath, "app.txt")).text()).toBe("one\nTWO-user\nthree\n")
      expect((await runGit(["status", "--porcelain"], sourcePath)).stdout.trim()).toBe("")
    },
  )

  test("selected changes that conflict with the repository are refused, even when forced, before anything is written", async () => {
    await writeFile(join(sourcePath, "app.txt"), "one\ntwo\nthree\n")
    await commitAll(sourcePath)
    const created = await workspace(sourcePath)
    await writeFile(join(created.isolatedPath, "app.txt"), "one\nTWO-agent\nthree\n")
    await writeFile(join(sourcePath, "app.txt"), "one\nTWO-user\nthree\n")
    await runGit(["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qam", "user edit"], sourcePath)
    const blocked = await mergeParallelWorkspaceSelection(created.id, { files: ["app.txt"] }, true)

    expect(blocked.lastAction).toBe("Selective merge blocked")
    expect(blocked.error).toContain("Selected changes conflict with the repository.")
    expect(await Bun.file(join(sourcePath, "app.txt")).text()).toBe("one\nTWO-user\nthree\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout.trim()).toBe("")
    expect(await Bun.file(join(created.isolatedPath, "app.txt")).text()).toBe("one\nTWO-agent\nthree\n")
  })

  // The review shows record.diff and approves hunks by the ids in it; the merge works them out again from Git.
  for (const [name, before, after] of [
    ["ends in a blank line", "one\ntwo\n\n", "one\nTWO\n\n"],
    ["ends in several blank lines", "one\ntwo\n\n\n\n", "one\nTWO\n\n\n\n"],
    ["ends in a line with trailing spaces", "one\ntwo\n", "one\nTWO  \n"],
    ["has Windows line endings", "one\r\ntwo\r\n\r\n", "one\r\nTWO\r\n\r\n"],
    ["has no newline at the end", "one\ntwo", "one\nTWO"],
  ])
    test(`a hunk approved in the review merges when the file ${name}`, async () => {
      await writeFile(join(sourcePath, "app.txt"), before!)
      await commitAll(sourcePath)
      await runGit(["config", "core.autocrlf", "false"], sourcePath)
      const created = await workspace(sourcePath)
      await writeFile(join(created.isolatedPath, "app.txt"), after!)
      const reviewed = await refreshParallelWorkspace(created.id)
      const hunkIds = parseUnifiedDiff(reviewed.diff).flatMap((file) => file.hunks.map((hunk) => hunk.id))
      const merged = await mergeParallelWorkspaceSelection(created.id, { hunkIds })

      expect(hunkIds).toHaveLength(1)
      expect(merged.error).toBeUndefined()
      expect(merged.mergeState).toBe("merged")
      expect(await Bun.file(join(sourcePath, "app.txt")).text()).toBe(after!)
    })

  test("a changed binary file and a new file with a space in its name merge when they are approved", async () => {
    await writeFile(join(sourcePath, "art.bin"), new Uint8Array([0, 1, 2]))
    await writeFile(join(sourcePath, "a.txt"), "a\n")
    await commitAll(sourcePath)
    const created = await workspace(sourcePath)
    await writeFile(join(created.isolatedPath, "art.bin"), new Uint8Array([0, 9, 9, 9]))
    await writeFile(join(created.isolatedPath, "my notes.md"), "new\n")
    await writeFile(join(created.isolatedPath, "later.md"), "later\n")
    const reviewed = await refreshParallelWorkspace(created.id)
    expect(reviewed.changedFiles.toSorted()).toEqual(["art.bin", "later.md", "my notes.md"])
    expect(reviewed.diff).toContain("+++ b/my notes.md")
    const merged = await mergeParallelWorkspaceSelection(created.id, { files: ["art.bin", "my notes.md"] })

    expect(merged.error).toBeUndefined()
    expect(merged.finalSummary).toBe("1 changed file remains in isolated review.")
    expect(new Uint8Array(await Bun.file(join(sourcePath, "art.bin")).arrayBuffer())).toEqual(
      new Uint8Array([0, 9, 9, 9]),
    )
    expect(await Bun.file(join(sourcePath, "my notes.md")).text()).toBe("new\n")
    expect(await Bun.file(join(sourcePath, "later.md")).exists()).toBe(false)
  })

  test.skipIf(process.platform === "win32")(
    "names with a quote or a line break are listed as they are and merge",
    async () => {
      await writeFile(join(sourcePath, "a.txt"), "a\n")
      await writeFile(join(sourcePath, 'b"c.txt'), "b\n")
      await commitAll(sourcePath)
      const created = await workspace(sourcePath)
      const names = ['b"c.txt', 'new"one.md', "x\nl.md"]
      for (const name of names) await writeFile(join(created.isolatedPath, name), "agent\n")
      const reviewed = await refreshParallelWorkspace(created.id)
      expect(reviewed.changedFiles.toSorted()).toEqual(names)
      // Its block would read as one of another file, "x".
      expect(parseUnifiedDiff(reviewed.diff).map((file) => file.path)).not.toContain("x")
      const part = await mergeParallelWorkspaceSelection(created.id, { files: ['new"one.md'] })
      expect(part.error).toBeUndefined()
      const merged = await mergeParallelWorkspace(created.id)

      expect(merged.error).toBeUndefined()
      expect(merged.mergeState).toBe("merged")
      for (const name of names) expect(await Bun.file(join(sourcePath, name)).text()).toBe("agent\n")
    },
  )

  test("two copies merging into one folder at once cannot both pass the conflict check", async () => {
    await writeFile(join(sourcePath, "shared.txt"), "base\n")
    const first = await workspace(sourcePath, "First")
    const second = await workspace(sourcePath, "Second")
    expect([first.isolation, second.isolation]).toEqual(["copy", "copy"])
    await writeFile(join(first.isolatedPath, "shared.txt"), "first\n")
    await writeFile(join(second.isolatedPath, "shared.txt"), "second\n")
    const results = await Promise.all([mergeParallelWorkspace(first.id), mergeParallelWorkspace(second.id)])

    expect(results.map((result) => result.status).sort()).toEqual(["failed", "merged"])
    const merged = results.find((result) => result.status === "merged")!
    expect(results.find((result) => result.status === "failed")?.error).toContain(
      "Merge conflict detected in shared.txt",
    )
    expect(await Bun.file(join(sourcePath, "shared.txt")).text()).toBe(merged.id === first.id ? "first\n" : "second\n")
  })

  // Windows asks for a right to make a link.
  test.skipIf(process.platform === "win32")(
    "two copies merging into one folder at once, one of them through a link, cannot both pass it either",
    async () => {
      await writeFile(join(sourcePath, "shared.txt"), "base\n")
      await symlink(userDataPath, join(userDataPath, "link"))
      const first = await workspace(sourcePath, "First")
      const second = await workspace(join(userDataPath, "link", "source"), "Second")
      expect(second.sourcePath).not.toBe(first.sourcePath)
      await writeFile(join(first.isolatedPath, "shared.txt"), "first\n")
      await writeFile(join(second.isolatedPath, "shared.txt"), "second\n")
      const results = await Promise.all([mergeParallelWorkspace(first.id), mergeParallelWorkspace(second.id)])
      expect(results.map((result) => result.status).sort()).toEqual(["failed", "merged"])
    },
  )

  test.each(["merged", "discarded"] as const)(
    "an approved file stays in a folder without git when Vector closed right after it, and the rest is %s",
    async (rest) => {
      await writeFile(join(sourcePath, "a.txt"), "before\n")
      await writeFile(join(sourcePath, "b.txt"), "before\n")
      const created = await workspace(sourcePath)
      await writeFile(join(created.isolatedPath, "a.txt"), "after\n")
      await writeFile(join(created.isolatedPath, "b.txt"), "after\n")
      // What the desktop had written down as soon as the file counted as merged.
      const written: ParallelWorkspaceRecord[][] = []
      onWrite = (name, value) => {
        if (name === "parallel-workspaces-state") written.push(structuredClone(value as ParallelWorkspaceRecord[]))
      }
      await mergeParallelWorkspaceSelection(created.id, { files: ["a.txt"] })
      onWrite = () => {}
      const old = created.baselineHashes?.["a.txt"]
      const closed = written.find((records) => records[0]!.baselineHashes?.["a.txt"] !== old)!
      store.get("parallel-workspaces-state")!.set("records", closed)

      if (rest === "merged") expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
      if (rest === "discarded") expect((await discardParallelWorkspace(created.id)).status).toBe("discarded")
      expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("after\n")
      expect(await Bun.file(join(sourcePath, "b.txt")).text()).toBe(rest === "merged" ? "after\n" : "before\n")
    },
  )

  test("a discarded agent stays discarded when its last words come afterwards, and is not started while it stops", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    await commitAll(sourcePath)
    const created = await createParallelWorkspace({
      name: "Edit",
      taskPrompt: "Edit",
      parentSessionId: "ses-1",
      sourcePath,
      runtime: "codex",
    })
    const working = Promise.withResolvers<void>()
    const leave = Promise.withResolvers<void>()
    const gone = Promise.withResolvers<void>()
    const engine = { url: "http://127.0.0.1:0", directory: sourcePath }
    const start = () =>
      runParallelWorkspace(created.id, engine, undefined, {
        runExternalCodingAgent: async (input) => {
          working.resolve()
          await leave.promise
          input.onEvent?.({ stream: "stdout", text: "last words" })
          gone.resolve()
          return { exitCode: 1, summary: "", output: [], error: "stopped" }
        },
      })
    await start()
    await working.promise
    await stopParallelWorkspace(created.id)
    await expect(start()).rejects.toThrow("still stopping")
    const discarded = await discardParallelWorkspace(created.id)
    leave.resolve()
    await gone.promise
    // What an agent says is written down in batches.
    await Bun.sleep(1_000)
    expect(getParallelWorkspace(created.id)).toMatchObject({
      status: "discarded",
      mergeState: "discarded",
      lastAction: discarded.lastAction,
    })
  })

  test("a stop that the engine answers late leaves the record of a discarded agent alone", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    await commitAll(sourcePath)
    const asked = Promise.withResolvers<void>()
    const answer = Promise.withResolvers<void>()
    const prompted = Promise.withResolvers<void>()
    const calls: string[] = []
    await using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname
        if (path.endsWith("/interrupt")) {
          calls.push(path)
          if (calls.length > 1) return new Response(null, { status: 204 })
          asked.resolve()
          await answer.promise
          return new Response(null, { status: 204 })
        }
        if (path === "/session" && request.method === "POST") return Response.json({ id: "ses_x" })
        if (path.includes("/message") || path.includes("prompt")) {
          prompted.resolve()
          await answer.promise
        }
        return Response.json({})
      },
    })
    const created = await workspace(sourcePath)
    await runParallelWorkspace(created.id, { url: server.url.href, directory: sourcePath })
    await prompted.promise
    const stopping = stopParallelWorkspace(created.id)
    await asked.promise
    expect((await discardParallelWorkspace(created.id)).status).toBe("discarded")
    answer.resolve()
    expect((await stopping).status).toBe("discarded")
    expect(getParallelWorkspace(created.id)!.status).toBe("discarded")
  })

  test("two git worktrees merging into one repository at once both land", async () => {
    await writeFile(join(sourcePath, "a.txt"), "one\n")
    await writeFile(join(sourcePath, "b.txt"), "one\n")
    await commitAll(sourcePath)
    const first = await workspace(sourcePath, "First")
    const second = await workspace(sourcePath, "Second")
    await writeFile(join(first.isolatedPath, "a.txt"), "first\n")
    await writeFile(join(second.isolatedPath, "b.txt"), "second\n")
    const results = await Promise.all([mergeParallelWorkspace(first.id), mergeParallelWorkspace(second.id)])

    expect(results.map((result) => result.error)).toEqual([undefined, undefined])
    expect(results.map((result) => result.status)).toEqual(["merged", "merged"])
    expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("first\n")
    expect(await Bun.file(join(sourcePath, "b.txt")).text()).toBe("second\n")
  })

  test("a restart during the cleanup after a merge removes the copy and reports the commit it never made", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    const created = await workspace(sourcePath)
    await writeFile(join(created.isolatedPath, "a.txt"), "after\n")
    // What Vector has written when it closes as the merge starts removing the isolated copy.
    let snapshot: unknown
    onWrite = (name, value) => {
      const record = (value as ParallelWorkspaceRecord[]).find((item) => item.id === created.id)
      if (!snapshot && name === "parallel-workspaces-state" && record?.cleanupPending) snapshot = structuredClone(value)
    }
    await mergeParallelWorkspace(created.id, false, { message: "Ship it" })
    onWrite = () => {}
    store.get("parallel-workspaces-state")!.set("records", snapshot)
    await mkdir(created.isolatedPath, { recursive: true })
    await writeFile(join(created.isolatedPath, "a.txt"), "after\n")

    expect(listParallelWorkspaces().find((record) => record.id === created.id)?.cleanupPending).toBe(true)
    const deadline = Date.now() + 5_000
    while (getParallelWorkspace(created.id)?.cleanupPending && Date.now() < deadline) await Bun.sleep(20)
    const finished = getParallelWorkspace(created.id)!

    expect(finished.cleanupPending).toBeUndefined()
    expect(finished.mergeState).toBe("merged")
    expect(finished.lastAction).toBe("Merged; the requested commit was not made")
    expect(finished.error).toContain("nothing was committed")
    expect(finished.finalSummary).toContain("Merged 1 changed file into the repository.")
    expect(await stat(dirname(created.isolatedPath)).catch(() => undefined)).toBeUndefined()
    expect(await Bun.file(join(sourcePath, "a.txt")).text()).toBe("after\n")
  })

  test("a merged agent's folder that git cannot look through stays, and the record says where", async () => {
    await writeFile(join(sourcePath, "a.txt"), "before\n")
    await writeFile(join(sourcePath, ".gitignore"), "*.local\n")
    await commitAll(sourcePath)
    const created = await workspace(sourcePath)
    await writeFile(join(created.isolatedPath, "a.txt"), "after\n")
    // Vector closes as the merge starts removing the folder.
    let snapshot: unknown
    onWrite = (name, value) => {
      const record = (value as ParallelWorkspaceRecord[]).find((item) => item.id === created.id)
      if (!snapshot && name === "parallel-workspaces-state" && record?.cleanupPending) snapshot = structuredClone(value)
    }
    await mergeParallelWorkspace(created.id)
    onWrite = () => {}
    store.get("parallel-workspaces-state")!.set("records", snapshot)
    await mkdir(created.isolatedPath, { recursive: true })
    await writeFile(join(created.isolatedPath, "conf.local"), "by hand\n")
    await writeFile(join(created.isolatedPath, ".git"), "gitdir: nowhere\n")

    listParallelWorkspaces()
    const deadline = Date.now() + 5_000
    while (getParallelWorkspace(created.id)?.cleanupPending && Date.now() < deadline) await Bun.sleep(20)
    const finished = getParallelWorkspace(created.id)!
    expect(finished.mergeState).toBe("merged")
    expect(finished.finalSummary).toContain(created.isolatedPath)
    expect(await Bun.file(join(created.isolatedPath, "conf.local")).text()).toBe("by hand\n")
    // Remove cannot look through it either, so it only leaves the list.
    const question = await removeParallelWorkspaceRecord(created.id).then(
      () => "",
      (error: Error) => error.message,
    )
    expect(question).toContain("nothing was deleted")
    await removeParallelWorkspaceRecord(created.id, { question })
    expect(await Bun.file(join(created.isolatedPath, "conf.local")).text()).toBe("by hand\n")
  })
})

describe("interrupting an engine session", () => {
  test("waits at most 5 seconds and never cancels the request, so a late interrupt still lands", async () => {
    let aborted = false
    const answered = Promise.withResolvers<void>()
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        request.signal.addEventListener("abort", () => (aborted = true))
        await Bun.sleep(7_000)
        answered.resolve()
        return new Response(null, { status: 204 })
      },
    })
    const notes: string[] = []
    const started = Date.now()
    await interruptEngineSession({ url: server.url.toString(), directory: userDataPath }, "ses-1", (note) =>
      notes.push(note),
    )
    const waited = Date.now() - started
    await answered.promise
    await Bun.sleep(100)
    await server.stop(true)

    expect(waited).toBeGreaterThanOrEqual(4_900)
    expect(waited).toBeLessThan(6_500)
    expect(aborted).toBe(false)
    expect(notes).toEqual([
      "The engine had not confirmed the interrupt after 5 seconds. Vector is still waiting for it.",
      "The engine confirmed the interrupt.",
    ])
  }, 15_000)
})

describe("the main working tree's own changes", () => {
  beforeEach(async () => {
    userDataPath = await mkdtemp(join(tmpdir(), "vector-main-"))
  })
  afterEach(() => rm(userDataPath, { recursive: true, force: true }))

  const folder = async () => {
    const path = join(userDataPath, "main-tree")
    await mkdir(path, { recursive: true })
    await writeFile(join(path, "a.txt"), "one\n")
    return path
  }

  test("a clean tree and a folder without git have none", async () => {
    const path = await folder()
    expect(await mainWorkingTreeDiff(path)).toBe("")
    await commitAll(path)
    expect(await mainWorkingTreeDiff(path)).toBe("")
    await writeFile(join(path, "a.txt"), "two\n")
    expect(await mainWorkingTreeDiff(path)).toContain("+two")
  })

  test("a repository without a commit shows its staged files", async () => {
    const path = await folder()
    await runGit(["init", "-q"], path)
    await runGit(["add", "."], path)
    expect(await mainWorkingTreeDiff(path)).toContain("+one")
  })

  test("a git failure is an error, not an empty answer", async () => {
    const path = await folder()
    await commitAll(path)
    await writeFile(join(path, "a.txt"), "two\n")
    await writeFile(join(path, ".git", "index"), "broken")
    await expect(mainWorkingTreeDiff(path)).rejects.toThrow()
    await expect(mainWorkingTreeDiff(join(path, "gone"))).rejects.toThrow()
    // Git calls a damaged repository "not a git repository" too.
    await rm(join(path, ".git", "HEAD"))
    await expect(mainWorkingTreeDiff(path)).rejects.toThrow()
  })

  test("a new file shows when a folder inside the repository is open", async () => {
    const path = await folder()
    await commitAll(path)
    await mkdir(join(path, "inner"))
    await writeFile(join(path, "inner", "new.txt"), "fresh\n")
    expect(await mainWorkingTreeDiff(join(path, "inner"))).toContain("+fresh")
  })
})
