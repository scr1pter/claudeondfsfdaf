import { createHash } from "node:crypto"
import { isUtf8 } from "node:buffer"
import { lstat, readFile, readlink } from "node:fs/promises"
import { dirname } from "node:path"
import { hashFile } from "@vectordevai/core/isolation/copy"
import { textHunks } from "@vectordevai/core/isolation/patch"

// A review is kept in the workspace's record, so what it shows is bounded. What is over a bound is still named, with
// its size and hash.
const SHOWN_FILE_BYTES = 1024 * 1024
const SHOWN_TOTAL_BYTES = 8 * 1024 * 1024

export const reviewBudget = () => ({ left: SHOWN_TOTAL_BYTES })

type Git = (args: string[], cwd: string, options: { allowFailure: true }) => Promise<{ stdout: string }>

type Side = { mode: string; size: number; hash: string; text?: string }

/**
 * One file as a unified diff block, for the files git's own diff leaves out: new ones, and every file of a managed
 * copy ("diff --vector", which has no git to diff with). `before` and `after` are where its two versions are. A file
 * that cannot be shown is named with its size and hash, so nothing is merged unnamed and any later edit changes the
 * diff.
 */
export async function fileBlock(input: {
  file: string
  kind: "git" | "vector"
  before?: string
  after?: string
  budget: { left: number }
  git: Git
}) {
  const file = /[\p{Cc}"]/u.test(input.file) ? JSON.stringify(input.file).slice(1, -1) : input.file
  const [before, after] = await Promise.all([
    input.before ? readSide(input.before) : undefined,
    input.after ? readSide(input.after) : undefined,
  ])
  const from = before ? `a/${file}` : "/dev/null"
  const to = after ? `b/${file}` : "/dev/null"
  const header = [
    `diff --${input.kind} a/${file} b/${file}`,
    ...(before ? [] : [`new file mode ${after?.mode ?? "100644"}`]),
    ...(after ? [] : [`deleted file mode ${before?.mode ?? "100644"}`]),
  ]
  const texts = [before, after].flatMap((side) => (side ? [side.text] : []))
  const size = (before?.size ?? 0) + (after?.size ?? 0)
  if (texts.every((text) => text !== undefined) && size <= input.budget.left && before?.hash !== after?.hash) {
    input.budget.left -= size
    return [...header, `--- ${from}`, `+++ ${to}`, ...(await hunks(before, after))].join("\n")
  }
  const known = after ?? before
  return [
    ...header,
    `Binary files ${from} and ${to} differ`,
    known ? `Not shown: ${known.size} bytes, sha256 ${known.hash}` : "Not shown: the file is gone",
  ].join("\n")

  // Git is quicker, and does not hold this process up on a large file. A project without git may have none installed.
  async function hunks(before?: Side, after?: Side) {
    const files = before?.mode.startsWith("100") && after?.mode.startsWith("100")
    if (files) {
      const args = [
        "diff",
        "--no-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--",
        input.before!,
        input.after!,
      ]
      const shown = await input.git(args, dirname(input.after!), { allowFailure: true }).catch(() => ({ stdout: "" }))
      const start = shown.stdout.indexOf("\n@@ ")
      if (start >= 0)
        return shown.stdout
          .slice(start + 1)
          .replace(/\n$/, "")
          .split("\n")
    }
    return textHunks(before?.text ?? "", after?.text ?? "")
  }
}

/** A new folder that is its own Git repository. Git lists it by its name and a slash, not its files. */
export function nestedRepositoryBlock(file: string) {
  return [
    `diff --git a/${file} b/${file}`,
    "new file mode 160000",
    `Binary files /dev/null and b/${file} differ`,
    "Not shown: this folder is its own Git repository",
  ].join("\n")
}

async function readSide(path: string): Promise<Side | undefined> {
  const info = await lstat(path).catch(() => undefined)
  if (!info) return undefined
  if (info.isSymbolicLink()) {
    const target = await readlink(path)
    return { mode: "120000", size: Buffer.byteLength(target), hash: digest(target), text: target }
  }
  const mode = info.mode & 0o111 ? "100755" : "100644"
  if (!info.isFile() || info.size > SHOWN_FILE_BYTES)
    return { mode, size: info.size, hash: await hashFile(path).catch(() => "unreadable") }
  const content = await readFile(path).catch(() => undefined)
  if (!content) return { mode, size: info.size, hash: "unreadable" }
  const text = content.includes(0) || !isUtf8(content) ? undefined : content.toString("utf8")
  return { mode, size: content.length, hash: digest(content), text }
}

function digest(content: string | Buffer) {
  return createHash("sha256").update(content).digest("hex")
}
