// The desktop merges a hunk only by an id it works out again from Git's own output. These run Git in a folder of their
// own and compare the review's ids with the desktop's own parser (desktop/src/main/unified-diff.ts, which imports
// nothing), so the two cannot drift apart. Only the desktop's trimDiff is repeated here:
// its module needs Electron, and parallel-workspaces.merge.test.ts there tests the real merge.
import { afterAll, describe, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, rename, rm } from "node:fs/promises"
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
const write = (folder: string, files: Files) =>
  Promise.all(Object.entries(files).map(([name, content]) => Bun.write(path.join(folder, name), content)))

const ids = (files: ReviewFile[]) => files.filter((file) => !file.whole).flatMap((file) => file.keys)
const desktopIds = (raw: string) =>
  desktop.parseUnifiedDiff(raw).flatMap((file) => (file.supportsHunks ? file.hunks.map((hunk) => hunk.id) : []))

/** Everything approved gives a patch that Git can take back out of the folder, as the desktop's merge does. */
async function mergeable(made: { raw: string; files: ReviewFile[] }) {
  const selection = approvedSelection(made.files, new Set(made.files.flatMap((file) => file.keys)))
  const patch = desktop.selectUnifiedDiff(made.raw, selection)
  await git(repository, ["apply", "--reverse", "--check", "-"], patch)
}

const long = (end: string, last = "z") => [...Array.from({ length: 30 }, (_, index) => `line ${index}`), last].join(end)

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
// What each test changes, in a folder of its own below one repository.
const changes: Record<string, { before: Files; edit: (folder: string) => Promise<unknown> }> = {
  cases: {
    before: Object.fromEntries(cases.map(([, before], index) => [`${10 + index}.txt`, before])),
    edit: (folder) =>
      write(folder, Object.fromEntries(cases.map(([, , after], index) => [`${10 + index}.txt`, after]))),
  },
  drawn: { before: { "f.txt": "a\r\nb\r\n" }, edit: (folder) => write(folder, { "f.txt": "a\r\nB\r\n" }) },
  added: { before: { "f.txt": "a\nb\n\n" }, edit: (folder) => write(folder, { "f.txt": "a\nB\n\n" }) },
  mixed: {
    before: { "a.txt": "a\r\nb\r\nc\n", "z.txt": "a\nb\n" },
    edit: (folder) => write(folder, { "a.txt": "a\r\nB\r\nc\n", "z.txt": "a\nB\n" }),
  },
  whole: {
    before: {
      "gone file.txt": "a\nb\n",
      "old name.txt": long("\n"),
      "edited.txt": long("\n").replaceAll("line", "word"),
      "art.bin": new Uint8Array([0, 1, 2]),
      "run.sh": "echo\n",
      "both.sh": "a\nb\n",
    },
    edit: async (folder) => {
      const at = (name: string) => path.join(folder, name)
      await rm(at("gone file.txt"))
      await rename(at("old name.txt"), at("new name.txt"))
      await rename(at("edited.txt"), at("moved.txt"))
      await write(folder, {
        "moved.txt": `top\n${long("\n").replaceAll("line", "word")}`,
        "art.bin": new Uint8Array([0, 9]),
        "fresh one.txt": "x\n",
        "both.sh": "a\nB\n",
      })
      await chmod(at("run.sh"), 0o755)
      await chmod(at("both.sh"), 0o755)
    },
  },
}

// One repository for all of them, made before the first test: Git starts slowly on Windows, and a repository for each
// test would start it five times more.
const repository = await mkdtemp(path.join(tmpdir(), "review-ids-"))
afterAll(() => rm(repository, { recursive: true, force: true }))
const folders = Object.entries(changes).map(([name, change]) => ({ folder: path.join(repository, name), ...change }))
await git(repository, ["init", "-q"])
await Promise.all(folders.map(({ folder }) => mkdir(folder)))
await Promise.all(folders.map(({ folder, before }) => write(folder, before)))
await git(repository, ["add", "-A"])
await git(repository, ["commit", "-q", "-m", "start"])
await Promise.all(folders.map(({ folder, edit }) => edit(folder)))
if (!MODES_ON_DISK) await git(repository, ["update-index", "--chmod=+x", "whole/run.sh", "whole/both.sh"])
await git(repository, ["add", "-A", "-N"])
const blocks = (await git(repository, ["diff", "--binary", "HEAD", "--"])).split(/^(?=diff --git )/m)

/** The diff of a file or a folder, as the review and the desktop get it. */
function changed(place: string) {
  const raw = blocks.filter((block) => block.startsWith(`diff --git a/${place}`)).join("")
  if (!raw) throw new Error(`Nothing changed in ${place}`)
  return { raw, files: reviewFiles({ diff: trimDiff(raw), changedFiles: [] }) }
}

describe("hunk ids are the desktop's", () => {
  for (const [index, [name]] of cases.entries())
    test(name, async () => {
      const made = changed(`cases/${10 + index}.txt`)
      expect(ids(made.files).length).toBeGreaterThan(0)
      expect(ids(made.files)).toEqual(desktopIds(made.raw))
      await mergeable(made)
    })

  test("a CRLF file is drawn without its carriage returns", () => {
    const made = changed("drawn/")
    expect(made.files[0]!.parts[0]!.rows.map((row) => [row.oldText, row.newText])).toEqual([
      ["a", "a"],
      ["b", "B"],
    ])
  })

  test("the desktop's own block for a new file after Git's diff keeps the ids before it", () => {
    const made = changed("added/")
    const added = "diff --git a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@\n+new"
    const files = reviewFiles({ diff: `${trimDiff(made.raw)}\n${added}`, changedFiles: [] })
    expect(ids(files)).toEqual(desktopIds(made.raw))
  })

  test("a last line without the carriage return of the others stays so", () => {
    const made = changed("mixed/")
    expect(ids(made.files)).toEqual(desktopIds(made.raw))
  })
})

describe("whole files", () => {
  test("new, deleted, renamed and binary files, a new mode, and names with spaces", async () => {
    const made = changed("whole/")
    const facts = Object.fromEntries(
      made.files.map((file) => [file.path, [file.whole, file.binary, file.renamedFrom, file.mode?.to]]),
    )
    expect(facts).toEqual({
      "whole/gone file.txt": [true, false, undefined, undefined],
      "whole/new name.txt": [true, false, "whole/old name.txt", undefined],
      "whole/moved.txt": [false, false, "whole/edited.txt", undefined],
      "whole/art.bin": [true, true, undefined, undefined],
      "whole/run.sh": [true, false, undefined, "100755"],
      "whole/both.sh": [false, false, undefined, "100755"],
      "whole/fresh one.txt": [true, false, undefined, undefined],
    })
    expect(ids(made.files)).toEqual(desktopIds(made.raw))
    await mergeable(made)
    const whole = approvedSelection(made.files, new Set(made.files.flatMap((file) => file.keys))).files
    const paths = desktop.parseUnifiedDiff(made.raw).map((file) => file.path)
    expect(whole.filter((file) => !paths.includes(file))).toEqual([])
  })
})
