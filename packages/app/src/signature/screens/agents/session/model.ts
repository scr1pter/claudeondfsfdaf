// The parts of an installed agent's session that are plain data: the edited files with their counts, the status word,
// a check's time, and the patch that takes the agent's edits back.
import type { AgentRecord } from "./host"

export type EditedFile = { path: string; dir: string; name: string; added?: number; removed?: number }

type DiffBlock = { path: string; lines: string[]; added: boolean; binary: boolean }

/**
 * A record's diff, one block per file. Desktop's block for a new, uncommitted file has a bare "@@" and no counts. It
 * writes "diff --vector" for a plain copy, which has no git.
 */
function diffBlocks(diff: string): DiffBlock[] {
  const lines = diff.split("\n")
  const starts = lines.flatMap((line, index) => (/^diff --(git|vector) /.test(line) ? [index] : []))
  return starts.map((start, index) => {
    const block = lines.slice(start, starts[index + 1] ?? lines.length)
    const body = block.findIndex((line) => line.startsWith("@@"))
    const head = body < 0 ? block : block.slice(0, body)
    const named = (mark: string) =>
      head
        .find((line) => line.startsWith(mark))
        ?.slice(mark.length)
        .replace(/\t.*$/, "")
    return {
      path: unquoted(named("+++ b/") ?? named("--- a/") ?? block[0]!.match(/ b\/(.+)$/)?.[1] ?? ""),
      lines: block,
      added: head.some((line) => line.startsWith("new file mode ")),
      binary: head.some((line) => line.startsWith("Binary files ") || line === "GIT binary patch"),
    }
  })
}

const unquoted = (path: string) => path.replace(/^"|"$/g, "")

/** Every file the record says changed, with the lines added and removed where its diff shows them. */
export function editedFiles(record: Pick<AgentRecord, "changedFiles" | "diff">): EditedFile[] {
  const blocks = new Map(diffBlocks(record.diff).map((block) => [block.path, block]))
  return record.changedFiles.map((path) => {
    const slash = path.lastIndexOf("/") + 1
    const file = { path, dir: path.slice(0, slash), name: path.slice(slash) }
    const block = blocks.get(path)
    if (!block || block.binary) return file
    const body = block.lines.slice(block.lines.findIndex((line) => line.startsWith("@@")))
    return {
      ...file,
      added: body.filter((line) => line.startsWith("+")).length,
      removed: body.filter((line) => line.startsWith("-")).length,
    }
  })
}

/** The status chip's word. Every settled state that needs nothing from the user reads "Ready", as in a chat. */
export function agentStatus(status: AgentRecord["status"], running: boolean) {
  if (running) return "running" as const
  if (status === "failed") return "failed" as const
  if (status === "stopped") return "stopped" as const
  return "ready" as const
}

/** Vector picked files for this agent to read first. */
export const hasContext = (record: Pick<AgentRecord, "contextFiles" | "contextSummary">) =>
  Boolean(record.contextFiles?.length || record.contextSummary)

/** "22s" or "1m 05s"; a check that took less than a second still reads "1s". */
export function checkTime(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1_000))
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
}

/**
 * The patch that takes every edit back, for `git apply` in the agent's worktree, or undefined when the diff can't say
 * how: a file that isn't text, or one the diff leaves out. A new file's block can be cut short, so its deletion is
 * written from `read`, the file as it is now. Git applies all of a patch or none of it.
 */
export async function rewindPatch(
  record: Pick<AgentRecord, "changedFiles" | "diff">,
  read: (path: string) => Promise<string | undefined>,
) {
  const blocks = diffBlocks(record.diff)
  const paths = new Set(blocks.map((block) => block.path))
  if (!blocks.length || !record.changedFiles.every((path) => paths.has(path))) return undefined
  const parts = await Promise.all(
    blocks.map(async (block) => {
      if (block.lines[0]!.startsWith("diff --vector ")) return undefined
      if (block.binary || block.lines.some((line) => /^(rename|copy|similarity) /.test(line))) return undefined
      if (!block.added) return reversed(block.lines)
      const text = await read(block.path)
      return text === undefined ? undefined : deletion(block, text)
    }),
  )
  if (parts.some((part) => part === undefined)) return undefined
  return `${parts.join("\n")}\n`
}

function deletion(block: DiffBlock, text: string) {
  const mode = block.lines.find((line) => line.startsWith("new file mode "))!.slice("new file mode ".length)
  const lines = text.split("\n")
  const ended = lines.at(-1) === ""
  const content = ended ? lines.slice(0, -1) : lines
  return [
    `diff --git a/${block.path} b/${block.path}`,
    `deleted file mode ${mode}`,
    ...(text
      ? [
          `--- a/${block.path}`,
          "+++ /dev/null",
          `@@ -1,${content.length} +0,0 @@`,
          ...content.map((line) => `-${line}`),
          ...(ended ? [] : ["\\ No newline at end of file"]),
        ]
      : []),
  ].join("\n")
}

function reversed(lines: string[]) {
  const body = lines.findIndex((line) => line.startsWith("@@"))
  const head = body < 0 ? lines : lines.slice(0, body)
  const old = head.find((line) => line.startsWith("--- "))?.slice(4)
  const next = head.find((line) => line.startsWith("+++ "))?.slice(4)
  const header = head
    .filter((line) => line && !line.startsWith("index "))
    .map((line) => {
      if (line.startsWith("deleted file mode ")) return line.replace("deleted", "new")
      if (line.startsWith("old mode ")) return line.replace("old", "new")
      if (line.startsWith("new mode ")) return line.replace("new", "old")
      if (line.startsWith("--- ")) return `--- ${next === "/dev/null" ? next : next!.replace(/^("?)b\//, "$1a/")}`
      if (line.startsWith("+++ ")) return `+++ ${old === "/dev/null" ? old : old!.replace(/^("?)a\//, "$1b/")}`
      return line
    })
  // Git reads "old mode" before "new mode".
  const modes = header.filter((line) => /^(old|new) mode /.test(line)).sort((a, b) => b.localeCompare(a))
  const ordered =
    modes.length === 2 ? [header[0]!, ...modes, ...header.slice(1).filter((line) => !modes.includes(line))] : header
  return [...ordered, ...(body < 0 ? [] : reversedHunks(lines.slice(body)))].join("\n")
}

function reversedHunks(text: string[]) {
  // Desktop trims the diff, so the last line of a file with Windows line endings has lost its "\r"; put it back.
  const crlf = text.length > 2 && text.slice(1, -1).every((line) => line.startsWith("@@") || line.endsWith("\r"))
  const end = crlf ? "\r" : ""
  const lines = text.map((line, index) =>
    index === text.length - 1 && line && !line.endsWith("\r") ? line + end : line,
  )
  const starts = lines.flatMap((line, index) => (line.startsWith("@@") ? [index] : []))
  return starts.flatMap((start, index) => {
    const [header, ...body] = lines.slice(start, starts[index + 1] ?? lines.length)
    const match = header!.match(/^@@ -(\S+) \+(\S+) @@(.*)$/)
    if (!match) return [header!, ...body]
    // Desktop trims the end of the whole diff, which can drop the last hunk's blank context lines; put them back.
    const wanted = Number(match[1]!.split(",")[1] ?? 1)
    const kept = body.filter((line, at) => line !== "" || at < body.length - 1)
    const missing = wanted - kept.filter((line) => line === "" || line.startsWith(" ") || line.startsWith("-")).length
    return [
      `@@ -${match[2]} +${match[1]} @@${match[3]}`,
      ...kept.map((line) => {
        if (line.startsWith("+")) return `-${line.slice(1)}`
        if (line.startsWith("-")) return `+${line.slice(1)}`
        return line || " "
      }),
      ...Array.from({ length: Math.max(0, missing) }, () => ` ${end}`),
    ]
  })
}
