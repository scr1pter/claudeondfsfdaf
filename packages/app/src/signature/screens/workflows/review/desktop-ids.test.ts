// The desktop merges a hunk only by an id it works out again from Git's own output. These run Git in a folder of their
// own and compare the review's ids with the desktop's own parser (desktop/src/main/unified-diff.ts, which imports
// nothing), so the two cannot drift apart. Only the desktop's trimDiff is repeated here:
// its module needs Electron, and parallel-workspaces.merge.test.ts there tests the real merge.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmod, mkdtemp, rename, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { approvedSelection, reviewFiles, type ReviewFile } from "./model"

type Desktop = {
  parseUnifiedDiff: (diff: string) => { path: string; supportsHunks: boolean; hunks: { id: string }[] }[]
  selectUnifiedDiff: (diff: string, selection: { hunkIds: string[]; files: string[] }) => string
}
// By a computed path, as the desktop package is not part of this one's type check.
const desktop: Desktop = await import(path.join(import.meta.dir, "../../../../../../desktop/src/main/unified-diff.ts"))

const trimDiff = (diff: string) => diff.replace(/\n+$/, "")

const folders: string[] = []
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))))

// Windows keeps no executable mode on disk, so there Git takes a file's mode from its index, as in a person's repository.
const MODES_ON_DISK = process.platform !== "win32"

async function git(cwd: string, args: string[], input?: string) {
  const settings = [
    "core.quotePath=false",
    "core.autocrlf=false",
    `core.fileMode=${MODES_ON_DISK}`,
    "commit.gpgSign=false",
  ]
  const child = Bun.spawn(
    ["git", ...settings.flatMap((item) => ["-c", item]), "-c", "user.name=t", "-c", "user.email=t", ...args],
    { cwd, stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "pipe" },
  )
  const [out, error, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (code) throw new Error(error)
  return out
}

type Files = Record<string, string | Uint8Array>
async function change(before: Files, edit: (folder: string) => Promise<unknown>) {
  const folder = await mkdtemp(path.join(tmpdir(), "review-ids-"))
  folders.push(folder)
  const write = (files: Files) =>
    Promise.all(Object.entries(files).map(([name, content]) => Bun.write(path.join(folder, name), content)))
  await git(folder, ["init", "-q"])
  await write(before)
  await git(folder, ["add", "-A"])
  await git(folder, ["commit", "-q", "-m", "start"])
  await edit(folder)
  await git(folder, ["add", "-A", "-N"])
  const raw = await git(folder, ["diff", "--binary", "HEAD", "--"])
  return { folder, raw, files: reviewFiles({ diff: trimDiff(raw), changedFiles: [] }) }
}
const write = (files: Files) => (folder: string) =>
  Promise.all(Object.entries(files).map(([name, content]) => Bun.write(path.join(folder, name), content)))

const ids = (files: ReviewFile[]) => files.filter((file) => !file.whole).flatMap((file) => file.keys)
const desktopIds = (raw: string) =>
  desktop.parseUnifiedDiff(raw).flatMap((file) => (file.supportsHunks ? file.hunks.map((hunk) => hunk.id) : []))

/** Everything approved gives a patch that Git can take back out of the folder, as the desktop's merge does. */
async function mergeable(made: Awaited<ReturnType<typeof change>>) {
  const selection = approvedSelection(made.files, new Set(made.files.flatMap((file) => file.keys)))
  const patch = desktop.selectUnifiedDiff(made.raw, selection)
  await git(made.folder, ["apply", "--reverse", "--check", "-"], patch)
}

const long = (end: string, last = "z") => [...Array.from({ length: 30 }, (_, index) => `line ${index}`), last].join(end)

describe("hunk ids are the desktop's", () => {
  const cases: [name: string, before: string, after: string][] = [
    ["a plain file", "a\nb\nc\n", "a\nB\nc\n"],
    ["one blank context line at the end", "a\nb\n\n", "a\nB\n\n"],
    ["three blank context lines at the end", "a\nb\n\n\n\n", "a\nB\n\n\n\n"],
    ["two hunks, the last with a blank end", `${long("\n")}\n\n`, `top\n${long("\n", "Z")}\n\n`],
    ["CRLF", "a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n"],
    ["CRLF with a changed last line", "a\r\nb\r\n", "a\r\nB\r\n"],
    ["CRLF with one line", "a\r\n", "b\r\n"],
    ["CRLF with blank context lines at the end", "a\r\nb\r\n\r\n\r\n", "a\r\nB\r\n\r\n\r\n"],
    ["from LF to CRLF", "a\nb\n", "a\r\nb\r\n"],
    ["from CRLF to LF", "a\r\nb\r\n", "a\nb\n"],
    ["no newline at the end", "a\nb", "a\nB"],
    ["CRLF, no newline at the end", "a\r\nb", "a\r\nB"],
    ["a blank line added at the end", "a\n", "a\n\n"],
    ["trailing spaces on the last line", "a\nb\n", "a\nB  \n"],
    ["a removed line that starts with --", "-- one\ntwo\n", "two\n"],
  ]
  // All of them are one change with a file each: Git starts slowly on Windows, and each case would start it seven times.
  const every: { folder: string; raw: string[] } = { folder: "", raw: [] }
  beforeAll(async () => {
    const side = (at: 1 | 2) => Object.fromEntries(cases.map((item, index) => [`${10 + index}.txt`, item[at]]))
    const made = await change(side(1), write(side(2)))
    every.folder = made.folder
    every.raw = made.raw.split(/^(?=diff --git )/m)
  })
  for (const [index, [name]] of cases.entries())
    test(name, async () => {
      const raw = every.raw[index]!
      expect(raw).toStartWith(`diff --git a/${10 + index}.txt b/${10 + index}.txt\n`)
      const made = { folder: every.folder, raw, files: reviewFiles({ diff: trimDiff(raw), changedFiles: [] }) }
      expect(ids(made.files).length).toBeGreaterThan(0)
      expect(ids(made.files)).toEqual(desktopIds(made.raw))
      await mergeable(made)
    })

  test("a CRLF file is drawn without its carriage returns", async () => {
    const made = await change({ "f.txt": "a\r\nb\r\n" }, write({ "f.txt": "a\r\nB\r\n" }))
    expect(made.files[0]!.parts[0]!.rows.map((row) => [row.oldText, row.newText])).toEqual([
      ["a", "a"],
      ["b", "B"],
    ])
  })

  test("the desktop's own block for a new file after Git's diff keeps the ids before it", async () => {
    const made = await change({ "f.txt": "a\nb\n\n" }, write({ "f.txt": "a\nB\n\n" }))
    const added = "diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@\n+new"
    const files = reviewFiles({ diff: `${trimDiff(made.raw)}\n${added}`, changedFiles: [] })
    expect(ids(files)).toEqual(desktopIds(made.raw))
  })

  test("a last line without the carriage return of the others stays so", async () => {
    const made = await change(
      { "a.txt": "a\r\nb\r\nc\n", "z.txt": "a\nb\n" },
      write({ "a.txt": "a\r\nB\r\nc\n", "z.txt": "a\nB\n" }),
    )
    expect(ids(made.files)).toEqual(desktopIds(made.raw))
  })
})

describe("whole files", () => {
  test("new, deleted, renamed and binary files, a new mode, and names with spaces", async () => {
    const made = await change(
      {
        "gone file.txt": "a\nb\n",
        "old name.txt": long("\n"),
        "edited.txt": long("\n").replaceAll("line", "word"),
        "art.bin": new Uint8Array([0, 1, 2]),
        "run.sh": "echo\n",
        "both.sh": "a\nb\n",
      },
      async (folder) => {
        const at = (name: string) => path.join(folder, name)
        await rm(at("gone file.txt"))
        await rename(at("old name.txt"), at("new name.txt"))
        await rename(at("edited.txt"), at("moved.txt"))
        await write({
          "moved.txt": `top\n${long("\n").replaceAll("line", "word")}`,
          "art.bin": new Uint8Array([0, 9]),
          "fresh one.txt": "x\n",
          "both.sh": "a\nB\n",
        })(folder)
        await chmod(at("run.sh"), 0o755)
        await chmod(at("both.sh"), 0o755)
        if (!MODES_ON_DISK) await git(folder, ["update-index", "--chmod=+x", "run.sh", "both.sh"])
      },
    )
    const facts = Object.fromEntries(
      made.files.map((file) => [file.path, [file.whole, file.binary, file.renamedFrom, file.mode?.to]]),
    )
    expect(facts).toEqual({
      "gone file.txt": [true, false, undefined, undefined],
      "new name.txt": [true, false, "old name.txt", undefined],
      "moved.txt": [false, false, "edited.txt", undefined],
      "art.bin": [true, true, undefined, undefined],
      "run.sh": [true, false, undefined, "100755"],
      "both.sh": [false, false, undefined, "100755"],
      "fresh one.txt": [true, false, undefined, undefined],
    })
    expect(ids(made.files)).toEqual(desktopIds(made.raw))
    await mergeable(made)
    const whole = approvedSelection(made.files, new Set(made.files.flatMap((file) => file.keys))).files
    const paths = desktop.parseUnifiedDiff(made.raw).map((file) => file.path)
    expect(whole.filter((file) => !paths.includes(file))).toEqual([])
  })
})
