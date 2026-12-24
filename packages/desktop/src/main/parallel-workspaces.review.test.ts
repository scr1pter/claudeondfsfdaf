import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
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
  runGit,
  stopParallelWorkspace,
  useWorkspaceEngine,
} = await import("./parallel-workspaces")
const { listBackgroundTasks } = await import("./background-tasks")
const { listTaskWorkspaces } = await import("./agent-task-board")
const { usePostingEngine } = await import("./posting-check")
const { parseUnifiedDiff } = await import("./unified-diff")
const { refreshAgentEnvironment, resolveAgentPath } = await import("./external-agents")
const { sameProject } = await import("./project-path")

let sourcePath = ""
const text = (path: string) => readFile(path, "utf8")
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

// Answers the two calls that say whether an agent's session works, and records what was interrupted.
async function withEngine<T>(sessions: Record<string, string>, use: (seen: string[]) => Promise<T>) {
  const seen: string[] = []
  await using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      const path = new URL(request.url).pathname
      if (path === "/api/session/active")
        return Response.json({ data: Object.fromEntries(Object.keys(sessions).map((id) => [id, { type: "running" }])) })
      const id = path.split("/")[3]!
      if (path.endsWith("/interrupt")) {
        seen.push(id)
        delete sessions[id]
        return new Response(null, { status: 204 })
      }
      return Response.json({ data: { id, location: { directory: sessions[id] } } })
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

  test("a second session or a subagent in its folder counts too, one elsewhere does not", async () => {
    const record = await finished()
    await withEngine({ ses_other: record.isolatedPath }, async () => {
      await expect(mergeParallelWorkspace(record.id)).rejects.toThrow("still working")
    })
    await withEngine({ ses_other: sourcePath }, async () => {
      expect((await mergeParallelWorkspace(record.id)).status).toBe("merged")
    })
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
  let remote = ""

  beforeEach(async () => {
    remote = join(userDataPath, "remote.git")
    const bin = join(userDataPath, "bin")
    await mkdir(bin)
    await mkdir(remote)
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
    if ((await resolveAgentPath("gh", refreshAgentEnvironment())) !== join(bin, "gh"))
      throw new Error("These tests must never reach a real GitHub CLI.")
    usePostingEngine(
      () => Promise.reject(new Error("no engine")),
      async () => 0,
    )
  })

  afterEach(() => {
    Object.assign(process.env, real)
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

  test("stops when the agent brought in another branch of the person", async () => {
    await repository({ "ok.ts": "export {}\n" })
    await runGit(["remote", "add", "origin", remote], sourcePath)
    await runGit(["push", "-q", "origin", "main"], sourcePath)
    await runGit(["checkout", "-q", "-b", "draft"], sourcePath)
    await writeFile(join(sourcePath, "draft.ts"), "export const draft = 1\n")
    await commit(sourcePath, "My private draft")
    await runGit(["checkout", "-q", "main"], sourcePath)
    // Commit dates have whole seconds.
    await Bun.sleep(1_100)
    const record = await agent()
    await runGit(["merge", "-q", "--ff-only", "draft"], record.isolatedPath)
    await expect(openParallelWorkspacePullRequest(record.id)).rejects.toThrow("My private draft")
    expect(await branches()).toEqual(["main"])
  })

  test("stops when a commit of the agent holds a key that a later commit took out", async () => {
    const record = await onFeature(true)
    await writeFile(
      join(record.isolatedPath, "keys.ts"),
      `export const key = "${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}"\n`,
    )
    await commit(record.isolatedPath, "Add keys")
    await rm(join(record.isolatedPath, "keys.ts"))
    await commit(record.isolatedPath, "Remove keys")
    await expect(openParallelWorkspacePullRequest(record.id)).rejects.toThrow("AWS access key")
    expect(await branches()).toEqual(["feature", "main"])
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
