export * as PermissionMode from "./permission-mode"

import { Schema } from "effect"

/**
 * The mode of the message box a conversation runs in, as the engine keeps it in the session's metadata. "manual" asks
 * before every change to a file and every command; "full" is Full access. A session with no mark, its own or one above
 * it, never had a person at a message box: its rules alone decide, as they always did.
 */
export const KEY = "vector.mode"

export const Mode = Schema.Literals(["manual", "full"])
export type Mode = typeof Mode.Type

/**
 * `by` of a conversation that was started in Manual with nobody's key, as this computer does for a paired phone. The
 * first window that says a mode takes it over. No key's SHA-256 can be this, and it stands only beside "manual".
 */
export const STARTED = "started"

/**
 * `by` is the SHA-256 of the key of the window that set the mode: only that window can loosen Manual. Full access is
 * always some window's choice, so one that names no window cannot be read.
 */
const Mark = Schema.Struct({ mode: Mode, by: Schema.String }).check(
  Schema.makeFilter((mark) => mark.mode === "manual" || (mark.by !== "" && mark.by !== STARTED), {
    expected: "Full access set by a window",
  }),
)
export type Mark = typeof Mark.Type

/** A mark nobody can read is Manual, and nobody's to loosen. */
export const LOCKED: Mark = { mode: "manual", by: "" }

const decode = Schema.decodeUnknownOption(Mark)

export type Node = {
  readonly metadata?: Readonly<Record<string, unknown>> | null
  readonly internal?: string | null
}

export function read(node: Node | undefined): Mark | undefined {
  const value = node?.metadata?.[KEY]
  if (value === undefined) return undefined
  const mark = decode(value)
  return mark._tag === "Some" ? mark.value : LOCKED
}

/** Whether a session is one of Vector's own runs, which takes no mode from the conversation above it. */
export function separate(node: Node) {
  return (node.internal ?? undefined) !== undefined
}

/**
 * The mode of a session, from itself and the sessions above it, nearest first. The highest mark counts: the mode is
 * chosen for a whole conversation, so the latest choice reaches a helper that has a mark of its own too.
 */
export function of(lineage: readonly Node[]) {
  const end = lineage.findIndex(separate)
  return (end === -1 ? lineage : lineage.slice(0, end + 1)).map(read).findLast((mark) => mark !== undefined)
}
