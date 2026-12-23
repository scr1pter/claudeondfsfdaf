import type { Part, ToolPart } from "@vectordevai/sdk/v2"
import { Hands } from "@vectordevai/core/computer/hands"
import { getFilename } from "@vectordevai/core/util/path"
import { editTargets } from "@/components/agent-edit-intent"

type Verb = "editing" | "writing" | "reading" | "searching" | "running" | "using"

// Calls with a line of their own: the computer's, a question in its dock, a subagent in the count of running tasks.
const QUIET = new Set<string>([Hands.ID, "question", "task"])

/** The latest tool call that has not ended. */
export function runningTool(parts: readonly Part[]) {
  return parts.findLast(
    (part): part is ToolPart =>
      part.type === "tool" &&
      part.tool !== "todowrite" &&
      (part.state.status === "pending" || part.state.status === "running"),
  )
}

/**
 * What the Signature work line says while a tool runs: its verb and what the call works on, read from its input
 * ("Editing ai-review.ts"). Until the model has written the input, the verb stands without a name ("Editing a file").
 */
export function runningToolWords(parts: readonly Part[]) {
  const part = runningTool(parts.filter((item) => item.type !== "tool" || !QUIET.has(item.tool)))
  if (!part) return
  const call = describe(part)
  if (!call.target) return { key: `vxs.work.${call.verb}.any` as const, target: "" }
  return { key: `vxs.work.${call.verb}` as const, target: call.target }
}

function describe(part: ToolPart): { verb: Verb; target: string } {
  const input = part.state.input ?? {}
  const value = (key: string) => (typeof input[key] === "string" ? input[key].trim() : "")
  switch (part.tool) {
    case "edit":
    case "write":
    case "apply_patch": {
      const files = [...new Set(editTargets(part.tool, input).map((target) => target.movePath ?? target.file))]
      return {
        verb: part.tool === "write" ? "writing" : "editing",
        target: files.length > 1 ? `${files.length} files` : getFilename(files[0]),
      }
    }
    case "read":
      return { verb: "reading", target: getFilename(value("filePath")) }
    case "list":
      return { verb: "reading", target: getFilename(value("path")) }
    case "webfetch":
      return { verb: "reading", target: value("url") }
    case "grep":
    case "glob":
      return { verb: "searching", target: value("pattern") }
    case "bash":
      return { verb: "running", target: value("command").split("\n")[0] ?? "" }
  }
  return { verb: "using", target: part.tool }
}
