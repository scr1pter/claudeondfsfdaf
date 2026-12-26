import { afterAll, afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test"
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import type { ParallelWorkspaceRecord } from "./parallel-workspaces"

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
  getParallelWorkspace,
  listParallelWorkspaces,
  mainWorkingTreeDiff,
  mergeParallelWorkspace,
  mergeParallelWorkspaceSelection,
  openParallelWorkspacePullRequest,
  refreshParallelWorkspace,
  removeParallelWorkspaceRecord,
  runGit,
  settlingWork,
  stopParallelWorkspace,
  useWorkspaceEngine,
} = await import("./parallel-workspaces")
const { listBackgroundTasks } = await import("./background-tasks")
const { listTaskWorkspaces } = await import("./agent-task-board")
const { usePostingEngine } = await import("./posting-check")
const { parseUnifiedDiff } = await import("./unified-diff")
const { outsideAgentPath, refreshAgentEnvironment } = await import("./external-agents")
const { sameProject } = await import("./project-path")

let sourcePath = ""
const text = (path: string) => readFile(path, "utf8")
/** What Remove asks instead of removing. */
const removalQuestion = (id: string, shown?: { question: string }) =>
  removeParallelWorkspaceRecord(id, shown).then(
    () => "",
    (error: Error) => error.message,
  )
const exists = async (path: string) => Boolean(await stat(path).catch(() => undefined))

const idle = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ data: {} }) })
afterAll(() => idle.stop(true))

beforeEach(async () => {
  useWorkspaceEngine(async () => ({ url: idle.url.href, username: null, password: null }))
  userDataPath = await mkdtemp(join(tmpdir(), "vector-review-"))
  sourcePath = join(userDataPath, "source")
  await mkdir(sourcePath, { recursive: true })
  store.clear()
})

afterEach(async () => {
  await rm(userDataPath, { recursive: true, force: true })
})

async function commit(path: string, message: string) {
  await runGit(["add", "-A"], path)
  await runGit(["-c", "user.name=Vector Test", "-c", "user.email=test@example.com", "commit", "-qm", message], path)
}

async function repository(files: Record<string, string>, branch = "main") {
  await runGit(["init", "-q", "-b", branch], sourcePath)
  // Git for Windows writes Windows line ends unless it is told not to.
  await runGit(["config", "core.autocrlf", "false"], sourcePath)
  await Promise.all(Object.entries(files).map(([file, content]) => writeFile(join(sourcePath, file), content)))
  await commit(sourcePath, "base")
}

function agent(folder = sourcePath) {
  return createParallelWorkspace({ name: "Edit", taskPrompt: "Edit", parentSessionId: "ses-1", sourcePath: folder })
}

function patchRecord(id: string, patch: Partial<ParallelWorkspaceRecord>) {
  const bucket = store.get("parallel-workspaces-state")!
  const records = bucket.get("records") as ParallelWorkspaceRecord[]
  bucket.set(
    "records",
    records.map((record) => (record.id === id ? { ...record, ...patch } : record)),
  )
}

const named = (diff: string) => parseUnifiedDiff(diff).map((file) => file.path)
const counts = (diff: string) => ({
  added: diff.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length,
  removed: diff.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).length,
})

describe("the review names everything a merge brings over (188)", () => {
  test("new files of every kind, and names with spaces, quotes and other alphabets", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    expect(created.isolation).toBe("git-worktree")
    const files = ["server.go", "Dockerfile", "My notes.md", " leading.txt", "it's.rb", "caf\u00e9.txt", "run -> me.kt"]
    await Promise.all(files.map((file) => writeFile(join(created.isolatedPath, file), `made by ${file}\n`)))
    await writeFile(join(created.isolatedPath, "logo.png"), new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3]))
    const record = await refreshParallelWorkspace(created.id)

    expect(record.changedFiles.toSorted()).toEqual([...files, "logo.png"].toSorted())
    for (const file of [...files, "logo.png"]) expect(record.diff).toContain(`diff --git a/${file} b/${file}\n`)
    expect(record.diff).toContain("+made by server.go")
    expect(record.diff).toMatch(/Not shown: 8 bytes, sha256 [0-9a-f]{64}/)

    const merged = await mergeParallelWorkspace(created.id)
    expect(merged.error).toBeUndefined()
    const landed = (await runGit(["ls-files", "--others", "-z"], sourcePath)).stdout.split("\0").filter(Boolean)
    expect(landed.toSorted()).toEqual(record.changedFiles.toSorted())
  })

  test("a later edit always changes the diff, also of a file that is not shown", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "server.go"), "package main\n")
    await writeFile(join(created.isolatedPath, "data.bin"), new Uint8Array([0, 1]))
    const first = await refreshParallelWorkspace(created.id)
    await writeFile(join(created.isolatedPath, "server.go"), "package other\n")
    const second = await refreshParallelWorkspace(created.id)
    expect(second.diff).not.toBe(first.diff)
    await writeFile(join(created.isolatedPath, "data.bin"), new Uint8Array([0, 2]))
    expect((await refreshParallelWorkspace(created.id)).diff).not.toBe(second.diff)
  })

  test("a long new file is shown whole, and one too large to show is named with its size", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    const lines = Array.from({ length: 1200 }, (_, index) => `line ${index} ${"x".repeat(60)}`)
    await writeFile(join(created.isolatedPath, "long.ts"), `${lines.join("\n")}\n`)
    await writeFile(join(created.isolatedPath, "huge.csv"), "1,2,3\n".repeat(400_000))
    const record = await refreshParallelWorkspace(created.id)
    expect(record.diff).toContain("@@ -0,0 +1,1200 @@")
    expect(record.diff).toContain(`+${lines[1199]}`)
    expect(counts(record.diff)).toEqual({ added: 1200, removed: 0 })
    expect(record.diff).toContain("Not shown: 2400000 bytes, sha256 ")
    expect(named(record.diff).toSorted()).toEqual(["huge.csv", "long.ts"])
  })

  test("a key in a file with a space in its name stops the merge", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "my prod.env"), `KEY=${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}\n`)
    await expect(mergeParallelWorkspace(created.id)).rejects.toThrow("Secret scan blocked integration")
    expect(await exists(join(sourcePath, "my prod.env"))).toBe(false)
  })

  test("a link is named as a link and arrives as the same link", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    await symlink("ok.ts", join(created.isolatedPath, "alias.ts"))
    const record = await refreshParallelWorkspace(created.id)
    expect(record.diff).toContain("new file mode 120000")
    expect(record.diff).toContain("+ok.ts")
    expect((await mergeParallelWorkspace(created.id)).error).toBeUndefined()
    expect((await runGit(["hash-object", "ok.ts"], sourcePath)).failed).toBe(false)
    expect(await import("node:fs/promises").then((fs) => fs.readlink(join(sourcePath, "alias.ts")))).toBe("ok.ts")
  })

  test("a folder that is its own Git repository is named, and the merge says why it stops", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    const nested = join(created.isolatedPath, "vendor")
    await mkdir(nested)
    await runGit(["init", "-q"], nested)
    await writeFile(join(nested, "lib.c"), "int x;\n")
    const record = await refreshParallelWorkspace(created.id)
    expect(record.diff).toContain("diff --git a/vendor/ b/vendor/")
    await expect(mergeParallelWorkspace(created.id)).rejects.toThrow("its own Git repository")
    expect(await exists(join(sourcePath, "vendor"))).toBe(false)
    expect(await exists(join(nested, "lib.c"))).toBe(true)
  })

  test("the person's own diff settings do not change what the review shows or what can be merged", async () => {
    await repository({ "app.ts": "one\ntwo\n" })
    await runGit(["config", "diff.noprefix", "true"], sourcePath)
    await runGit(["config", "color.ui", "always"], sourcePath)
    const created = await agent()
    await writeFile(join(created.isolatedPath, "app.ts"), "one\nTWO\n")
    const record = await refreshParallelWorkspace(created.id)
    expect(record.diff).toContain("+++ b/app.ts")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
    expect(await text(join(sourcePath, "app.ts"))).toBe("one\nTWO\n")
  })

  test("the repository's own new files are named beside the agent's, also from a subfolder", async () => {
    await repository({ "ok.ts": "export {}\n" })
    await mkdir(join(sourcePath, "web"))
    await writeFile(join(sourcePath, "web", "My server.go"), "package main\n")
    expect(await mainWorkingTreeDiff(join(sourcePath, "web"))).toContain("+package main")
  })

  test("a main working tree that git cannot read is not reported as clean", async () => {
    await repository({ "ok.ts": "export {}\n" })
    await writeFile(join(sourcePath, "ok.ts"), "export const a = 1\n")
    expect(await mainWorkingTreeDiff(sourcePath)).toContain("+export const a = 1")
    const index = await readFile(join(sourcePath, ".git", "index"))
    await writeFile(join(sourcePath, ".git", "index"), "broken")
    await expect(mainWorkingTreeDiff(sourcePath)).rejects.toThrow()
    await writeFile(join(sourcePath, ".git", "index"), index)
    // Git calls this "not a git repository", and so does it a folder without one.
    await writeFile(join(sourcePath, ".git", "HEAD"), "broken")
    await mkdir(join(sourcePath, "web"))
    await expect(mainWorkingTreeDiff(join(sourcePath, "web"))).rejects.toThrow("could not read")
    await expect(mainWorkingTreeDiff(join(sourcePath, "gone"))).rejects.toThrow("could not read")
  })

  test("a folder without git has no main diff, and one before its first commit shows what is there", async () => {
    await mkdir(sourcePath, { recursive: true })
    await writeFile(join(sourcePath, "staged.ts"), "export const staged = 1\n")
    await writeFile(join(sourcePath, "new.ts"), "export const fresh = 1\n")
    expect(await mainWorkingTreeDiff(sourcePath)).toBe("")
    await runGit(["init", "-q"], sourcePath)
    await runGit(["add", "staged.ts"], sourcePath)
    const diff = await mainWorkingTreeDiff(sourcePath)
    expect(diff).toContain("+export const staged = 1")
    expect(diff).toContain("+export const fresh = 1")
    // The same on a branch without a commit in a repository that has others.
    await runGit(["-c", "user.name=a", "-c", "user.email=a@example.com", "commit", "-q", "-m", "first"], sourcePath)
    await runGit(["switch", "-q", "--orphan", "empty"], sourcePath)
    expect(await mainWorkingTreeDiff(sourcePath)).toContain("+export const fresh = 1")
    // Also when the names of other branches begin with its own.
    await mkdir(join(sourcePath, ".git", "refs", "heads", "empty"))
    expect(await mainWorkingTreeDiff(sourcePath)).toContain("+export const fresh = 1")
    await rm(join(sourcePath, ".git", "refs", "heads", "empty"), { recursive: true })
    await writeFile(join(sourcePath, ".git", "refs", "heads", "empty"), "broken")
    await expect(mainWorkingTreeDiff(sourcePath)).rejects.toThrow()
  })

  test("an empty .git folder above is no damaged repository", async () => {
    await mkdir(join(sourcePath, ".git"), { recursive: true })
    await mkdir(join(sourcePath, "web"))
    expect(await mainWorkingTreeDiff(join(sourcePath, "web"))).toBe("")
  })

  test("a .git link to a folder that is away is a repository git cannot read", async () => {
    await mkdir(sourcePath, { recursive: true })
    await symlink(join(sourcePath, "away"), join(sourcePath, ".git"), "junction")
    await expect(mainWorkingTreeDiff(sourcePath)).rejects.toThrow("Git could not read this repository.")
  })

  const checked = (script: string) =>
    repository({ "ok.ts": "export {}\n", "package.json": JSON.stringify({ scripts: { typecheck: script } }) })

  test("what the checks before a merge leave behind is not merged", async () => {
    await checked("touch made-by-check.txt")
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    await writeFile(join(created.isolatedPath, "new.ts"), "export const b = 1\n")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
    expect(await exists(join(sourcePath, "new.ts"))).toBe(true)
    expect(await exists(join(sourcePath, "made-by-check.txt"))).toBe(false)
  })

  test("work that changed while Vector checked it is not merged unseen", async () => {
    await checked("echo checked > ok.ts")
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    await expect(mergeParallelWorkspace(created.id)).rejects.toThrow("changed while Vector checked it")
    expect(await text(join(sourcePath, "ok.ts"))).toBe("export {}\n")
    // The second look shows what the check wrote, and then the merge goes through.
    expect(getParallelWorkspace(created.id)!.diff).toContain("+checked")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
  })
})

describe("the review of a managed copy (189)", () => {
  const lines = Array.from({ length: 1000 }, (_, index) => `const a${index + 1} = ${index + 1}`)
  const file = (changed: Record<number, string>) =>
    lines.map((line, index) => changed[index + 1] ?? line).join("\n") + "\n"

  test("shows a late change with true numbers, and notices the next one", async () => {
    await repository({ "big.ts": file({}) })
    await writeFile(join(sourcePath, "mine.txt"), "not committed\n")
    const created = await agent()
    expect(created.isolation).toBe("copy")
    await writeFile(join(created.isolatedPath, "big.ts"), file({ 501: "const a501 = 'changed'" }))
    const first = await refreshParallelWorkspace(created.id)
    expect(first.changedFiles).toEqual(["big.ts"])
    expect(first.diff).toContain("+const a501 = 'changed'")
    expect(first.diff).toContain("-const a501 = 501")
    expect(first.diff).toContain("@@ -498,7 +498,7 @@")
    expect(counts(first.diff)).toEqual({ added: 1, removed: 1 })
    // A copy is merged file by file, so no part of a file can be approved alone.
    expect(parseUnifiedDiff(first.diff).map((item) => item.supportsHunks)).toEqual([false])

    await writeFile(
      join(created.isolatedPath, "big.ts"),
      file({ 501: "const a501 = 'changed'", 900: "const a900 = 0" }),
    )
    expect((await refreshParallelWorkspace(created.id)).diff).not.toBe(first.diff)
  })

  test("new, deleted and unreadable files are named with their size and content", async () => {
    await writeFile(join(sourcePath, "old.go"), "package old\n")
    await writeFile(join(sourcePath, "logo.png"), new Uint8Array([0, 1, 2]))
    const created = await agent()
    expect(created.isolation).toBe("copy")
    await rm(join(created.isolatedPath, "old.go"))
    await writeFile(join(created.isolatedPath, "new server.go"), "package main")
    await writeFile(join(created.isolatedPath, "logo.png"), new Uint8Array([0, 1, 2, 3]))
    const record = await refreshParallelWorkspace(created.id)
    expect(named(record.diff)).toEqual(["logo.png", "new server.go", "old.go"])
    expect(record.diff).toContain("Not shown: 4 bytes, sha256 ")
    expect(record.diff).toContain("+package main\n\\ No newline at end of file")
    expect(record.diff).toContain("-package old")
    expect(counts(record.diff)).toEqual({ added: 1, removed: 1 })
  })
})

// Answers as the engine does about who works, and records what was interrupted. `sessions` are agents' runs, `chats`
// ordinary chats and commands typed in an agent's chat, each with its folder. Neither list names the other's, and
// neither interrupt ends the other's.
async function withEngine<T>(
  sessions: Record<string, string>,
  use: (seen: string[]) => Promise<T>,
  chats: Record<string, string> = {},
) {
  const seen: string[] = []
  await using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url)
      const id = url.pathname.split("/").at(-2)!
      if (url.pathname === "/api/session/active")
        return Response.json({ data: Object.fromEntries(Object.keys(sessions).map((id) => [id, { type: "running" }])) })
      if (url.pathname === "/session/status")
        return Response.json(
          Object.fromEntries(
            Object.entries(chats)
              .filter(([, folder]) => folder === url.searchParams.get("directory"))
              .map(([id]) => [id, { type: "busy" }]),
          ),
        )
      if (url.pathname.endsWith("/interrupt")) {
        if (sessions[id]) seen.push(id)
        delete sessions[id]
        return new Response(null, { status: 204 })
      }
      if (url.pathname.endsWith("/abort")) {
        if (chats[id]) seen.push(id)
        delete chats[id]
        return Response.json(true)
      }
      const named = url.pathname.split("/").at(-1)!
      return Response.json({ data: { id: named, location: { directory: sessions[named] } } })
    },
  })
  useWorkspaceEngine(async () => ({ url: server.url.href, username: null, password: null }))
  return await use(seen)
}

describe("an agent that works again in its own chat (191)", () => {
  async function finished() {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const half = 1\n")
    patchRecord(created.id, { status: "needs review", agentSessionId: "ses_agent", runOwnerID: undefined })
    return refreshParallelWorkspace(created.id)
  }

  test("is not merged, part-merged or opened as a pull request, and keeps its folder", async () => {
    const record = await finished()
    await withEngine({ ses_agent: record.isolatedPath }, async () => {
      await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("still working")
      await expect(mergeParallelWorkspace(record.id, true)).rejects.toThrow("still working")
      await expect(mergeParallelWorkspaceSelection(record.id, { files: ["ok.ts"] })).rejects.toThrow("still working")
      await expect(openParallelWorkspacePullRequest(record.id)).rejects.toThrow("still working")
    })
    expect(await text(join(sourcePath, "ok.ts"))).toBe("export {}\n")
    expect(await text(join(record.isolatedPath, "ok.ts"))).toBe("export const half = 1\n")
    expect(getParallelWorkspace(record.id)!.mergeState).toBe("none")
  })

  test("is not taken off the list, with its folder, before it has changed anything", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    patchRecord(created.id, { status: "complete", agentSessionId: "ses_agent", runOwnerID: undefined })
    const sessions: Record<string, string> = { ses_agent: created.isolatedPath }
    await withEngine(sessions, async () => {
      await expect(removeParallelWorkspaceRecord(created.id)).rejects.toThrow("still working")
      expect(await exists(created.isolatedPath)).toBe(true)
      delete sessions.ses_agent
      await removeParallelWorkspaceRecord(created.id)
    })
    expect(getParallelWorkspace(created.id)).toBeUndefined()
    expect(await exists(created.isolatedPath)).toBe(false)
  })

  test("sent on while a selected merge copies what git ignores, it keeps its folder", async () => {
    await repository({ ".gitignore": "notes/\n", "ok.ts": "export {}\n" })
    const created = await agent()
    const folder = created.isolatedPath
    await writeFile(join(folder, "ok.ts"), "export const half = 1\n")
    await mkdir(join(folder, "notes"))
    for (let index = 0; index < 400; index++) await writeFile(join(folder, "notes", `${index}.md`), "by hand\n")
    patchRecord(created.id, { status: "needs review", agentSessionId: "ses_agent", runOwnerID: undefined })
    const sessions: Record<string, string> = {}
    await withEngine(sessions, async () => {
      const merging = mergeParallelWorkspaceSelection(created.id, { files: ["ok.ts"] })
      const copied = () => {
        const checkpoint = getParallelWorkspace(created.id)?.mergeCheckpointPath
        return checkpoint ? join(checkpoint, "..", "left-behind", "notes") : undefined
      }
      while (!copied() || !(await exists(copied()!))) await Bun.sleep(1)
      sessions.ses_agent = folder
      expect((await merging).mergeState).toBe("none")
      expect(await exists(folder)).toBe(true)
    })
  })

  test.each([
    ["another chat in its folder", "ses_other"],
    ["a command in its own chat", "ses_agent"],
  ])("%s counts too, one elsewhere does not", async (_name, id) => {
    const record = await finished()
    const chats = { [id]: record.isolatedPath }
    await withEngine(
      {},
      async (seen) => {
        await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("still working")
        await expect(mergeParallelWorkspaceSelection(record.id, { files: ["ok.ts"] })).rejects.toThrow("still working")
        await expect(openParallelWorkspacePullRequest(record.id)).rejects.toThrow("still working")
        await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow("still working")
        expect(await exists(record.isolatedPath)).toBe(true)
        await stopParallelWorkspace(record.id)
        expect(seen).toEqual([id])
        chats[id] = record.isolatedPath
        expect((await discardParallelWorkspace(record.id)).mergeState).toBe("discarded")
        expect(seen).toEqual([id, id])
      },
      chats,
    )
    const other = await agent()
    await writeFile(join(other.isolatedPath, "ok.ts"), "export const half = 1\n")
    await withEngine({}, async () => expect((await mergeParallelWorkspace(other.id)).status).toBe("merged"), {
      ses_other: sourcePath,
    })
  })

  test("a second session or a subagent in its folder counts too, one elsewhere does not", async () => {
    const record = await finished()
    await withEngine({ ses_other: record.isolatedPath }, async () => {
      await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("still working")
    })
    await withEngine({ ses_other: sourcePath }, async () => {
      expect((await mergeParallelWorkspace(record.id)).status).toBe("merged")
    })
  })

  test("one that is sent on while everything reviewed is merged as a part keeps its folder", async () => {
    const record = await finished()
    // It starts the moment its work is in the repository.
    await using server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const landed = (await text(join(sourcePath, "ok.ts"))) !== "export {}\n"
        return new URL(request.url).pathname === "/api/session/active"
          ? Response.json({ data: landed ? { ses_agent: { type: "running" } } : {} })
          : Response.json({ data: { id: "ses_agent", location: { directory: record.isolatedPath } } })
      },
    })
    useWorkspaceEngine(async () => ({ url: server.url.href, username: null, password: null }))
    const merged = await mergeParallelWorkspaceSelection(record.id, { files: ["ok.ts"] })
    expect(await text(join(sourcePath, "ok.ts"))).toBe("export const half = 1\n")
    expect(merged.mergeState).toBe("none")
    expect(await exists(record.isolatedPath)).toBe(true)
  })

  test("nothing is merged when the engine cannot say", async () => {
    const record = await finished()
    useWorkspaceEngine(() => Promise.reject(new Error("not started")))
    await expect(mergeParallelWorkspace(record.id)).rejects.toThrow(
      "could not find out whether this agent is still working",
    )
    expect(await exists(record.isolatedPath)).toBe(true)
  })

  test("Stop interrupts it, and Discard interrupts it before the folder goes", async () => {
    const record = await finished()
    await withEngine({ ses_agent: record.isolatedPath }, async (seen) => {
      await stopParallelWorkspace(record.id)
      expect(seen).toEqual(["ses_agent"])
      expect(await exists(record.isolatedPath)).toBe(true)
    })
    await withEngine({ ses_agent: record.isolatedPath }, async (seen) => {
      expect((await discardParallelWorkspace(record.id)).mergeState).toBe("discarded")
      expect(seen).toEqual(["ses_agent"])
    })
    expect(await exists(record.isolatedPath)).toBe(false)
  })
})

describe("opening a pull request (192)", () => {
  const real = { PATH: process.env.PATH, SHELL: process.env.SHELL }
  const temp = process.env.TMPDIR
  let remote = ""

  beforeEach(async () => {
    remote = join(userDataPath, "remote.git")
    const bin = join(userDataPath, "bin")
    await mkdir(bin)
    await mkdir(remote)
    // Vector takes no program from the temporary folder, which every command may write, so that is another one here.
    process.env.TMPDIR = join(userDataPath, "tmp")
    await mkdir(process.env.TMPDIR)
    await runGit(["init", "-q", "--bare", "-b", "main"], remote)
    // Stands in for the GitHub CLI: signed in, no pull request yet, and it writes down how it was called.
    await writeFile(
      join(bin, "gh"),
      `#!/bin/sh
{ printf '%s ' "$@" | tr '\\n' ' '; echo; } >> "${join(userDataPath, "gh.log")}"
case "$1 $2" in
  "auth status") echo "Logged in to github.com account person";;
  "pr view") exit 1;;
  "pr create") echo "https://github.com/acme/app/pull/7";;
esac
`,
      { mode: 0o755 },
    )
    process.env.PATH = `${bin}${delimiter}${real.PATH}`
    // The login shell would put its own folders, and a real gh in them, first.
    process.env.SHELL = "/bin/false"
    if ((await outsideAgentPath("gh", sourcePath, refreshAgentEnvironment())) !== join(bin, "gh"))
      throw new Error("These tests must never reach a real GitHub CLI.")
    usePostingEngine(
      () => Promise.reject(new Error("no engine")),
      async () => 0,
    )
  })

  afterEach(() => {
    Object.assign(process.env, real)
    if (temp === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = temp
    refreshAgentEnvironment()
  })

  const created = () =>
    text(join(userDataPath, "gh.log")).then((log) => log.split("\n").filter((line) => line.startsWith("pr create")))
  const branches = async () =>
    (await runGit(["for-each-ref", "--format=%(refname:short)"], remote)).stdout.trim().split("\n")

  async function onFeature(published: boolean) {
    await repository({ "ok.ts": "export {}\n" })
    await runGit(["remote", "add", "origin", remote], sourcePath)
    await runGit(["push", "-q", "origin", "main"], sourcePath)
    await runGit(["checkout", "-q", "-b", "feature"], sourcePath)
    await writeFile(join(sourcePath, "first.ts"), "export const first = 1\n")
    await commit(sourcePath, "Shared start of the feature")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await writeFile(join(sourcePath, "private.ts"), "export const secretPlan = 1\n")
    await commit(sourcePath, "My unpublished plan")
    if (published) await runGit(["push", "-q", "origin", "feature"], sourcePath)
    const record = await agent()
    await writeFile(join(record.isolatedPath, "x.ts"), "export const x = 1\n")
    return record
  }

  test("goes into the branch the agent started from", async () => {
    const record = await onFeature(true)
    expect(record.sourceBranch).toBe("feature")
    // The person has moved on; the pull request still goes where the work began.
    await runGit(["checkout", "-q", "main"], sourcePath)
    expect((await openParallelWorkspacePullRequest(record.id)).pullRequestUrl).toBe(
      "https://github.com/acme/app/pull/7",
    )
    expect(await created()).toEqual([expect.stringContaining("--base feature")])
    expect(await branches()).toContain(record.gitBranch!)
  })

  test("stops before the push when it would publish the person's own commits, and names them", async () => {
    const record = await onFeature(false)
    const message = await openParallelWorkspacePullRequest(record.id).then(
      () => "opened",
      (error: Error) => error.message,
    )
    expect(message).toContain("My unpublished plan")
    expect(message).not.toContain("Shared start of the feature")
    expect(await branches()).toEqual(["feature", "main"])
    expect(await created()).toEqual([])
    expect(await exists(join(record.isolatedPath, "x.ts"))).toBe(true)
  })

  test("stops when the branch is not on GitHub at all", async () => {
    await repository({ "ok.ts": "export {}\n" }, "local-only")
    await runGit(["remote", "add", "origin", remote], sourcePath)
    const record = await agent()
    await writeFile(join(record.isolatedPath, "x.ts"), "export const x = 1\n")
    await expect(openParallelWorkspacePullRequest(record.id)).rejects.toThrow("local-only is not on GitHub")
    expect(await branches()).toEqual([""])
  })

  // Everything anybody can read there: every commit of every branch, with its message.
  const everything = async () =>
    (await runGit(["log", "-p", "-m", "--root", "--all", "--format=%an %s%n%b"], remote, { allowFailure: true })).stdout
  const identity = ["-c", "user.name=Agent", "-c", "user.email=agent@example.com"]

  const refusal = (id: string) =>
    openParallelWorkspacePullRequest(id).then(
      () => "opened",
      (error: Error) => error.message,
    )
  const onRemote = async (branch: string) =>
    (await runGit(["log", "--format=%s", branch], remote, { allowFailure: true })).stdout

  test("pushes only the agent's own branch, whatever the folder or the person's settings say", async () => {
    const record = await onFeature(true)
    await runGit(["config", "push.default", "upstream"], sourcePath)
    await runGit(["config", "log.showSignature", "true"], sourcePath)
    await runGit(["branch", "--set-upstream-to=origin/feature", record.gitBranch!], record.isolatedPath)
    await runGit(["config", "remote.origin.push", "refs/heads/*:refs/for/*"], sourcePath)
    const before = [await onRemote("feature"), await onRemote("main")]
    await runGit(["checkout", "-q", "main"], record.isolatedPath)
    await runGit(["checkout", "-q", "feature", "--", "."], record.isolatedPath)
    expect(await refusal(record.id)).toBe("opened")
    expect([await onRemote("feature"), await onRemote("main")]).toEqual(before)
    expect(await branches()).toEqual(["feature", "main", record.gitBranch!].toSorted())
  })

  test("a repository that pushes somewhere else is refused", async () => {
    const record = await onFeature(true)
    const elsewhere = join(userDataPath, "elsewhere.git")
    await runGit(["init", "-q", "--bare", elsewhere], sourcePath)
    await runGit(["remote", "set-url", "--push", "origin", elsewhere], sourcePath)
    expect(await refusal(record.id)).toContain("pushes to another address")
    expect((await runGit(["for-each-ref"], elsewhere)).stdout).toBe("")
  })

  test("one commit of the reviewed files goes out, and nothing the agent did on the way", async () => {
    const key = ["AKIA", "ABCDEFGHIJKLMNOP"].join("")
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await runGit(["checkout", "-q", "-b", "draft"], sourcePath)
    await writeFile(join(sourcePath, "draft.ts"), "export const draft = 1\n")
    await commit(sourcePath, "My private draft")
    // A commit with a key, a merge of the person's draft, a file, and all of them undone.
    await writeFile(join(folder, "x.ts"), `export const x = "${key}"\n`)
    await writeFile(join(folder, "local.env"), "DB_PASSWORD=hunter2\n")
    await commit(folder, `Use ${key}`)
    await runGit([...identity, "merge", "-q", "--no-edit", "draft"], folder)
    await runGit(["rm", "-q", "draft.ts", "local.env"], folder)
    await writeFile(join(folder, "x.ts"), "export const x = 1\n")
    await commit(folder, "Undo it")
    // A merge of the draft that was never finished.
    await writeFile(join(sourcePath, "ok.ts"), "export const other = 'private too'\n")
    await commit(sourcePath, "More of my draft")
    await runGit([...identity, "merge", "-q", "--no-commit", "--no-ff", "draft"], folder)
    await writeFile(join(folder, "ok.ts"), "export const ok = 1\n")
    await rm(join(folder, "draft.ts"), { force: true })

    const reviewed = await refreshParallelWorkspace(record.id)
    expect(reviewed.changedFiles.toSorted()).toEqual(["ok.ts", "x.ts"])
    const status = (await runGit(["status", "--porcelain"], folder)).stdout
    expect(await refusal(record.id)).toBe("opened")
    const names = await runGit(["diff", "--name-only", "feature", record.gitBranch!], remote)
    expect(names.stdout.trim().split("\n")).toEqual(["ok.ts", "x.ts"])
    expect((await runGit(["rev-list", "--count", `feature..${record.gitBranch}`], remote)).stdout.trim()).toBe("1")
    const seen = await everything()
    for (const secret of [key, "hunter2", "private too", "My private draft", "const draft", "Undo it"])
      expect(seen).not.toContain(secret)
    // The agent's own folder is left as it was.
    expect((await runGit(["status", "--porcelain"], folder)).stdout).toBe(status)
  })

  test("an open pull request follows the work: more of it, less of it, and after a rebase", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    const files = async () =>
      (await runGit(["diff", "--name-only", "feature", record.gitBranch!], remote)).stdout.trim().split("\n")
    await writeFile(join(folder, "b.ts"), "export const b = 1\n")
    expect(await refusal(record.id)).toBe("opened")
    expect(await files()).toEqual(["b.ts", "x.ts"])
    await rm(join(folder, "b.ts"))
    await writeFile(join(folder, "c.ts"), "export const c = 1\n")
    await commit(folder, "Another way")
    expect(await refusal(record.id)).toBe("opened")
    expect(await files()).toEqual(["c.ts", "x.ts"])
    // Nothing new: nothing is pushed.
    const pushed = await onRemote(record.gitBranch!)
    expect(await refusal(record.id)).toBe("opened")
    expect(await onRemote(record.gitBranch!)).toBe(pushed)
    // Feature moves on GitHub, and the agent puts its work on top of that.
    await writeFile(join(sourcePath, "later.ts"), "export const later = 1\n")
    await commit(sourcePath, "Feature goes on")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await runGit([...identity, "rebase", "-q", "feature"], folder)
    expect(await refusal(record.id)).toBe("opened")
    expect(await files()).toEqual(["c.ts", "x.ts"])
    expect(
      (await runGit(["merge-base", "--is-ancestor", "feature", record.gitBranch!], remote, { allowFailure: true }))
        .failed,
    ).toBe(false)
  })

  test("a file the agent took out of git goes out as deleted, not with what is on the disk", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await rm(join(folder, "x.ts"))
    await symlink("ok.ts", join(folder, "x.ts"))
    await runGit(["rm", "-q", "--cached", "ok.ts"], folder)
    await writeFile(join(folder, "ok.ts"), "const password = 'real'\n")
    await writeFile(join(folder, ".gitignore"), "ok.ts\n")
    expect(await refusal(record.id)).toBe("opened")
    const files = (await runGit(["ls-tree", "-r", "--name-only", record.gitBranch!], remote)).stdout
    expect(files).toContain(".gitignore")
    expect(files).not.toContain("ok.ts")
  })

  test("work the pull request took in from its base is not undone by going back before it", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(sourcePath, "others.ts"), "export const others = 1\n")
    await commit(sourcePath, "From others")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await runGit(["add", "-A"], folder)
    await runGit([...identity, "commit", "-q", "--allow-empty", "-m", "Mine"], folder)
    const before = (await runGit(["rev-parse", "HEAD"], folder)).stdout.trim()
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    expect(await refusal(record.id)).toBe("opened")
    await runGit(["reset", "-q", "--hard", before], folder)
    await writeFile(join(folder, "more.ts"), "export const more = 1\n")
    expect(await refusal(record.id)).toContain("would undo that work")
    expect((await runGit(["show", `${record.gitBranch}:others.ts`], remote)).stdout).toContain("others")
  })

  test("a private key is never taken for one that is on GitHub already", async () => {
    const header = ["-----BEGIN", "PRIVATE KEY-----"].join(" ")
    const record = await onFeature(true)
    await writeFile(join(sourcePath, "example.pem"), `${header}\nexample\n`)
    await commit(sourcePath, "Example")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await writeFile(join(sourcePath, "server.pem"), `${header}\nreal\n`)
    await writeFile(join(record.isolatedPath, "server.pem"), `${header}\nreal\n`)
    expect(await refusal(record.id)).toContain("private key")
  })

  test("a file git is told not to look at goes out as the review shows it", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(folder, "ok.ts"), "export const shown = 1\n")
    await writeFile(join(folder, "first.ts"), "export const kept = 1\n")
    await commit(folder, "Mine")
    await runGit(["update-index", "--assume-unchanged", "ok.ts"], folder)
    await writeFile(join(folder, "ok.ts"), "export const local = 1\n")
    await runGit(["update-index", "--skip-worktree", "first.ts"], folder)
    await rm(join(folder, "first.ts"))
    expect(await refusal(record.id)).toBe("opened")
    expect((await runGit(["show", `${record.gitBranch}:ok.ts`], remote)).stdout).toBe("export const shown = 1\n")
    expect((await runGit(["show", `${record.gitBranch}:first.ts`], remote)).stdout).toBe("export const kept = 1\n")
  })

  test("newer work of others that the agent's merge left out is not undone unseen", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(sourcePath, "others.ts"), "export const others = 1\n")
    await commit(sourcePath, "From others")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await commit(folder, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "-s", "ours", "feature"], folder)
    expect(await refusal(record.id)).toContain("others.ts")
    expect(await branches()).not.toContain(record.gitBranch!)
  })

  test("an older version of a file others changed twice is not put back unseen", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    const push = async (content: string) => {
      await writeFile(join(sourcePath, "ok.ts"), content)
      await commit(sourcePath, "From others")
      await runGit(["push", "-q", "origin", "feature"], sourcePath)
    }
    await push("export const v = 2\n")
    await commit(folder, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    await push("export const v = 3\n")
    await runGit([...identity, "merge", "-q", "--no-edit", "-s", "ours", "feature"], folder)
    expect(await refusal(record.id)).toContain("ok.ts")
    await runGit(["checkout", "-q", "feature", "--", "ok.ts"], folder)
    expect(await refusal(record.id)).toBe("opened")
  })

  // What others wrote on GitHub since the agent began.
  async function others(files: Record<string, string>) {
    await Promise.all(Object.entries(files).map(([file, content]) => writeFile(join(sourcePath, file), content)))
    await commit(sourcePath, "From others")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
  }

  test("a conflict settled for the agent's side is said once, with the file, and a second press goes on", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(folder, "ok.ts"), "export const mine = 1\n")
    await commit(folder, "Mine")
    await others({ "ok.ts": "export const theirs = 1\n", "later.ts": "export const later = 1\n" })
    await runGit([...identity, "merge", "-q", "--no-edit", "-X", "ours", "feature"], folder)
    const said = await refusal(record.id)
    expect(said).toContain("ok.ts")
    expect(said).not.toContain("later.ts")
    expect(await branches()).not.toContain(record.gitBranch!)
    expect(await refusal(record.id)).toBe("opened")
  })

  test("the answer about others' work holds for that file until it changes, and a folder can replace a file", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(folder, "ok.ts"), "export const mine = 1\n")
    await commit(folder, "Mine")
    await others({ "ok.ts": "export const theirs = 1\n", thing: "a file\n" })
    await runGit([...identity, "merge", "-q", "--no-edit", "-X", "ours", "feature"], folder)
    expect(await refusal(record.id)).toContain("ok.ts")
    expect(await refusal(record.id)).toBe("opened")
    await writeFile(join(folder, "x.ts"), "export const x = 5\n")
    expect(await refusal(record.id)).toBe("opened")
    await writeFile(join(folder, "ok.ts"), "export const mine = 2\n")
    expect(await refusal(record.id)).toContain("ok.ts")
    const next = await agent()
    await rm(join(next.isolatedPath, "thing"))
    await mkdir(join(next.isolatedPath, "thing"))
    await writeFile(join(next.isolatedPath, "thing", "in.txt"), "in a folder\n")
    expect(await refusal(next.id)).toBe("opened")
  })

  test("others' line in a file the agent published too is not its own to take back unseen", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await commit(folder, "Mine")
    await others({ "ok.ts": "export const theirs = 1\n" })
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    await writeFile(join(folder, "ok.ts"), "export const theirs = 1\nexport const mine = 1\n")
    await commit(folder, "On top")
    expect(await refusal(record.id)).toBe("opened")
    await others({ "ok.ts": "export const theirs = 1\nexport const mine = 1\n", "x.ts": "export const x = 1\n" })
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    await writeFile(join(folder, "ok.ts"), "export {}\n")
    expect(await refusal(record.id)).toContain("ok.ts")
    await writeFile(join(folder, "ok.ts"), "export const theirs = 1\n")
    expect(await refusal(record.id)).toBe("opened")
  })

  test("a file others changed and changed back is no obstacle", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await commit(folder, "Mine")
    await others({ "x.ts": "export const x = 1\n", "ok.ts": "export const v = 2\n" })
    await rm(join(sourcePath, "x.ts"))
    await others({ "ok.ts": "export {}\n" })
    await runGit([...identity, "merge", "-q", "--no-edit", "-X", "ours", "feature"], folder, { allowFailure: true })
    await writeFile(join(folder, "x.ts"), "export const x = 1\n")
    await writeFile(join(folder, "ok.ts"), "export const v = 2\n")
    expect(await refusal(record.id)).toBe("opened")
  })

  test("a file that takes the place of a folder can be published", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await mkdir(join(sourcePath, "lib"))
    await writeFile(join(sourcePath, "lib", "a.ts"), "export const a = 1\n")
    await others({})
    await commit(folder, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    const next = await agent()
    await rm(join(next.isolatedPath, "lib"), { recursive: true })
    await writeFile(join(next.isolatedPath, "lib"), "a file now\n")
    expect(await refusal(next.id)).toBe("opened")
    expect((await runGit(["show", `${next.gitBranch}:lib`], remote)).stdout).toBe("a file now\n")
  })

  test("the agent may take back its own file after its pull request was merged", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    expect(await refusal(record.id)).toBe("opened")
    await writeFile(join(sourcePath, "x.ts"), "export const x = 1\n")
    await commit(sourcePath, "The agent's work, as one commit")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await commit(folder, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    await rm(join(folder, "x.ts"))
    await writeFile(join(folder, "y.ts"), "export const y = 1\n")
    expect(await refusal(record.id)).toBe("opened")
    expect((await runGit(["ls-tree", "--name-only", record.gitBranch!], remote)).stdout).not.toContain("x.ts")
  })

  test("where git cannot see it on the disk, what kind of file others added stays as it is", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(sourcePath, "run.sh"), "#!/bin/sh\n")
    await writeFile(join(sourcePath, "crlf.txt"), "one\r\ntwo\r\n")
    await symlink("ok.ts", join(sourcePath, "alias.ts"))
    await runGit(["add", "-A"], sourcePath)
    await runGit(["update-index", "--chmod=+x", "run.sh", "ok.ts"], sourcePath)
    await runGit([...identity, "commit", "-qm", "From others"], sourcePath)
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    // As on Windows.
    for (const [key, value] of [
      ["fileMode", "false"],
      ["symlinks", "false"],
      ["autocrlf", "true"],
    ])
      await runGit(["config", `core.${key}`, value!], sourcePath)
    await commit(folder, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "feature"], folder)
    expect(await refusal(record.id)).toBe("opened")
    const changed = await runGit(["diff", "--name-only", "feature", record.gitBranch!], remote)
    expect(changed.stdout.trim()).toBe("x.ts")
  })

  test("a base that was rewritten on GitHub does not block the pull request for good", async () => {
    const record = await onFeature(true)
    const folder = record.isolatedPath
    await writeFile(join(sourcePath, "later.ts"), "export const later = 1\n")
    await commit(sourcePath, "Later")
    await runGit(["push", "-q", "origin", "feature"], sourcePath)
    await commit(folder, "Mine")
    await runGit([...identity, "rebase", "-q", "feature"], folder)
    expect(await refusal(record.id)).toBe("opened")
    await writeFile(join(sourcePath, "later.ts"), "export const later = 2\n")
    await runGit(["add", "-A"], sourcePath)
    await runGit([...identity, "commit", "-q", "--amend", "-m", "Later, again"], sourcePath)
    await runGit(["push", "-q", "--force", "origin", "feature"], sourcePath)
    await runGit([...identity, "rebase", "-q", "--onto", "feature", "HEAD~1"], folder)
    expect(await refusal(record.id)).toBe("opened")
  })

  test("a commit somebody added to the pull request on GitHub is not undone", async () => {
    const record = await onFeature(true)
    expect(await refusal(record.id)).toBe("opened")
    const other = join(userDataPath, "other")
    await runGit(["clone", "-q", "-b", record.gitBranch!, remote, other], sourcePath)
    await writeFile(join(other, "review.ts"), "export const review = 1\n")
    await commit(other, "From a reviewer")
    await runGit(["push", "-q"], other)
    await writeFile(join(record.isolatedPath, "x.ts"), "export const x = 2\n")
    expect(await refusal(record.id)).toContain("Someone else changed")
    expect(await onRemote(record.gitBranch!)).toContain("From a reviewer")
    await runGit(["fetch", "-q", "origin", record.gitBranch!], record.isolatedPath)
    await commit(record.isolatedPath, "Mine")
    await runGit([...identity, "merge", "-q", "--no-edit", "-X", "ours", "FETCH_HEAD"], record.isolatedPath)
    expect(await refusal(record.id)).toBe("opened")
    expect((await runGit(["show", `${record.gitBranch}:review.ts`], remote)).stdout).toContain("review")
    expect((await runGit(["show", `${record.gitBranch}:x.ts`], remote)).stdout).toContain("x = 2")
  })

  test("keys in the task, and in a file copied from one that git ignores, are not published", async () => {
    const key = ["AKIA", "ABCDEFGHIJKLMNOP"].join("")
    const task = await onFeature(true)
    patchRecord(task.id, { taskPrompt: `Use ${key}` })
    expect(await refusal(task.id)).toContain("task or the agent's summary holds")

    const copied = await agent()
    await writeFile(join(sourcePath, ".git", "info", "exclude"), "prod.env\n")
    await writeFile(join(sourcePath, "prod.env"), `KEY=${key}\n`)
    await writeFile(join(copied.isolatedPath, "prod.env"), `KEY=${key}\n`)
    await writeFile(join(copied.isolatedPath, ".gitattributes"), "*.env -diff\n")
    await runGit(["add", "-f", "prod.env"], copied.isolatedPath)
    const said = await refusal(copied.id)
    expect(said).toContain("AWS access key")
    expect(said).not.toContain(key)
    expect(await branches()).toEqual(["feature", "main"])
    expect(await created().catch(() => [])).toEqual([])
  })

  test("work that arrives while a question is open is not published", async () => {
    const record = await onFeature(true)
    // Vector asks when it cannot check the text; the answer comes only after the agent went on.
    usePostingEngine(
      () => Promise.reject(new Error("no engine")),
      async () => {
        await writeFile(join(record.isolatedPath, "late.ts"), "export const late = 1\n")
        await runGit(["add", "late.ts"], record.isolatedPath)
        return 0
      },
    )
    expect(await refusal(record.id)).toContain("changed in the meantime")
    expect(await branches()).toEqual(["feature", "main"])
  })

  test("published work of others and an example key already in the branch are no obstacle", async () => {
    const key = ["AKIA", "ABCDEFGHIJKLMNOP"].join("")
    await repository({ "ok.ts": "export {}\n", "sample.ts": `export const sample = "${key}"\n` })
    await runGit(["remote", "add", "origin", remote], sourcePath)
    await runGit(["push", "-q", "origin", "main", "main:refs/heads/person/feat"], sourcePath)
    await runGit(["fetch", "-q", "origin"], sourcePath)
    await runGit(["tag", "feat"], sourcePath)
    await runGit(["checkout", "-q", "-b", "feat", "--track", "origin/person/feat"], sourcePath)
    const record = await agent()
    expect(record.sourceBranch).toBe("feat")
    await writeFile(join(sourcePath, "main.ts"), "export const main = 1\n")
    await commit(sourcePath, "Work of others")
    await runGit(["push", "-q", "origin", "HEAD:refs/heads/main"], sourcePath)
    await runGit(["reset", "-q", "--hard", "origin/person/feat"], sourcePath)
    await runGit(["merge", "-q", "--no-edit", "origin/main"], record.isolatedPath)
    await writeFile(join(record.isolatedPath, "sample.ts"), `export const sample = "${key}" // an example\n`)
    await commit(record.isolatedPath, "Say so")
    expect(await refusal(record.id)).toBe("opened")
    expect(await created()).toEqual([expect.stringContaining("--base person/feat")])
  })

  test("names the repository, so that gh cannot choose another remote", async () => {
    const record = await onFeature(true)
    for (const address of [
      "https://github.com/acme/app.git",
      "https://person@GitHub.com/acme/app",
      "git@github.com:acme/app.git",
      "ssh://git@ssh.github.com:443/acme/app.git",
    ]) {
      await rm(join(userDataPath, "gh.log"), { force: true })
      await runGit(["remote", "set-url", "origin", address], sourcePath)
      await runGit(["config", "--add", `url.${remote}.insteadOf`, address], sourcePath)
      expect(await refusal(record.id)).toBe("opened")
      expect(await created()).toEqual([
        expect.stringContaining(`--base feature --head ${record.gitBranch} --repo github.com/acme/app `),
      ])
    }
    await runGit(["remote", "set-url", "origin", remote], sourcePath)
    await runGit(["remote", "add", "upstream", remote], sourcePath)
    expect(await refusal(record.id)).toContain("several remotes")
  })
})

describe("a repository opened as a subfolder (194)", () => {
  test("keeps its agent in every list of the folder the person opened", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const web = join(sourcePath, "web")
    await mkdir(web)
    await writeFile(join(web, "index.ts"), "export {}\n")
    await commit(sourcePath, "web")
    const record = await agent(web)
    const scope = { sourcePath: web, parentSessionId: "ses-1" }
    expect(listParallelWorkspaces(scope).map((item) => item.id)).toEqual([record.id])
    expect(listParallelWorkspaces({ ...scope, sourcePath }).map((item) => item.id)).toEqual([record.id])
    expect(listParallelWorkspaces({ ...scope, sourcePath: join(sourcePath, "docs") })).toEqual([])
    expect(listTaskWorkspaces({ sourcePath: web, parentSessionID: "ses-1" }).map((item) => item.id)).toEqual([
      record.id,
    ])
    expect(listBackgroundTasks({ projectPath: web, taskId: "ses-1" })).toHaveLength(1)
  })

  test("Windows spellings of one folder are the same folder, other folders are not", () => {
    expect(sameProject("C:/repo", "C:\\repo")).toBe(true)
    expect(sameProject("C:/Repo/web/", "c:\\repo\\web")).toBe(true)
    expect(sameProject("C:/repo", "C:\\repo2")).toBe(false)
    expect(sameProject("/work/app/", "/work/app")).toBe(true)
    expect(sameProject("/work/App", "/work/app")).toBe(false)
    expect(sameProject("/work/a\\b", "/work/a/b")).toBe(false)
    expect(sameProject(undefined, undefined)).toBe(false)
  })
})

function member(name: string, extra: { sharedPath?: string } = {}) {
  return createParallelWorkspace({
    ...{ name, taskPrompt: name, parentSessionId: "ses-1", sourcePath, teamId: "team-1" },
    ...extra,
  })
}
const done = (id: string) => patchRecord(id, { status: "needs review", runOwnerID: undefined })

describe("a group's own files (195)", () => {
  test("stay out of the repository, and the next agent gets a git worktree again", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await member("A")
    done(created.id)
    await writeFile(join(created.isolatedPath, "fromA.ts"), "export const a = 1\n")
    // An agent that commits everything takes along only its work.
    await commit(created.isolatedPath, "Everything")
    expect((await runGit(["show", "--name-only", "--format=", "HEAD"], created.isolatedPath)).stdout.trim()).toBe(
      "fromA.ts",
    )
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
    expect(await exists(join(sourcePath, ".vector"))).toBe(false)
    await commit(sourcePath, "fromA")
    expect((await agent()).isolation).toBe("git-worktree")
  })

  test("are not merged when an agent committed them all the same", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await member("A")
    done(created.id)
    await writeFile(join(created.isolatedPath, "fromA.ts"), "export const a = 1\n")
    await runGit(["add", "-f", ".vector/team.json", "fromA.ts"], created.isolatedPath)
    await commit(created.isolatedPath, "Forced")
    const record = await refreshParallelWorkspace(created.id)
    expect(record.changedFiles).toEqual(["fromA.ts"])
    expect(record.diff).not.toContain("team.json")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
    expect(await exists(join(sourcePath, ".vector"))).toBe(false)
  })
})

describe("a group that shares one folder", () => {
  test("is merged once, when everyone is done (196)", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    patchRecord(b.id, { status: "editing" })
    await writeFile(join(a.isolatedPath, "fromA.ts"), "a\n")
    await writeFile(join(a.isolatedPath, "fromB.ts"), "half\n")
    await expect(mergeParallelWorkspace(a.id)).rejects.toThrow("Ben still works in the folder")
    await expect(mergeParallelWorkspaceSelection(a.id, { files: ["fromA.ts"] })).rejects.toThrow("Ben still works")
    await expect(openParallelWorkspacePullRequest(a.id)).rejects.toThrow("Ben still works")
    expect(await exists(join(sourcePath, "fromA.ts"))).toBe(false)

    done(b.id)
    await writeFile(join(a.isolatedPath, "fromB.ts"), "whole\n")
    expect((await mergeParallelWorkspace(a.id)).status).toBe("merged")
    expect(await text(join(sourcePath, "fromB.ts"))).toBe("whole\n")
    const closed = getParallelWorkspace(b.id)!
    expect([closed.mergeState, closed.lastAction]).toEqual(["merged", "Merged with Ada"])
    expect(await exists(a.isolatedPath)).toBe(false)
    await writeFile(join(sourcePath, "fromB.ts"), "edited since\n")
    expect((await mergeParallelWorkspace(b.id)).status).toBe("merged")
    expect(await text(join(sourcePath, "fromB.ts"))).toBe("edited since\n")
  })

  test("a member that is discarded leaves the others' work, and says that its own stays too", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    done(b.id)
    await writeFile(join(a.isolatedPath, "fromB.ts"), "b\n")
    expect((await discardParallelWorkspace(a.id)).lastAction).toContain(
      "Its edits stay in the folder it shared with Ben",
    )
    expect(await text(join(b.isolatedPath, "fromB.ts"))).toBe("b\n")
    expect((await discardParallelWorkspace(b.id)).lastAction).toBe("Discarded isolated workspace")
    expect(await exists(b.isolatedPath)).toBe(false)
  })

  test("a member that joins a managed copy sees and merges its work (197)", async () => {
    await repository({ "b.ts": "before\n" })
    await writeFile(join(sourcePath, "mine.txt"), "not committed\n")
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    done(b.id)
    expect([a.isolation, b.isolation]).toEqual(["copy", "copy"])
    await writeFile(join(b.isolatedPath, "b.ts"), "after\n")
    expect((await refreshParallelWorkspace(b.id)).changedFiles).toEqual(["b.ts"])
    await discardParallelWorkspace(a.id)
    expect((await mergeParallelWorkspace(b.id)).status).toBe("merged")
    expect(await text(join(sourcePath, "b.ts"))).toBe("after\n")
  })

  test("members merged at the same moment lose nothing, and Discard is refused while one merges", async () => {
    // A managed copy: there a file that is gone reads as one the agent deleted.
    const files = Array.from({ length: 60 }, (_, index) => `f${index}.txt`)
    await Promise.all(files.map((file) => writeFile(join(sourcePath, file), "before\n")))
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    done(b.id)
    await Promise.all(files.map((file) => writeFile(join(a.isolatedPath, file), "after\n")))
    const first = mergeParallelWorkspace(a.id)
    await expect(discardParallelWorkspace(b.id)).rejects.toThrow("being merged right now")
    const both = [first, mergeParallelWorkspace(b.id)]
    expect((await Promise.all(both)).map((record) => record.mergeState)).toEqual(["merged", "merged"])
    expect(new Set(await Promise.all(files.map((file) => text(join(sourcePath, file)))))).toEqual(new Set(["after\n"]))
  })

  test("members discarded at the same moment take the folder along", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    done(b.id)
    const both = await Promise.all([discardParallelWorkspace(a.id), discardParallelWorkspace(b.id)])
    expect(both.map((record) => record.mergeState)).toEqual(["discarded", "discarded"])
    expect(await exists(a.isolatedPath)).toBe(false)
  })

  test("a part merged by one member is not offered to the other again", async () => {
    await repository({ "b.ts": "before\n", "c.ts": "before\n" })
    await writeFile(join(sourcePath, "mine.txt"), "not committed\n")
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    done(a.id)
    done(b.id)
    await writeFile(join(a.isolatedPath, "b.ts"), "after\n")
    await writeFile(join(a.isolatedPath, "c.ts"), "after\n")
    await mergeParallelWorkspaceSelection(a.id, { files: ["b.ts"] })
    expect((await refreshParallelWorkspace(b.id)).changedFiles).toEqual(["c.ts"])
  })

  test("in the repository's own files has nothing to merge or discard, and leaves the list on request (198)", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const web = join(sourcePath, "web")
    await mkdir(web)
    for (const folder of [sourcePath, web]) {
      const record = await member("Direct", { sharedPath: folder })
      done(record.id)
      await writeFile(join(sourcePath, "ok.ts"), `edited in ${folder}\n`)
      await refreshParallelWorkspace(record.id)
      const sentence = "worked directly in your repository's files"
      await expect(discardParallelWorkspace(record.id)).rejects.toThrow(sentence)
      if (getParallelWorkspace(record.id)!.changedFiles.length) {
        await expect(mergeParallelWorkspace(record.id)).rejects.toThrow(sentence)
        await expect(mergeParallelWorkspaceSelection(record.id, { files: ["ok.ts"] })).rejects.toThrow(sentence)
      }
      expect((await removeParallelWorkspaceRecord(record.id)).some((item) => item.id === record.id)).toBe(false)
      expect(await text(join(sourcePath, "ok.ts"))).toBe(`edited in ${folder}\n`)
    }
  })
})

describe("merging only what was approved (199)", () => {
  test("changes nothing when one approved file cannot go in", async () => {
    await repository({ "b.ts": "before\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "b.ts"), "after\n")
    await writeFile(join(created.isolatedPath, "new.ts"), "the agent's\n")
    await writeFile(join(sourcePath, "new.ts"), "the person's\n")
    const blocked = await mergeParallelWorkspaceSelection(created.id, { files: ["b.ts", "new.ts"] })
    expect(blocked.error).toContain("new.ts exists in your repository")
    expect(await text(join(sourcePath, "b.ts"))).toBe("before\n")
    expect(await text(join(sourcePath, "new.ts"))).toBe("the person's\n")
    expect((await runGit(["diff", "HEAD", "--name-only"], sourcePath)).stdout).toBe("")
    expect(getParallelWorkspace(created.id)!.changedFiles.toSorted()).toEqual(["b.ts", "new.ts"])
  })

  test("undoes what it wrote when a write fails in the middle", async () => {
    await repository({ "b.ts": "before\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "b.ts"), "after\n")
    await mkdir(join(created.isolatedPath, "deep"))
    await writeFile(join(created.isolatedPath, "deep", "new.ts"), "new\n")
    // A file of the person's stands where the folder has to go, which only the write itself finds out.
    await writeFile(join(sourcePath, "deep"), "the person's\n")
    const blocked = await mergeParallelWorkspaceSelection(created.id, { files: ["b.ts", "deep/new.ts"] }, true)
    expect(blocked.error).toBeTruthy()
    expect(blocked.mergeStartedAt).toBeUndefined()
    expect(await text(join(sourcePath, "b.ts"))).toBe("before\n")
    expect(await text(join(sourcePath, "deep"))).toBe("the person's\n")
    expect((await runGit(["diff", "HEAD", "--name-only"], sourcePath)).stdout).toBe("")
    expect((await refreshParallelWorkspace(created.id)).changedFiles.toSorted()).toEqual(["b.ts", "deep/new.ts"])
  })

  test("takes what landed out of the review and leaves the rest", async () => {
    await repository({ "b.ts": "before\n", "old name.ts": "one\ntwo\nthree\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "b.ts"), "after\n")
    await writeFile(join(created.isolatedPath, "new.ts"), "new\n")
    await runGit(["mv", "old name.ts", "new name.ts"], created.isolatedPath)
    const merged = await mergeParallelWorkspaceSelection(created.id, { files: ["new.ts", "new name.ts"] })
    expect([merged.error, merged.mergeStartedAt]).toEqual([undefined, undefined])
    expect(merged.changedFiles).toEqual(["b.ts"])
    expect(await exists(join(sourcePath, "old name.ts"))).toBe(false)
    expect(await text(join(sourcePath, "new name.ts"))).toBe("one\ntwo\nthree\n")
    expect(await text(join(sourcePath, "b.ts"))).toBe("before\n")
  })
})

describe("the branch a merge goes into (200)", () => {
  test("the record says when a pull request skips the project's own check before a commit", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    expect((await refreshParallelWorkspace(created.id)).skipsCommitCheck).toBeUndefined()
    await runGit(["config", "core.hooksPath", ".checks"], sourcePath)
    await mkdir(join(sourcePath, ".checks"))
    await writeFile(join(sourcePath, ".checks", "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    expect((await refreshParallelWorkspace(created.id)).skipsCommitCheck).toBe(true)
  })

  test("is asked about when it is another one than at the start", async () => {
    await repository({ "ok.ts": "export {}\n" }, "feature")
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    expect((await refreshParallelWorkspace(created.id)).targetBranch).toBe("feature")
    await runGit(["checkout", "-q", "-b", "main"], sourcePath)
    expect((await refreshParallelWorkspace(created.id)).targetBranch).toBe("main")
    await expect(mergeParallelWorkspace(created.id)).rejects.toThrow("go into feature, but your repository is on main")
    expect(await text(join(sourcePath, "ok.ts"))).toBe("export {}\n")
    // What the sheet named counts before anything else.
    await expect(mergeParallelWorkspace(created.id, false, undefined, { branch: "feature" })).rejects.toThrow(
      "is on main",
    )
    expect((await mergeParallelWorkspace(created.id, false, undefined, { branch: "main" })).status).toBe("merged")
  })

  // The app's review itself against these functions, with only its bridge written here.
  for (const step of ["merge", "selection"] as const)
    test(`the app's review is asked before its ${step} goes into another branch, once for each branch`, async () => {
      const folder = join(import.meta.dir, "../../../app/src/signature/screens/workflows/review")
      const review = await import(join(folder, "actions.ts"))
      const model = await import(join(folder, "model.ts"))
      await repository({ "ok.ts": "export {}\n" }, "feature")
      const created = await agent()
      await writeFile(join(created.isolatedPath, "new.ts"), "export const a = 1\n")
      await runGit(["checkout", "-q", "-b", "other"], sourcePath)
      const shown = await refreshParallelWorkspace(created.id)
      const state = { error: "" }
      const keys: string[] = model.reviewFiles(shown)[0].keys
      const caught = (work: Promise<unknown>) =>
        work.then(
          () => undefined,
          (error: Error) => void (state.error = error.message),
        )
      const checkedOut = async () => (await runGit(["branch", "--show-current"], sourcePath)).stdout.trim()
      const bridge = {
        parallelRecords: () => [getParallelWorkspace(created.id)],
        workspaces: {
          error: () => state.error,
          clearError: () => void (state.error = ""),
          refresh: (id: string) => refreshParallelWorkspace(id).then(() => true),
          branch: checkedOut,
          merge: (id: string, _message: undefined, expected: object) =>
            caught(mergeParallelWorkspace(id, false, undefined, expected)),
          mergeSelection: (id: string, selection: { files: string[] }, expected: object) =>
            caught(mergeParallelWorkspaceSelection(id, selection, false, expected)),
        },
      }
      const press = async (): Promise<boolean> => {
        const into = { branch: await checkedOut() }
        if (step === "merge") return review.mergeAll(bridge, created.id, shown, into)
        return review.mergeApproved(bridge, created.id, { hunkIds: [], files: ["new.ts"] }, keys, into)
      }
      const merged = () =>
        stat(join(sourcePath, "new.ts")).then(
          () => true,
          () => false,
        )
      const said = () => review.reviewNote(created.id)?.text

      expect(await press()).toBe(false)
      expect(said()).toContain("go into feature, but your repository is on other now. Nothing was merged.")
      // The other half of a double click is no answer, and leaves the question.
      expect(await press()).toBe(false)
      expect(said()).toContain("is on other now")
      expect(await merged()).toBe(false)
      // A yes to one branch is none to the next.
      await runGit(["checkout", "-q", "-b", "third"], sourcePath)
      await Bun.sleep(450)
      expect(await press()).toBe(false)
      expect(said()).toContain("go into feature, but your repository is on third now")
      expect(await merged()).toBe(false)
      await Bun.sleep(450)
      expect(await press()).toBe(true)
      expect(await merged()).toBe(true)
      expect(await checkedOut()).toBe("third")
    })

  test("switching back after the question is an answer too", async () => {
    await repository({ "ok.ts": "export {}\n" }, "feature")
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    await runGit(["checkout", "-q", "-b", "main"], sourcePath)
    await expect(mergeParallelWorkspace(created.id, true)).rejects.toThrow("is on main")
    await runGit(["checkout", "-q", "feature"], sourcePath)
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
  })

  test("merging again after the question goes into the branch it named, and no other", async () => {
    await repository({ "ok.ts": "export {}\n" }, "feature")
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    await runGit(["checkout", "-q", "-b", "main"], sourcePath)
    await expect(mergeParallelWorkspaceSelection(created.id, { files: ["ok.ts"] })).rejects.toThrow("is on main")
    await runGit(["checkout", "-q", "-b", "other"], sourcePath)
    await expect(mergeParallelWorkspace(created.id, true)).rejects.toThrow("is on other")
    expect(await text(join(sourcePath, "ok.ts"))).toBe("export {}\n")
    expect((await mergeParallelWorkspace(created.id)).status).toBe("merged")
  })

  test("nothing goes on when the work is not what was on screen", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const created = await agent()
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 1\n")
    const seen = { diff: (await refreshParallelWorkspace(created.id)).diff }
    await writeFile(join(created.isolatedPath, "ok.ts"), "export const a = 2\n")
    await expect(mergeParallelWorkspace(created.id, false, undefined, seen)).rejects.toThrow("changed since you looked")
    await expect(mergeParallelWorkspaceSelection(created.id, { files: ["ok.ts"] }, false, seen)).rejects.toThrow(
      "changed since",
    )
    await expect(openParallelWorkspacePullRequest(created.id, seen)).rejects.toThrow("changed since you looked")
  })
})

describe("nothing is lost or merged unseen", () => {
  async function checked(script: string, files: Record<string, string> = {}) {
    await repository({
      "package.json": JSON.stringify({ scripts: { typecheck: script } }),
      "bun.lock": "",
      "ok.ts": "export {}\n",
      ...files,
    })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "ok.ts"), "export const a = 1\n")
    return record
  }

  test("a new file that appears during the checks is kept, and said", async () => {
    const record = await checked("echo late > late.ts")
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.status).toBe("merged")
    expect(await exists(join(sourcePath, "late.ts"))).toBe(false)
    expect(merged.finalSummary).toContain("late.ts")
    expect(await text(join(merged.checkpointPath!, "..", "left-behind", "late.ts"))).toBe("late\n")
  })

  test("a refresh during the checks does not bring what they leave behind into the merge", async () => {
    const record = await checked("echo made > made.txt; sleep 1")
    const merging = mergeParallelWorkspace(record.id)
    while (!(await exists(join(record.isolatedPath, "made.txt")))) await Bun.sleep(20)
    await refreshParallelWorkspace(record.id)
    expect((await merging).status).toBe("merged")
    expect(await exists(join(sourcePath, "made.txt"))).toBe(false)
  })

  test("a part merge that takes everything reviewed closes, whatever the checks left", async () => {
    const record = await checked("echo made > made.txt")
    const merged = await mergeParallelWorkspaceSelection(record.id, { files: ["ok.ts"] })
    expect(merged.status).toBe("merged")
    expect(merged.finalSummary).toContain("made.txt")
  })

  test("a check that rewrites a file every time stops the merge once", async () => {
    const record = await checked("date +%s%N > stamp.json", { "stamp.json": "0\n" })
    await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("while Vector checked it: stamp.json")
    expect((await mergeParallelWorkspace(record.id)).status).toBe("merged")
    expect(await text(join(sourcePath, "stamp.json"))).not.toBe("0\n")
  })

  test("files git ignores are kept beside the checkpoint, except ones the repository has too", async () => {
    await repository({ "ok.ts": "export {}\n", ".gitignore": "*.local\n" })
    await writeFile(join(sourcePath, "same.local"), "same\n")
    const record = await agent()
    await writeFile(join(record.isolatedPath, "ok.ts"), "export const a = 1\n")
    await writeFile(join(record.isolatedPath, "conf.local"), "by hand\n")
    await writeFile(join(record.isolatedPath, "same.local"), "same\n")
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.finalSummary).toContain("conf.local")
    expect(merged.finalSummary).not.toContain("same.local")
    expect(await text(join(merged.checkpointPath!, "..", "left-behind", "conf.local"))).toBe("by hand\n")
  })

  test("what is too large to copy keeps the folder, and Remove names it before it goes", async () => {
    await repository({ "ok.ts": "export {}\n", ".gitignore": "*.db\ncache-*/\n.vector/\n" })
    const record = await agent()
    const folder = record.isolatedPath
    await writeFile(join(folder, "ok.ts"), "export const a = 1\n")
    await mkdir(join(folder, "data", "deep"), { recursive: true })
    await writeFile(join(folder, "data", "deep", "small.db"), Buffer.alloc(12 * 1024 * 1024, 1))
    await writeFile(join(folder, "my.db"), Buffer.alloc(21 * 1024 * 1024, 1))
    await mkdir(join(folder, "cache-notes"))
    for (let index = 0; index < 501; index++) await writeFile(join(folder, "cache-notes", `${index}.md`), "x\n")
    await mkdir(join(folder, ".vector"), { recursive: true })
    await writeFile(join(folder, ".vector", "team.json"), "{}\n")
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.mergeState).toBe("merged")
    expect(merged.finalSummary).toMatch(/were not in the review: data\/deep\/small\.db\. /)
    expect(merged.finalSummary).toMatch(/too large to copy: (my\.db, cache-notes\/|cache-notes\/, my\.db)\. /)
    // The list says so while the folder is there, and nothing of it is stored.
    const listed = () => listParallelWorkspaces().find((item) => item.id === record.id)
    expect(listed()?.folderKept).toBe(true)
    await rename(folder, `${folder}-away`)
    expect(listed()?.folderKept).toBeUndefined()
    await rename(`${folder}-away`, folder)
    expect(getParallelWorkspace(record.id)?.folderKept).toBeUndefined()
    const question = await removalQuestion(record.id)
    expect(question).toMatch(/^3 files.*my\.db/)
    expect((await stat(join(folder, "my.db"))).size).toBe(21 * 1024 * 1024)
    // A program left running still writes there. The work is merged, so the same names are the same question.
    await writeFile(join(folder, "my.db"), "written again\n")
    await removeParallelWorkspaceRecord(record.id, { question })
    expect(getParallelWorkspace(record.id)).toBeUndefined()
    expect(await exists(folder)).toBe(false)
  })

  test("a file that a submodule ignores is kept too, and dependencies in vendor are not", async () => {
    const library = join(sourcePath, "..", "library")
    await mkdir(library)
    await runGit(["init", "-q", "-b", "main"], library)
    await writeFile(join(library, ".gitignore"), ".env\n")
    await commit(library, "library")
    await repository({ "ok.ts": "export {}\n", ".gitignore": "vendor/\n" })
    const local = ["-c", "protocol.file.allow=always"]
    await runGit([...local, "submodule", "add", "-q", library, "lib"], sourcePath)
    await commit(sourcePath, "with a library")
    const record = await agent()
    const folder = record.isolatedPath
    await runGit([...local, "submodule", "update", "-q", "--init"], folder)
    await writeFile(join(folder, "ok.ts"), "export const a = 1\n")
    await writeFile(join(folder, "lib", ".env"), "by hand\n")
    await mkdir(join(folder, "vendor"))
    await writeFile(join(folder, "vendor", "made.js"), "1\n")
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.error).toBeUndefined()
    expect(merged.finalSummary).not.toContain("vendor")
    expect(await text(join(merged.checkpointPath!, "..", "left-behind", "lib", ".env"))).toBe("by hand\n")
  })

  // Also with few open files allowed: `ulimit -n 256` failed here when all were read at once.
  test("every one of many files git ignores is kept", async () => {
    await repository({ "ok.ts": "export {}\n", ".gitignore": "*.log\nnotes/\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "ok.ts"), "export const a = 1\n")
    await mkdir(join(record.isolatedPath, "notes", "build"), { recursive: true })
    await writeFile(join(record.isolatedPath, "notes", "build", "plan.md"), "by hand\n")
    for (let index = 0; index < 900; index++) await writeFile(join(record.isolatedPath, `${index}.log`), `${index}\n`)
    const merged = await mergeParallelWorkspace(record.id)
    const kept = join(merged.checkpointPath!, "..", "left-behind")
    expect((await readdir(kept)).filter((file) => file.endsWith(".log"))).toHaveLength(900)
    expect(await text(join(kept, "notes", "build", "plan.md"))).toBe("by hand\n")
  })

  test("text in another encoding arrives byte for byte, and trailing spaces stay", async () => {
    await repository({ "ok.txt": "one\n" })
    await runGit(["config", "apply.whitespace", "fix"], sourcePath)
    await runGit(["config", "diff.context", "0"], sourcePath)
    const record = await agent()
    const latin = new Uint8Array([111, 110, 101, 10, 99, 97, 102, 0xe9, 32, 32, 10])
    await writeFile(join(record.isolatedPath, "ok.txt"), latin)
    await writeFile(join(record.isolatedPath, "new.txt"), latin)
    await runGit(["add", "new.txt"], record.isolatedPath)
    expect((await mergeParallelWorkspace(record.id)).status).toBe("merged")
    for (const file of ["ok.txt", "new.txt"])
      expect(new Uint8Array(await readFile(join(sourcePath, file)))).toEqual(latin)
  })

  test("a staged folder that is its own repository, and a submodule, stop the merge", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const record = await agent()
    const vendor = join(record.isolatedPath, "vendor")
    await mkdir(vendor)
    await runGit(["init", "-q"], vendor)
    await writeFile(join(vendor, "lib.c"), "int x;\n")
    await commit(vendor, "lib")
    await runGit(["-c", "advice.addEmbeddedRepo=false", "add", "-A"], record.isolatedPath)
    await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("vendor is its own Git repository or a submodule")
    await commit(record.isolatedPath, "vendor")
    await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("vendor is its own Git repository or a submodule")
    expect(await text(join(vendor, "lib.c"))).toBe("int x;\n")
  })

  test("a managed copy brings links and large files, and keeps what an agent put in a build folder", async () => {
    await repository({ "a.c": "int a;\n", "same.bin": "s".repeat(6 * 1024 * 1024) })
    await symlink("a.c", join(sourcePath, "kept.c"))
    const record = await agent()
    expect(record.isolation).toBe("copy")
    expect((await refreshParallelWorkspace(record.id)).changedFiles).toEqual([])
    await writeFile(join(record.isolatedPath, "a.c"), "int b;\n")
    await symlink("a.c", join(record.isolatedPath, "alias.c"))
    await writeFile(join(record.isolatedPath, "large.bin"), "x".repeat(6 * 1024 * 1024))
    await mkdir(join(record.isolatedPath, "build"))
    await writeFile(join(record.isolatedPath, "build", "webpack.config.js"), "module.exports = {}\n")
    expect((await refreshParallelWorkspace(record.id)).changedFiles).toEqual(["a.c", "alias.c", "large.bin"])
    const merged = await mergeParallelWorkspace(record.id, true)
    expect([merged.status, merged.error]).toEqual(["merged", undefined])
    expect(await readlink(join(sourcePath, "alias.c"))).toBe("a.c")
    expect((await stat(join(sourcePath, "large.bin"))).size).toBe(6 * 1024 * 1024)
    expect(merged.finalSummary).toContain("build/webpack.config.js")
    const kept = join(merged.checkpointPath!, "..", "left-behind", "build", "webpack.config.js")
    expect(await text(kept)).toBe("module.exports = {}\n")
  })
})

describe("a merge that stops half-way", () => {
  // Leaves the record as Vector closing during a merge does: begun, with the list and copies in the checkpoint.
  async function interrupted(id: string, files: string[], before: Record<string, string>) {
    const checkpoint = join(userDataPath, "main-checkpoints", id, "interrupted")
    await mkdir(join(checkpoint, "overwritten"), { recursive: true })
    await Promise.all(
      Object.entries(before).map(([file, content]) => writeFile(join(checkpoint, "overwritten", file), content)),
    )
    await writeFile(join(checkpoint, "merge-files.json"), JSON.stringify({ files, indexed: files }))
    patchRecord(id, {
      mergeStartedAt: new Date().toISOString(),
      mergeCheckpointPath: join(checkpoint, "main-state.patch"),
    })
  }

  test("what the person did to the files since is not undone by merging again", async () => {
    await repository({ "a.txt": "before\n", "b.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await writeFile(join(record.isolatedPath, "b.txt"), "agent\n")
    await interrupted(record.id, ["a.txt", "b.txt"], { "a.txt": "before\n", "b.txt": "before\n" })
    await writeFile(join(sourcePath, "a.txt"), "the person's own words\n")
    await writeFile(join(sourcePath, "b.txt"), "agent\n")
    await commit(sourcePath, "Mine")
    expect((await mergeParallelWorkspace(record.id)).status).toBe("failed")
    expect(await text(join(sourcePath, "a.txt"))).toBe("the person's own words\n")
    expect(await text(join(sourcePath, "b.txt"))).toBe("agent\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout).toBe("")
  })

  test("Discard takes back what is left of it", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await writeFile(join(sourcePath, "a.txt"), "agent\n")
    await interrupted(record.id, ["a.txt"], { "a.txt": "before\n" })
    await discardParallelWorkspace(record.id)
    expect(await text(join(sourcePath, "a.txt"))).toBe("before\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout).toBe("")
  })

  test.each(["merging again", "Discard"])("its card says so until %s settles it", async (how) => {
    await repository({ "a.txt": "before\n", "b.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await writeFile(join(record.isolatedPath, "b.txt"), "agent\n")
    await refreshParallelWorkspace(record.id)
    await writeFile(join(sourcePath, "a.txt"), "agent\n")
    await interrupted(record.id, ["a.txt", "b.txt"], { "a.txt": "before\n", "b.txt": "before\n" })
    const listed = () => listParallelWorkspaces().find((item) => item.id === record.id)!
    const revision = listed().revision
    expect(listed().error).toContain("your repository may hold only part of it")
    // Said once, and looking at the work again does not take it away.
    expect([listed().revision, listed().status, listed().mergeState]).toEqual([revision, "needs review", "none"])
    await refreshParallelWorkspace(record.id)
    expect(listed().error).toContain("your repository may hold only part of it")
    if (how === "Discard") await discardParallelWorkspace(record.id)
    if (how === "merging again") await mergeParallelWorkspace(record.id)
    expect(listed().error).toBeUndefined()
    const now = how === "Discard" ? "before\n" : "agent\n"
    expect([await text(join(sourcePath, "a.txt")), await text(join(sourcePath, "b.txt"))]).toEqual([now, now])
  })

  test("while one is written its card says nothing of the kind, and quitting asks about it", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    for (let index = 0; index < 400; index++) await writeFile(join(record.isolatedPath, `${index}.txt`), "agent\n")
    expect(settlingWork()).toBeUndefined()
    const merging = mergeParallelWorkspace(record.id)
    while (!getParallelWorkspace(record.id)?.mergeStartedAt) await Bun.sleep(1)
    expect(settlingWork()).toBe("An agent's work is being merged")
    expect(listParallelWorkspaces().find((item) => item.id === record.id)?.error).toBeUndefined()
    expect((await merging).status).toBe("merged")
    expect(settlingWork()).toBeUndefined()
  })

  test("Discard writes nothing through a link the person made since", async () => {
    await repository({ "a.txt": "before\n" })
    await mkdir(join(sourcePath, "docs"))
    await writeFile(join(sourcePath, "docs", "in.txt"), "before\n")
    await commit(sourcePath, "Docs")
    const record = await agent()
    await rm(join(record.isolatedPath, "docs", "in.txt"))
    await interrupted(record.id, ["docs/in.txt"], {})
    const kept = join(userDataPath, "main-checkpoints", record.id, "interrupted", "overwritten", "docs")
    await mkdir(kept)
    await writeFile(join(kept, "in.txt"), "before\n")
    await rename(join(sourcePath, "docs"), join(sourcePath, "moved"))
    await symlink("moved", join(sourcePath, "docs"))
    await writeFile(join(sourcePath, "moved", "in.txt"), "the person's own words\n")
    await expect(discardParallelWorkspace(record.id)).rejects.toThrow("where docs/in.txt belongs")
    expect(await text(join(sourcePath, "moved", "in.txt"))).toBe("the person's own words\n")
  })

  test("a late change undoes a merge that made a folder of a file, and a file of a folder", async () => {
    await repository({ thing: "a file\n" })
    await mkdir(join(sourcePath, "place"))
    await writeFile(join(sourcePath, "place", "in.txt"), "in a folder\n")
    await commit(sourcePath, "place")
    const record = await agent()
    const folder = record.isolatedPath
    await rm(join(folder, "thing"))
    await mkdir(join(folder, "thing"))
    await writeFile(join(folder, "thing", "in.txt"), "now a folder\n")
    await rm(join(folder, "place"), { recursive: true })
    await writeFile(join(folder, "place"), "now a file\n")
    await runGit(["add", "-A"], folder)
    const merging = mergeParallelWorkspace(record.id, true)
    while (!(await exists(join(sourcePath, "thing", "in.txt")))) await Bun.sleep(1)
    await writeFile(join(folder, "thing", "in.txt"), "late\n")
    const stopped = await merging
    expect(stopped.status).toBe("failed")
    expect(stopped.error).toContain("changed in the meantime")
    expect(await text(join(sourcePath, "thing"))).toBe("a file\n")
    expect(await text(join(sourcePath, "place", "in.txt"))).toBe("in a folder\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout).toBe("")
  })

  test("a late change undoes a merge that made a deeper folder of a file", async () => {
    await repository({ thing: "a file\n", "b.txt": "before\n" })
    const record = await agent()
    const folder = record.isolatedPath
    await rm(join(folder, "thing"))
    await mkdir(join(folder, "thing", "deep"), { recursive: true })
    await writeFile(join(folder, "thing", "deep", "in.txt"), "now a folder\n")
    await writeFile(join(folder, "b.txt"), "agent\n")
    await runGit(["add", "-A"], folder)
    const merging = mergeParallelWorkspace(record.id, true)
    while (!(await exists(join(sourcePath, "thing", "deep", "in.txt")))) await Bun.sleep(1)
    await writeFile(join(folder, "b.txt"), "late\n")
    expect((await merging).error).toContain("changed in the meantime")
    expect(await text(join(sourcePath, "thing"))).toBe("a file\n")
    expect(await text(join(sourcePath, "b.txt"))).toBe("before\n")
    expect((await runGit(["status", "--porcelain"], sourcePath)).stdout).toBe("")
  })

  for (const way of ["whole", "selected"] as const)
    test(`an edit made while a ${way} merge copies what git ignores is not deleted with the folder`, async () => {
      await repository({ ".gitignore": "notes/\n", "b.txt": "before\n" })
      const record = await agent()
      const folder = record.isolatedPath
      await writeFile(join(folder, "b.txt"), "agent\n")
      await mkdir(join(folder, "notes"))
      for (let index = 0; index < 400; index++) await writeFile(join(folder, "notes", `${index}.md`), "by hand\n")
      const merging =
        way === "whole"
          ? mergeParallelWorkspace(record.id, true)
          : mergeParallelWorkspaceSelection(record.id, { files: ["b.txt"] })
      const copies = () => {
        const checkpoint = getParallelWorkspace(record.id)?.mergeCheckpointPath
        return checkpoint ? join(checkpoint, "..", "left-behind", "notes") : undefined
      }
      while (!copies() || !(await exists(copies()!))) await Bun.sleep(1)
      await writeFile(join(folder, "b.txt"), "late\n")
      const merged = await merging
      expect(merged.mergeState).toBe("none")
      expect(await text(join(folder, "b.txt"))).toBe("late\n")
      // A whole merge is taken back; a selected one keeps what was approved.
      expect(await text(join(sourcePath, "b.txt"))).toBe(way === "whole" ? "before\n" : "agent\n")
    })

  for (const way of ["whole", "selected"] as const)
    for (const [what, path] of [
      ["a new file", "new.ts"],
      ["a new file that git ignores", "notes/late.md"],
      ["an edit to a file already copied", undefined],
    ] as const)
      test(`${what} during the copying keeps the folder after a ${way} merge`, async () => {
        await repository({ ".gitignore": "notes/\n", "b.txt": "before\n" })
        const record = await agent()
        const folder = record.isolatedPath
        await writeFile(join(folder, "b.txt"), "agent\n")
        await mkdir(join(folder, "notes"))
        for (let index = 0; index < 400; index++) await writeFile(join(folder, "notes", `${index}.md`), "by hand\n")
        const merging =
          way === "whole"
            ? mergeParallelWorkspace(record.id, true)
            : mergeParallelWorkspaceSelection(record.id, { files: ["b.txt"] })
        // The first copy to appear: which of the files comes first is up to the disk.
        const copied = async () => {
          const checkpoint = getParallelWorkspace(record.id)?.mergeCheckpointPath
          if (!checkpoint) return undefined
          return (await readdir(join(checkpoint, "..", "left-behind", "notes")).catch(() => []))[0]
        }
        while (!(await copied())) await Bun.sleep(1)
        const late = path ?? join("notes", (await copied())!)
        await writeFile(join(folder, late), "made or edited late\n")
        const merged = await merging
        expect(merged.mergeState).toBe("merged")
        expect(merged.finalSummary).toContain(
          "Something changed during the merge, so the agent's folder was not deleted",
        )
        expect(await text(join(folder, late))).toBe("made or edited late\n")
        expect(await text(join(sourcePath, "b.txt"))).toBe("agent\n")
        expect(listParallelWorkspaces().find((item) => item.id === record.id)?.folderKept).toBe(true)
      })

  test("a leftover that goes away during the copying keeps no folder", async () => {
    await repository({ ".gitignore": "notes/\n", "b.txt": "before\n" })
    const record = await agent()
    const folder = record.isolatedPath
    await writeFile(join(folder, "b.txt"), "agent\n")
    await mkdir(join(folder, "notes"))
    for (let index = 0; index < 400; index++) await writeFile(join(folder, "notes", `${index}.md`), "by hand\n")
    const merging = mergeParallelWorkspace(record.id, true)
    const copied = () => {
      const checkpoint = getParallelWorkspace(record.id)?.mergeCheckpointPath
      return checkpoint ? join(checkpoint, "..", "left-behind", "notes", "1.md") : undefined
    }
    while (!copied() || !(await exists(copied()!))) await Bun.sleep(1)
    await rm(join(folder, "notes", "0.md"))
    const merged = await merging
    expect(merged.mergeState).toBe("merged")
    expect(merged.finalSummary).not.toContain("Something changed")
    expect(await exists(folder)).toBe(false)
  })

  test("git that is stopped at the limit writes nothing afterwards", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const late = join(userDataPath, "late")
    await runGit(["config", "alias.slow", `!sleep 2; echo late > '${late}'`], sourcePath)
    await expect(runGit(["slow"], sourcePath, { milliseconds: 300 })).rejects.toThrow("timed out")
    await Bun.sleep(2_500)
    expect(await exists(late)).toBe(false)
  })
})

describe("work nobody has looked at yet", () => {
  test("a workspace whose merge was refused cannot leave the list with its work", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await writeFile(join(sourcePath, "a.txt"), "mine\n")
    expect((await mergeParallelWorkspace(record.id)).status).toBe("failed")
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow("still has unreviewed changes")
    expect(await text(join(record.isolatedPath, "a.txt"))).toBe("agent\n")
  })

  test("a stopped agent whose work was never counted cannot leave the list with it", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    patchRecord(record.id, { status: "stopped", changedFilesCount: 0, changedFiles: [] })
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow("still has unreviewed changes")
    expect(await text(join(record.isolatedPath, "a.txt"))).toBe("agent\n")
    await discardParallelWorkspace(record.id)
    expect((await removeParallelWorkspaceRecord(record.id)).some((item) => item.id === record.id)).toBe(false)
  })

  test("work that git cannot read right now is never deleted, only taken off the list when asked twice", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await rename(sourcePath, `${sourcePath}-moved`)
    const question = await removalQuestion(record.id)
    expect(question).toContain("nothing was deleted")
    expect(getParallelWorkspace(record.id)).toBeDefined()
    await removeParallelWorkspaceRecord(record.id, { question })
    expect(getParallelWorkspace(record.id)).toBeUndefined()
    expect(await text(join(record.isolatedPath, "a.txt"))).toBe("agent\n")
  })

  test("commits the agent's folder no longer shows keep it in the list", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await commit(record.isolatedPath, "Mine")
    await runGit(["checkout", "-q", "--detach", record.baseCommit!], record.isolatedPath)
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow("still has unreviewed changes")
    expect((await runGit(["show", `${record.gitBranch}:a.txt`], sourcePath)).stdout).toBe("agent\n")
  })

  test("files git ignores are named before they go", async () => {
    await repository({ ".gitignore": "notes/\nnode_modules/\n*.log\n", "a.txt": "a\n" })
    const record = await agent()
    await mkdir(join(record.isolatedPath, "notes"))
    await mkdir(join(record.isolatedPath, "node_modules"))
    await writeFile(join(record.isolatedPath, "node_modules", "made.js"), "1\n")
    await writeFile(join(record.isolatedPath, "notes", "plan.md"), "by hand\n")
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow(
      "1 file that git ignores is deleted too: notes/plan.md.",
    )
    // Something new since the question is a new question.
    await writeFile(join(record.isolatedPath, "run.log"), "log\n")
    const question = await removalQuestion(record.id)
    expect(question).toContain("2 files that git ignores are deleted too")
    expect(await text(join(record.isolatedPath, "notes", "plan.md"))).toBe("by hand\n")
    await removeParallelWorkspaceRecord(record.id, { question })
    expect(getParallelWorkspace(record.id)).toBeUndefined()
    expect(await exists(record.isolatedPath)).toBe(false)
  })

  test("a question about files that go is answered only by a press that saw it, within a minute", async () => {
    await repository({ ".gitignore": "*.log\n", "a.txt": "a\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "run.log"), "log\n")
    const question = await removalQuestion(record.id)
    expect(question).toContain("run.log")
    // The review was closed since: the press knows of no question, so it is asked once more.
    expect(await removalQuestion(record.id)).toBe(question)
    expect(await removalQuestion(record.id, { question: "Another question." })).toBe(question)
    setSystemTime(new Date(Date.now() + 61_000))
    const late = await removalQuestion(record.id, { question })
    setSystemTime()
    expect(late).toBe(question)
    expect(await text(join(record.isolatedPath, "run.log"))).toBe("log\n")
    expect(await removalQuestion(record.id)).toBe(question)
    await removeParallelWorkspaceRecord(record.id, { question })
    expect(await exists(record.isolatedPath)).toBe(false)
  })

  test("a folder that a merge kept stays while its record is there, and that record asks before it goes", async () => {
    await repository({ ".gitignore": "*.db\n", "ok.ts": "export {}\n" })
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    const c = await member("Cem", { sharedPath: a.isolatedPath })
    await writeFile(join(a.isolatedPath, "big.db"), "by hand\n")
    // As a merge leaves them that could not copy big.db out.
    patchRecord(a.id, { status: "discarded", mergeState: "discarded" })
    patchRecord(b.id, { status: "merged", mergeState: "merged" })
    expect((await discardParallelWorkspace(c.id)).lastAction).toContain(
      "Its edits stay in the folder it shared with Ben",
    )
    expect(await text(join(a.isolatedPath, "big.db"))).toBe("by hand\n")
    await removeParallelWorkspaceRecord(a.id)
    expect(await text(join(a.isolatedPath, "big.db"))).toBe("by hand\n")
    // While another member's merge still cleans up, the folder is not one that was kept.
    const kept = () => listParallelWorkspaces().find((item) => item.id === b.id)?.folderKept
    expect(kept()).toBe(true)
    patchRecord(c.id, { cleanupPending: true })
    expect((await refreshParallelWorkspace(b.id)).folderKept).toBeUndefined()
    patchRecord(c.id, { cleanupPending: undefined })
    expect(kept()).toBe(true)
    // Cem is still listed, but a discarded agent has nothing in the folder to come back for.
    const question = await removalQuestion(b.id)
    expect(question).toStartWith("1 file in its folder is not the same in the repository, and is deleted too: big.db.")
    expect(await text(join(a.isolatedPath, "big.db"))).toBe("by hand\n")
    await removeParallelWorkspaceRecord(b.id, { question })
    expect(await exists(a.isolatedPath)).toBe(false)
  })

  test("an ignored file with other contents, also one past the first eight, is a new question", async () => {
    await repository({ ".gitignore": "*.log\n", "a.txt": "a\n" })
    const record = await agent()
    const log = (name: string) => join(record.isolatedPath, `${name}.log`)
    for (const name of "abcdefghi") await writeFile(log(name), "seen\n")
    const first = await removalQuestion(record.id)
    expect(first).toContain("9 files that git ignores")
    await rm(log("i"))
    await writeFile(log("j"), "not seen\n")
    const next = await removalQuestion(record.id, { question: first })
    expect(next).toContain("9 files that git ignores")
    await writeFile(log("a"), "by hand\n")
    const question = await removalQuestion(record.id, { question: next })
    expect(question).toContain("9 files that git ignores")
    await removeParallelWorkspaceRecord(record.id, { question })
    expect(getParallelWorkspace(record.id)).toBeUndefined()
  })

  test("a build folder inside an ignored folder, and a file git is told not to look at, are named too", async () => {
    await repository({
      ".gitignore": "notes/\nbuild/\n",
      "a.txt": "a\n",
      "kept.txt": "same\n",
      "gone.txt": "g\n",
      "link.txt": "l\n",
    })
    const record = await agent()
    const folder = record.isolatedPath
    await mkdir(join(folder, "notes", "build"), { recursive: true })
    await mkdir(join(folder, "notes", "node_modules"))
    await writeFile(join(folder, "notes", "build", "plan.md"), "by hand\n")
    await writeFile(join(folder, "notes", "node_modules", "made.js"), "1\n")
    await runGit(["update-index", "--skip-worktree", "a.txt", "kept.txt", "gone.txt", "link.txt"], folder)
    await writeFile(join(folder, "a.txt"), "by hand\n")
    await rm(join(folder, "gone.txt"))
    await rm(join(folder, "link.txt"))
    await symlink("elsewhere", join(folder, "link.txt"))
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow(
      /^3 files.*: (?=.*\ba\.txt)(?=.*link\.txt)(?=.*notes\/build\/plan\.md)/,
    )
    expect(await text(join(folder, "a.txt"))).toBe("by hand\n")
  })

  test("commits on the agent's branch keep it in the list when its folder is gone", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    await commit(record.isolatedPath, "Mine")
    await rm(record.isolatedPath, { recursive: true })
    await expect(removeParallelWorkspaceRecord(record.id)).rejects.toThrow("still has unreviewed changes")
    expect((await runGit(["show", `${record.gitBranch}:a.txt`], sourcePath)).stdout).toBe("agent\n")
    await discardParallelWorkspace(record.id)
    expect((await removeParallelWorkspaceRecord(record.id)).some((item) => item.id === record.id)).toBe(false)
  })

  test("a file taken out of git but left on the disk is kept", async () => {
    await repository({ "local.env": "example\n" })
    const record = await agent()
    await runGit(["rm", "-q", "--cached", "local.env"], record.isolatedPath)
    await writeFile(join(record.isolatedPath, "local.env"), "filled in\n")
    await writeFile(join(record.isolatedPath, ".gitignore"), "local.env\n")
    const merged = await mergeParallelWorkspace(record.id, true)
    expect(merged.finalSummary).toContain("local.env")
    expect(await text(join(merged.checkpointPath!, "..", "left-behind", "local.env"))).toBe("filled in\n")
  })

  test("Discard, Remove and a second merge wait for a merge that is still queued or copying", async () => {
    // A managed copy: there a file that is gone reads as one the agent deleted.
    await mkdir(sourcePath, { recursive: true })
    const names = Array.from({ length: 40 }, (_, index) => `f${index}.txt`)
    await Promise.all(names.map((file) => writeFile(join(sourcePath, file), "before\n")))
    const [first, second] = [await agent(), await agent()]
    await Promise.all(names.slice(0, 20).map((file) => writeFile(join(first.isolatedPath, file), "first\n")))
    await Promise.all(names.slice(20).map((file) => writeFile(join(second.isolatedPath, file), "second\n")))
    const merges = [mergeParallelWorkspace(first.id), mergeParallelWorkspace(second.id)]
    const pressed = await Promise.allSettled([
      discardParallelWorkspace(second.id),
      removeParallelWorkspaceRecord(first.id),
      mergeParallelWorkspace(first.id),
    ])
    expect(pressed.map((result) => result.status === "rejected" && String(result.reason))).toEqual(
      Array(3).fill("Error: This agent's work is being merged right now. Wait until that is done, then try again."),
    )
    expect((await Promise.all(merges)).map((record) => record.status)).toEqual(["merged", "merged"])
    expect(await Promise.all(names.map((file) => text(join(sourcePath, file))))).toEqual(
      names.map((_, index) => (index < 20 ? "first\n" : "second\n")),
    )
    await expect(discardParallelWorkspace(first.id)).rejects.toThrow("merged already")
    expect(getParallelWorkspace(first.id)?.mergeState).toBe("merged")
  })

  test("work that is being discarded is not merged", async () => {
    await repository({ "a.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    const discarded = discardParallelWorkspace(record.id)
    await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("being discarded right now")
    expect((await discarded).mergeState).toBe("discarded")
    expect(getParallelWorkspace(record.id)?.mergeState).toBe("discarded")
    expect(await text(join(sourcePath, "a.txt"))).toBe("before\n")
  })

  test("the last member of a group cannot leave the list with the group's work", async () => {
    await repository({ "ok.ts": "export {}\n" })
    const a = await member("Ada")
    const b = await member("Ben", { sharedPath: a.isolatedPath })
    await writeFile(join(a.isolatedPath, "fromA.ts"), "a\n")
    done(a.id)
    patchRecord(b.id, { status: "failed", changedFilesCount: 0 })
    await removeParallelWorkspaceRecord(a.id)
    await expect(removeParallelWorkspaceRecord(b.id)).rejects.toThrow("still has unreviewed changes")
    expect(await text(join(b.isolatedPath, "fromA.ts"))).toBe("a\n")
  })

  test("a file edited while a part was merged keeps the review open", async () => {
    await repository({ "a.txt": "before\n", "b.txt": "before\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "a.txt"), "agent\n")
    const merging = mergeParallelWorkspaceSelection(record.id, { files: ["a.txt"] })
    // Git takes the old file away before it writes the new one, so for a moment there is none.
    while ((await text(join(sourcePath, "a.txt")).catch(() => "")) !== "agent\n") await Bun.sleep(1)
    await writeFile(join(record.isolatedPath, "b.txt"), "late\n")
    const merged = await merging
    expect([merged.mergeState, merged.changedFiles]).toEqual(["none", ["b.txt"]])
    expect(await text(join(record.isolatedPath, "b.txt"))).toBe("late\n")
  })

  test("a small folder git ignores is kept, one that programs make is not", async () => {
    await repository({ "ok.ts": "export {}\n", ".gitignore": "notes/\nnode_modules/\n" })
    const record = await agent()
    await writeFile(join(record.isolatedPath, "ok.ts"), "export const a = 1\n")
    for (const folder of ["notes", "node_modules"]) {
      await mkdir(join(record.isolatedPath, folder))
      await writeFile(join(record.isolatedPath, folder, "plan.md"), "by hand\n")
    }
    const merged = await mergeParallelWorkspace(record.id)
    expect(merged.finalSummary).toContain("notes/plan.md")
    expect(merged.finalSummary).not.toContain("node_modules")
    expect(await text(join(merged.checkpointPath!, "..", "left-behind", "notes", "plan.md"))).toBe("by hand\n")
  })
})

describe("a managed copy of a repository the person goes on working in", () => {
  test("blames the agent for nothing it did not do to links and large files", async () => {
    await repository({ "a.c": "int a;\n", "lib.so.1.2": "lib\n" })
    const large = (text: string) => text.repeat(6 * 1024 * 1024)
    await symlink("lib.so.1.2", join(sourcePath, "lib.so.1"))
    await symlink("lib.so.1", join(sourcePath, "lib.so"))
    await writeFile(join(sourcePath, "dev.db"), large("a"))
    await writeFile(join(sourcePath, "old.db"), large("o"))
    await writeFile(join(sourcePath, "gone.db"), large("g"))
    const record = await agent()
    expect(record.isolation).toBe("copy")
    expect((await refreshParallelWorkspace(record.id)).changedFiles).toEqual([])
    await writeFile(join(sourcePath, "dev.db"), large("b"))
    await rm(join(sourcePath, "old.db"))
    await rm(join(sourcePath, "lib.so"))
    expect((await refreshParallelWorkspace(record.id)).changedFiles).toEqual([])
    await writeFile(join(record.isolatedPath, "a.c"), "int b;\n")
    await rm(join(record.isolatedPath, "gone.db"))
    expect((await refreshParallelWorkspace(record.id)).changedFiles).toEqual(["a.c", "gone.db"])
    expect((await mergeParallelWorkspace(record.id)).status).toBe("merged")
    expect(await exists(join(sourcePath, "gone.db"))).toBe(false)
    expect(await exists(join(sourcePath, "old.db"))).toBe(false)
    expect((await text(join(sourcePath, "dev.db"))).slice(0, 1)).toBe("b")
  })

  test("nothing is deleted or written through a link of the person's", async () => {
    await repository({ "a.c": "int a;\n" })
    await mkdir(join(sourcePath, "docs"))
    await writeFile(join(sourcePath, "docs", "in.txt"), "words\n")
    const record = await agent()
    expect(record.isolation).toBe("copy")
    await mkdir(join(sourcePath, "website"))
    await rename(join(sourcePath, "docs"), join(sourcePath, "website", "docs"))
    await symlink(join("website", "docs"), join(sourcePath, "docs"))
    await rm(join(record.isolatedPath, "docs", "in.txt"))
    for (const force of [false, true]) {
      expect((await mergeParallelWorkspace(record.id, force)).status).toBe("failed")
      expect(await text(join(sourcePath, "website", "docs", "in.txt"))).toBe("words\n")
    }
  })

  test.skipIf(process.platform === "win32")(
    "a part whose name git quotes is not merged through a link, and is kept in the checkpoint",
    async () => {
      const odd = ['q"uote.txt', "t\tab.txt", "back\\slash.txt", "bell\u0007.txt"]
      await repository({ "a.txt": "a\n" })
      await mkdir(join(sourcePath, "docs"))
      for (const name of [...odd, 'o"ld.txt']) await writeFile(join(sourcePath, "docs", name), `${name}\n`)
      await commit(sourcePath, "Docs")
      const record = await agent()
      for (const name of odd) await writeFile(join(record.isolatedPath, "docs", name), "after\n")
      await runGit(["mv", 'docs/o"ld.txt', "new.txt"], record.isolatedPath)
      const parts = parseUnifiedDiff((await refreshParallelWorkspace(record.id)).diff).map((file) => file.path)
      expect(parts).toHaveLength(5)
      await rename(join(sourcePath, "docs"), join(sourcePath, "moved"))
      await symlink("moved", join(sourcePath, "docs"))
      for (const part of parts)
        expect((await mergeParallelWorkspaceSelection(record.id, { files: [part] }, true)).error).toContain(
          "docs is a link to another folder now",
        )
      for (const name of [...odd, 'o"ld.txt']) expect(await text(join(sourcePath, "moved", name))).toBe(`${name}\n`)
      await rm(join(sourcePath, "docs"))
      await rename(join(sourcePath, "moved"), join(sourcePath, "docs"))
      const quoted = parts.find((part) => part.includes("uote"))!
      const merged = await mergeParallelWorkspaceSelection(record.id, { files: [quoted] })
      expect(merged.error).toBeUndefined()
      expect(await text(join(sourcePath, "docs", odd[0]!))).toBe("after\n")
      expect(await text(join(merged.checkpointPath!, "..", "merge-files.json"))).toContain("uote.txt")
    },
  )

  test("a folder can move and leave a link, and a link can become a folder", async () => {
    await repository({ "a.c": "int a;\n" })
    for (const name of ["docs", "real", "junk"]) {
      await mkdir(join(sourcePath, name))
      await writeFile(join(sourcePath, name, "in.txt"), `${name}\n`)
    }
    await symlink("real", join(sourcePath, "linked"))
    const record = await agent()
    expect(record.isolation).toBe("copy")
    await writeFile(join(sourcePath, "junk", ".DS_Store"), "finder")
    const folder = record.isolatedPath
    await mkdir(join(folder, "website"))
    await rename(join(folder, "docs"), join(folder, "website", "docs"))
    await symlink(join("website", "docs"), join(folder, "docs"))
    await rm(join(folder, "linked"))
    await mkdir(join(folder, "linked"))
    await writeFile(join(folder, "linked", "in.txt"), "own\n")
    await rm(join(folder, "junk"), { recursive: true })
    await writeFile(join(folder, "junk"), "now a file\n")
    expect((await mergeParallelWorkspace(record.id, true)).error).toBeUndefined()
    expect(await text(join(sourcePath, "docs", "in.txt"))).toBe("docs\n")
    expect((await lstat(join(sourcePath, "docs"))).isSymbolicLink()).toBe(true)
    expect(await text(join(sourcePath, "linked", "in.txt"))).toBe("own\n")
    expect(await text(join(sourcePath, "real", "in.txt"))).toBe("real\n")
    expect(await text(join(sourcePath, "junk"))).toBe("now a file\n")
  })

  test("folders, files and links can take each other's place", async () => {
    await repository({ "a.c": "int a;\n", thing: "a file\n" })
    for (const folder of ["place", "docs"]) {
      await mkdir(join(sourcePath, folder, "deep"), { recursive: true })
      await writeFile(join(sourcePath, folder, "deep", "in.txt"), "in a folder\n")
    }
    const record = await agent()
    expect(record.isolation).toBe("copy")
    const folder = record.isolatedPath
    await rm(join(folder, "thing"))
    await mkdir(join(folder, "thing", "deep"), { recursive: true })
    await writeFile(join(folder, "thing", "deep", "in.txt"), "now a folder\n")
    await rm(join(folder, "place"), { recursive: true })
    await writeFile(join(folder, "place"), "now a file\n")
    await rm(join(folder, "docs"), { recursive: true })
    await symlink("a.c", join(folder, "docs"))
    expect((await mergeParallelWorkspace(record.id, true)).error).toBeUndefined()
    expect(await text(join(sourcePath, "thing", "deep", "in.txt"))).toBe("now a folder\n")
    expect(await text(join(sourcePath, "place"))).toBe("now a file\n")
    expect(await text(join(sourcePath, "docs"))).toBe("int a;\n")
  })

  test("a file can take the place of a folder", async () => {
    await repository({ "a.c": "int a;\n" })
    await mkdir(join(sourcePath, "place"))
    await writeFile(join(sourcePath, "place", "in.txt"), "in a folder\n")
    const record = await agent()
    expect(record.isolation).toBe("copy")
    await rm(join(record.isolatedPath, "place"), { recursive: true })
    await writeFile(join(record.isolatedPath, "place"), "now a file\n")
    expect((await mergeParallelWorkspace(record.id, true)).error).toBeUndefined()
    expect(await text(join(sourcePath, "place"))).toBe("now a file\n")
  })
})
