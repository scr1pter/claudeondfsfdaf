import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { $ } from "bun"
import { agentStatus, checkTime, editedFiles, rewindPatch } from "./model"

const folders: string[] = []
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))))

const START: Record<string, string> = {
  "src/copy.ts": Array.from({ length: 30 }, (_, line) => `line ${line + 1}\n`).join(""),
  "src/end.txt": "one\ntwo\n\n\n",
  "src/bare.txt": "no newline",
  "src/gone.ts": "removed later\n",
  "run.sh": "echo hi\n",
  "src/windows.txt": "one\r\ntwo\r\n",
}

/** Text as it stands on disk: with `windows`, every line ends with CRLF. */
const onDisk = (text: string, windows: boolean) => (windows ? text.replace(/\r?\n/g, "\r\n") : text)

/**
 * A repository with the starting files committed, changed by `edit`, and the diff desktop would record for it. With
 * `windows` its files are checked out as Git for Windows does by default: CRLF on disk, LF in the diff.
 */
async function worktree(edit: (folder: string) => Promise<unknown>, windows = false) {
  const folder = await mkdtemp(path.join(tmpdir(), "vector-rewind-"))
  folders.push(folder)
  await $`git init -q && git config core.autocrlf false`.cwd(folder).quiet()
  await Promise.all(Object.entries(START).map(([file, text]) => Bun.write(path.join(folder, file), text)))
  await $`git add -A && git -c user.name=t -c user.email=t@localhost commit -qm start`.cwd(folder).quiet()
  if (windows) {
    await $`git config core.autocrlf true && git rm -rq . && git reset -q HEAD -- . && git checkout -q -- .`
      .cwd(folder)
      .quiet()
    expect(await Bun.file(path.join(folder, "src/copy.ts")).text()).toBe(onDisk(START["src/copy.ts"]!, true))
  }
  await edit(folder)
  const tracked = (await $`git diff --no-ext-diff --binary HEAD --`.cwd(folder).text()).trim()
  const created = (await $`git ls-files --others --exclude-standard`.cwd(folder).text()).split("\n").filter(Boolean)
  const blocks = await Promise.all(
    created.map(async (file) => {
      const lines = (await Bun.file(path.join(folder, file)).text()).split("\n").slice(0, 300)
      return [
        `diff --git a/${file} b/${file}`,
        "new file mode 100644",
        "--- /dev/null",
        `+++ b/${file}`,
        "@@",
        ...lines.map((line) => `+${line}`),
      ].join("\n")
    }),
  )
  const names = (await $`git diff --name-only HEAD --`.cwd(folder).text()).split("\n").filter(Boolean)
  return { folder, changedFiles: [...names, ...created], diff: [tracked, ...blocks].filter(Boolean).join("\n") }
}

const rewind = async (tree: { folder: string; changedFiles: string[]; diff: string }) => {
  const patch = await rewindPatch(tree, (file) => Bun.file(path.join(tree.folder, file)).text())
  if (!patch) return undefined
  await $`git apply - < ${Buffer.from(patch)}`.cwd(tree.folder).quiet()
  return (await $`git status --porcelain`.cwd(tree.folder).text()).trim()
}

describe("rewindPatch", () => {
  for (const [checkout, windows] of [
    ["", false],
    [" in a Windows checkout", true],
  ] as const) {
    const save = (folder: string, file: string, text: string) =>
      Bun.write(path.join(folder, file), onDisk(text, windows))

    test(`takes back edits, a new file, a deleted file and a mode change${checkout}`, async () => {
      const text = START["src/copy.ts"]!
      const tree = await worktree(async (folder) => {
        await save(folder, "src/copy.ts", text.replace("line 2\n", "two\nand more\n").replace("line 28\n", ""))
        await save(folder, "src/new file.ts", "a\n\nb\n")
        await $`rm src/gone.ts && chmod +x run.sh`.cwd(folder)
      }, windows)
      expect(await rewind(tree)).toBe("")
      expect(await Bun.file(path.join(tree.folder, "src/copy.ts")).text()).toBe(onDisk(text, windows))
    })

    test(`restores blank context lines that trimming the diff removed${checkout}`, async () => {
      const tree = await worktree((folder) => save(folder, "src/end.txt", "one\n2\n\n\n"), windows)
      expect(await rewind(tree)).toBe("")
    })

    test(`keeps a missing last newline missing${checkout}`, async () => {
      const tree = await worktree((folder) => save(folder, "src/bare.txt", "now with one\n"), windows)
      expect(await rewind(tree)).toBe("")
    })

    test(`keeps Windows line endings${checkout}`, async () => {
      const tree = await worktree((folder) => save(folder, "src/windows.txt", "one\r\n2\r\n3\r\n"), windows)
      expect(await rewind(tree)).toBe("")
    })

    test(`deletes a new file longer than the recorded diff${checkout}`, async () => {
      const long = Array.from({ length: 900 }, (_, line) => `${line}`).join("\n")
      expect(await rewind(await worktree((folder) => save(folder, "src/long.ts", long), windows))).toBe("")
    })
  }

  test("refuses a file that is not text and a file the diff leaves out", async () => {
    const binary = await worktree((folder) => Bun.write(path.join(folder, "run.sh"), new Uint8Array([0, 1, 2, 0, 255])))
    expect(await rewind(binary)).toBeUndefined()
    const partial = await worktree((folder) => Bun.write(path.join(folder, "run.sh"), "echo bye\n"))
    expect(await rewind({ ...partial, changedFiles: [...partial.changedFiles, "art.png"] })).toBeUndefined()
  })
})

test("editedFiles counts each file's lines and leaves out counts it does not know", async () => {
  const tree = await worktree((folder) => Bun.write(path.join(folder, "run.sh"), "echo bye\necho two\n"))
  expect(editedFiles({ ...tree, changedFiles: [...tree.changedFiles, "src/art.png"] })).toEqual([
    { path: "run.sh", dir: "", name: "run.sh", added: 2, removed: 1 },
    { path: "src/art.png", dir: "src/", name: "art.png" },
  ])
})

// Written by the desktop itself, for a repository with uncommitted changes (packages/desktop/src/main/workspace-diff.ts).
const COPIED = {
  changedFiles: ["alfa.txt", "run.sh"],
  diff: [
    "diff --vector a/alfa.txt b/alfa.txt",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/alfa.txt",
    "@@ -0,0 +1,1 @@",
    "+ALFA",
    "diff --vector a/run.sh b/run.sh",
    "--- a/run.sh",
    "+++ b/run.sh",
    "@@ -1,1 +1,2 @@",
    "-echo hi",
    "+echo bye",
    "+echo two",
  ].join("\n"),
}

test("editedFiles counts the lines of an agent that works in a plain copy", () => {
  expect(editedFiles(COPIED).map((file) => [file.path, file.added, file.removed])).toEqual([
    ["alfa.txt", 1, 0],
    ["run.sh", 2, 1],
  ])
})

test("a plain copy has no git to take its edits back with", async () => {
  expect(await rewindPatch(COPIED, async () => "ALFA\n")).toBeUndefined()
})

test("the status word and a check's time", () => {
  expect(agentStatus("needs review", false)).toBe("ready")
  expect(agentStatus("failed", true)).toBe("running")
  expect(agentStatus("failed", false)).toBe("failed")
  expect(agentStatus("stopped", false)).toBe("stopped")
  expect([200, 22_000, 59_900, 65_000].map(checkTime)).toEqual(["1s", "22s", "1m 00s", "1m 05s"])
})
