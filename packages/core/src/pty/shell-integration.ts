export * as ShellIntegration from "./shell-integration"

import { createHash, randomBytes, randomUUID } from "node:crypto"
import { realpathSync } from "node:fs"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { Global } from "../global"
import { Shell } from "../shell"
import BASH from "./shell-integration/bash.txt"
import FISH from "./shell-integration/fish.txt"
import POWERSHELL from "./shell-integration/powershell.txt"
import ZSH from "./shell-integration/zsh.txt"

// Has the shell mark where each command the user runs starts and ends (command-marks.ts reads the marks). The scripts
// live in a folder of Vector's own and reach the shell through its arguments and environment, so no file of the user's
// is read differently or changed.

const FILES = {
  "bash.sh": BASH,
  "vector.fish": FISH,
  "vector.ps1": POWERSHELL,
  "zsh/.zshenv": ZSH,
}
const VERSION = createHash("sha256").update(JSON.stringify(FILES)).digest("hex").slice(0, 16)

export type Launch = {
  readonly args: string[]
  readonly env: Record<string, string>
  /** What this terminal's marks carry. A mark without it, from another program or a remote shell, is not one of ours. */
  readonly nonce: string
}

/**
 * How to start the shell so it marks its commands, or undefined when Vector has no integration for it: it then starts
 * as it always did. `args` are the arguments the shell would get without it.
 */
export const prepare = Effect.fn("ShellIntegration.prepare")(function* (
  shell: string,
  args: string[],
  env: Record<string, string | undefined>,
  directory = path.join(Global.Path.state, "shell-integration"),
) {
  const nonce = randomBytes(16).toString("hex")
  const launch = plan(shell, args, env, path.join(directory, VERSION))
  if (!launch) return undefined
  return yield* Effect.tryPromise(() => install(path.join(directory, VERSION))).pipe(
    Effect.as<Launch>({ args: launch.args, env: { ...launch.env, VECTOR_SHELL_NONCE: nonce }, nonce }),
    Effect.catch((cause) =>
      Effect.logWarning("the terminal starts without shell integration", { shell, cause: String(cause) }).pipe(
        Effect.as(undefined),
      ),
    ),
  )
})

function plan(
  shell: string,
  args: string[],
  env: Record<string, string | undefined>,
  directory: string,
): { args: string[]; env: Record<string, string> } | undefined {
  const name = Shell.name(shell)
  if (name === "bash") {
    // Git Bash reads ENV as a Windows path, and the bash macOS ships ignores ENV in POSIX mode: it would start with no
    // startup files at all.
    if (process.platform === "win32" || (process.platform === "darwin" && real(shell) === "/bin/bash")) return undefined
    const file = path.join(directory, "bash.sh")
    // bash expands ENV as it would a double-quoted word.
    if (/[$`\\"]/.test(file)) return undefined
    return {
      args: ["--posix", ...args],
      env: { ENV: file, ...(env.ENV === undefined ? {} : { VECTOR_SHELL_ENV: env.ENV }) },
    }
  }
  if (name === "zsh")
    return {
      args,
      env: {
        ZDOTDIR: path.join(directory, "zsh"),
        ...(env.ZDOTDIR === undefined ? {} : { VECTOR_SHELL_ZDOTDIR: env.ZDOTDIR }),
      },
    }
  if (name === "fish")
    return { args: [...args, "--init-command", `source ${quoted(path.join(directory, "vector.fish"))}`], env: {} }
  // PowerShell's own script policy decides whether the file may run. Where it may not, the shell starts without it, so
  // the nonce leaves the environment before the file is read.
  if (Shell.ps(shell))
    return {
      args: [
        ...args,
        "-NoExit",
        "-Command",
        `& { $nonce = $env:VECTOR_SHELL_NONCE; Remove-Item Env:VECTOR_SHELL_NONCE; try { . ${Shell.quote(shell, path.join(directory, "vector.ps1"))} $nonce } catch {} }`,
      ],
      env: {},
    }
  return undefined
}

function real(file: string) {
  try {
    return realpathSync(file)
  } catch {
    return file
  }
}

function quoted(value: string) {
  return `'${value.replace(/[\\']/g, (char) => `\\${char}`)}'`
}

// Another Vector may be writing the same files, or a shell reading them, so each is put in place whole.
async function install(directory: string) {
  await Promise.all(
    Object.entries(FILES).map(async ([name, content]) => {
      const file = path.join(directory, name)
      if ((await readFile(file, "utf8").catch(() => undefined)) === content) return
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      const partial = `${file}.${randomUUID()}`
      await writeFile(partial, content, { mode: 0o600 })
      await rename(partial, file)
    }),
  )
}
