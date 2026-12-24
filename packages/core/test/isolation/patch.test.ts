import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { textHunks } from "../../src/isolation/patch"

let root = ""
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "vector-hunks-"))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const lines = (count: number, prefix = "line") =>
  Array.from({ length: count }, (_, index) => `${prefix} ${index}\n`).join("")

describe("textHunks", () => {
  test.each([
    ["one late line", lines(1000), lines(1000).replace("line 500\n", "changed\n")],
    ["two places", lines(100), lines(100).replace("line 3\n", "").replace("line 90\n", "a\nb\n")],
    ["no newline at the end", "a\nb", "a\nb\nc"],
    ["a newline taken away", "a\nb\n", "a\nb"],
    ["Windows line ends", "a\r\nb\r\n", "a\r\nc\r\n"],
    ["everything, far past the shortest-difference bound", lines(6000, "old"), lines(6000, "new")],
    ["empty before", "", "a\nb\n"],
    ["empty after", "a\nb\n", ""],
  ])("git turns the old text into the new one with them: %s", async (_name, before, after) => {
    const file = path.join(root, "file.txt")
    await Bun.write(file, before)
    const patch = ["--- a/file.txt", "+++ b/file.txt", ...textHunks(before, after), ""].join("\n")
    // Git for Windows writes Windows line ends unless it is told not to.
    const git = Bun.spawnSync(["git", "-c", "core.autocrlf=false", "apply", "--unidiff-zero", "-"], {
      cwd: root,
      stdin: Buffer.from(patch),
      env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(root) },
    })
    expect(git.stderr.toString()).toBe("")
    expect(await Bun.file(file).text()).toBe(after)
  })

  test("only the changed line counts", () => {
    const hunks = textHunks(lines(1000), lines(1000).replace("line 500\n", "changed\n"))
    expect(hunks.filter((line) => /^[-+]/.test(line))).toEqual(["-line 500", "+changed"])
    expect(textHunks("same\n", "same\n")).toEqual([])
  })
})
