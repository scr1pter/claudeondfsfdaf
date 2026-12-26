import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { ImportProblem } from "./chrome"

// Chrome keeps the password its cookies are sealed with in the Mac's Keychain, as "Chrome Safe Storage". macOS itself
// asks the person before it hands it over, and Vector never sees or asks for their own password. Apple's `security`
// tool does the reading, so it is the program macOS names in that question.
const TOOL = "/usr/bin/security"
const ITEM = ["find-generic-password", "-w", "-s", "Chrome Safe Storage", "-a", "Chrome"]
// Long enough to find and type a Mac password; an unanswered question does not hold the import for good.
const WAIT_MS = 5 * 60 * 1000
// The tool's exit code for an item that does not exist (errSecItemNotFound). Every other one is a no.
const NOT_FOUND = 44

export type RunTool = (
  file: string,
  args: string[],
  done: (failure: { code?: string | number | null } | null, output: string) => void,
) => void

const run: RunTool = (file, args, done) =>
  void execFile(file, args, { encoding: "utf8", env: { HOME: homedir() }, timeout: WAIT_MS, windowsHide: true }, done)

export function chromePassword(tool: RunTool = run) {
  return new Promise<string>((resolve, reject) =>
    tool(TOOL, ITEM, (failure, output) => {
      const password = output.replace(/\n$/, "")
      // The failure itself is dropped: it repeats the command and may hold its output.
      if (failure) return reject(new ImportProblem(failure.code === NOT_FOUND ? "missing" : "refused"))
      if (!password) return reject(new ImportProblem("missing"))
      resolve(password)
    }),
  )
}
