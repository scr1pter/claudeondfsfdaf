import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import type { PermissionRequest } from "@vectordevai/sdk/v2"

/** The terminal actions that ask, under the terminal permission, for a terminal the agent did not open. */
export const TERMINAL_ACTIONS = ["read", "wait", "resize", "rename", "signal", "close"] as const
export type TerminalAction = (typeof TERMINAL_ACTIONS)[number]

/** The signals a signal action sends to a terminal's foreground program. */
const TERMINAL_SIGNALS = ["interrupt", "terminate", "kill"] as const

// The terminal tool asks before it reads, waits on, resizes, renames, signals or closes a terminal the agent did not
// open, and before it types into a terminal. The prompt names the terminal by its title, the signal and the new title,
// and shows the text and keys exactly as they would be sent, so Allow is never given for input the user has not seen.
// The metadata comes from the engine; anything that is not this shape is left out.
export function terminalPermissionScope(request: Pick<PermissionRequest, "permission" | "metadata">) {
  if (request.permission !== "terminal" && request.permission !== "terminal_input") return
  const meta = request.metadata
  const string = (key: string) => {
    const value = meta[key]
    return typeof value === "string" ? value : undefined
  }
  const id = string("id")
  const title = string("title")?.trim()
  const terminal = title && id ? `${title} (${id})` : (title ?? id)
  const action = request.permission === "terminal" ? string("action") : undefined
  const text = request.permission === "terminal_input" ? string("text") : undefined
  const keys =
    request.permission === "terminal_input" && Array.isArray(meta.keys)
      ? meta.keys.filter((key): key is string => typeof key === "string")
      : []
  if (!terminal && text === undefined && keys.length === 0) return
  return {
    terminal,
    action: TERMINAL_ACTIONS.find((item) => item === action),
    signal: action === "signal" ? TERMINAL_SIGNALS.find((item) => item === string("signal")) : undefined,
    rename: action === "rename" ? string("rename")?.trim() || undefined : undefined,
    text,
    enter: text !== undefined && meta.enter === true,
    keys,
  }
}

// With the shell sandbox on, a command whose sandbox could not be applied, and every terminal, asks to run outside it.
// The ask's patterns are only the platform, so the prompt shows the command and the engine's reason instead.
export function unsandboxedPermissionScope(request: Pick<PermissionRequest, "permission" | "metadata">) {
  if (request.permission !== "unsandboxed_shell" && request.permission !== PermissionPolicy.TERMINAL_UNSANDBOXED) return
  const command = typeof request.metadata.command === "string" ? request.metadata.command : undefined
  const reason = typeof request.metadata.reason === "string" ? request.metadata.reason.trim() || undefined : undefined
  if (command === undefined && reason === undefined) return
  return { command, reason }
}

/**
 * What a command ask shows: the whole line as it would run, and the folder where it is not the conversation's own. The
 * ask's patterns are only the parts the permission rules match, so they leave out what comes around them. The engine's
 * reason comes with a command that asks because the conversation used the computer.
 */
export function commandPermissionScope(request: Pick<PermissionRequest, "permission" | "metadata">) {
  if (request.permission !== "bash") return
  const command = typeof request.metadata.command === "string" ? request.metadata.command.trim() : ""
  if (!command) return
  const workdir = typeof request.metadata.workdir === "string" ? request.metadata.workdir : undefined
  const reason = typeof request.metadata.reason === "string" ? request.metadata.reason.trim() || undefined : undefined
  return { command, workdir, reason }
}

/** An ask's patterns as a person reads them: a command once, without the marker that makes the engine ask afresh. */
export function shownPatterns(request: Pick<PermissionRequest, "permission" | "patterns">) {
  return [...new Set(request.patterns.map((item) => PermissionPolicy.commandPattern(request.permission, item)))]
}
