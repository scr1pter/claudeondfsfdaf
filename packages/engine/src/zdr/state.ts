export * as ZdrState from "./state"

import path from "path"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import { mergeDeep } from "remeda"
import { Schema } from "effect"
import { ChildEnvironment } from "@vectordevai/core/child-environment"
import { Global } from "@vectordevai/core/global"
import { ROUTE_REFUSALS } from "@vectordevai/core/review/privacy"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"
import { ZdrPolicy } from "@vectordevai/core/zdr/policy"
import { ConfigUserFiles } from "@/config/user-files"
import { isRecord } from "@/util/record"

// Zero data retention's switch for this process: the policy in effect, read from the user's own config files (the
// top-level `zdr` key, ConfigUserFiles) and never from a repository's config, VECTOR_CONFIG_CONTENT or remote org
// config. ZdrPolicy (core zdr/policy.ts) decides what a file states and how a change applies; this module reads the
// files, keeps the confirmed state and answers `current()` synchronously, so the transport (review/route.ts hold) can
// ask it on every model call.
//
// The desktop app and Vector in a terminal read different config folders and keep separate confirmed copies, so each has
// its own setting. A `zdr` block in the `.vector` folder of the user's home, which both read, turns it on in both but
// loosens it in neither (ZdrPolicy.raise): any program the agent runs could have written it.
//
// The confirmed state is the policy the owner last let apply, kept in Vector's state folder
// (zdr-confirmed-<key>.json, one per user config location, as Vector Local's copy is). It is read once, when this
// module loads; after that the copy in memory is the baseline, so an edit to the copy while Vector runs changes
// nothing until the next start. What a change to the files tightens applies at once and is written to the copy. What
// it loosens (turning zero data retention off, adding or widening an agreement, turning web on) waits until the owner
// confirms it: `confirm`, from the app or `vector zdr confirm`, never under the agent marker. `discard` writes the
// confirmed state back into the files instead.
//
// With no `zdr` key and no copy, nothing changes: zero data retention is off, and no copy is written. A file Vector
// cannot read or parse keeps the confirmed state, which with no copy means off, since zero data retention was never on
// here. VECTOR_ZDR only raises it. Children inherit VECTOR_ZDR=1 while it is on (ChildEnvironment), so a nested vector
// keeps it on whatever config it reads.

/** What a web tool a step already holds answers once zero data retention keeps the web off (ZdrState.webOff). */
export const WEB_OFF =
  "Not done: zero data retention keeps the web off in this conversation, so this tool reaches nothing on the web. Nothing left this computer."

/** Why `confirm` refuses under the agent marker, which every untrusted child of Vector carries. */
export const AGENT_REFUSAL = "An agent can't loosen zero data retention. Run this yourself in a terminal."

/**
 * A prompt, command or subtask refused before anything was saved, because zero data retention holds its session and
 * the route rules refuse its model (`code`); `message` says why and what to do (ZdrCopy). The HTTP routes answer 400
 * with kind "ZeroDataRetention".
 */
export class Refused extends Schema.TaggedErrorClass<Refused>()("ZdrRefused", {
  code: Schema.Literals(ROUTE_REFUSALS),
  message: Schema.String,
}) {}

/**
 * The session metadata key a session gets the first time it sends while zero data retention is on, `{ since }`. Its
 * children and forks carry it too. A session that has it stays held after zero data retention is turned off (sticky).
 */
export const METADATA = ReviewSessionAdmission.ZDR_STICKY_METADATA

/** Whether a session's metadata marks it as one that has sent under zero data retention. Any value counts. */
export function sticky(metadata: Readonly<Record<string, unknown>> | undefined) {
  return metadata !== undefined && Object.hasOwn(metadata, METADATA) && metadata[METADATA] !== undefined
}

const state: {
  /** The policy the owner last let apply, with what has tightened it since. Undefined while nothing was confirmed. */
  confirmed: ZdrPolicy.Info | undefined
  /** What the user's config files state, as last read. */
  file: ZdrPolicy.File
  problems: readonly string[]
  unreadable: readonly string[]
  /** The confirmed copy's text, as this process last read or wrote it. */
  saved: string | undefined
  /** The policy in effect as listeners last heard it, as JSON. */
  heard: string | undefined
  /** What waits for the owner and what Vector could not read or use, as held listeners last heard them, as JSON. */
  heardHeld: string | undefined
  readonly listeners: Set<(policy: ZdrPolicy.Info) => void>
  readonly heldListeners: Set<() => void>
} = {
  confirmed: undefined,
  file: ZdrPolicy.OFF,
  problems: [],
  unreadable: [],
  saved: undefined,
  heard: undefined,
  heardHeld: undefined,
  listeners: new Set(),
  heldListeners: new Set(),
}

// Unbounded, so none is ever dropped: each is one session ID.
const stuck = new Set<string>()
/**
 * The sessions that have sent under zero data retention for this computer (stick), whatever is on now, held for the
 * life of the process.
 */
export const started: ReadonlySet<string> = stuck

/** The zero data retention policy in effect for this process. Nothing else may be read for its settings. */
export function current(): ZdrPolicy.Info {
  return ZdrPolicy.effective(state.confirmed, state.file, process.env)
}

/**
 * Holds a session that has sent under zero data retention (its METADATA mark) to it for the rest of this process,
 * whether or not it stays on: ReviewRoutes.hold decides its calls under privacy "zdr" with the agreements in effect,
 * ReviewRoutes.turn sends them on the AI SDK runtime only, and webOff keeps the web from it. prompt.ts registers it from
 * the session's mark before anything runs in it, so a restart does not drop it.
 */
export function stick(sessionID: string) {
  stuck.add(sessionID)
}

/**
 * Whether zero data retention for this computer holds what is sent: read live on every call, so an SDK or an instance
 * built before it was turned on is held too. With a session, also whether that session has sent under it (stick), which
 * stays held once it is turned off.
 */
export function held(sessionID?: string) {
  return current().enabled || (sessionID !== undefined && started.has(sessionID))
}

/**
 * Whether zero data retention holds and the owner has not let the agent use the web: the agent is then offered no tool
 * that reaches the web or a service that is not a model (tool/registry.ts, ResearchRun.withheld), and has no remote MCP
 * server (mcp/index.ts). What runs for a session names it: its transcript was kept from the web, so turning zero data
 * retention off does not hand it back. Without one, what the whole engine does, such as starting a server.
 */
export function webOff(sessionID?: string) {
  return held(sessionID) && !current().web
}

/**
 * Reads the user's config files again and applies them, except what would loosen the policy: that waits for
 * `confirm`. The config watcher calls this, and so should anything that has just written the user's config.
 */
export function refresh() {
  const read = readFiles()
  const tightened = ZdrPolicy.tighten(state.confirmed, read.file)
  if (tightened) {
    state.confirmed = tightened
    save(tightened)
  }
  state.file = read.file
  state.problems = read.problems
  state.unreadable = read.unreadable
  const policy = current()
  ChildEnvironment.inheritZdr(policy.enabled)
  ReviewSessionAdmission.holdEverySession(policy.enabled)
  const heard = JSON.stringify(policy)
  const changed = state.heard !== undefined && heard !== state.heard
  state.heard = heard
  // A loosening edit leaves the policy in effect as it was and only adds to what is held, so it is heard apart.
  const heardHeld = JSON.stringify({
    held: ZdrPolicy.loosening(state.confirmed, state.file),
    unreadable: read.unreadable,
    problems: read.problems,
  })
  const heldChanged = state.heardHeld !== undefined && heardHeld !== state.heardHeld
  state.heardHeld = heardHeld
  if (changed) state.listeners.forEach((listener) => listener(policy))
  if (heldChanged && !changed) state.heldListeners.forEach((listener) => listener())
  return policy
}

/**
 * The policy in effect, what the files would change that waits for the owner (ZdrPolicy.loosening), what in the files
 * Vector could not read, and the files it could not read at all, which keep the confirmed state.
 */
export function status() {
  const policy = current()
  return {
    policy,
    held: ZdrPolicy.loosening(state.confirmed, state.file),
    problems: state.problems,
    unreadable: state.unreadable,
    /** On because VECTOR_ZDR raises it, while the confirmed state and the files alone would have it off. */
    forced: policy.enabled && !ZdrPolicy.effective(state.confirmed, state.file, {}).enabled,
  }
}

/**
 * Writes a change to the settings in effect into the user's config files: the owner's own change, from the app or a
 * terminal. `update` says what changes from the settings in effect (VECTOR_ZDR aside), as the files read now, so a
 * change the files hold is never part of it. The same update applies to what the files state, so a change waiting
 * there stays written and still waits, unless the update itself replaces it. What it tightens applies at once. What it
 * loosens (turning zero data retention off, adding or widening an agreement, turning web on) is written only with
 * `confirm`, which an owner's app sends only after asking, and then applies as written; without it, nothing is written
 * and the result lists what it would loosen. Refused under the agent marker when it loosens, and while a file cannot be
 * read or parsed, which it must not write over.
 */
export function change(
  update: (base: ZdrPolicy.Info) => Partial<ZdrPolicy.Info>,
  confirm = false,
):
  | { readonly refused: string; readonly code: "agent" | "unreadable" }
  | { readonly confirm: readonly string[] }
  | { readonly policy: ZdrPolicy.Info } {
  const read = readFiles()
  if (read.unreadable.length > 0 || read.file === ZdrPolicy.UNREADABLE)
    return { refused: unreadableMessage(read.unreadable), code: "unreadable" }
  const base = ZdrPolicy.effective(state.confirmed, read.file, {})
  const next: ZdrPolicy.Info = { ...base, ...update(base) }
  const loosens = ZdrPolicy.loosening(base, next)
  if (loosens.length > 0 && !confirm) return { confirm: loosens }
  if (loosens.length > 0 && agentMarked()) return { refused: AGENT_REFUSAL, code: "agent" }
  const written: ZdrPolicy.Info = { ...read.file, ...update(read.file) }
  if (JSON.stringify(written) !== JSON.stringify(read.file)) writeBlock(written)
  // Confirmed only once the files say it, so a write that fails confirms nothing.
  if (loosens.length > 0) {
    state.confirmed = next
    save(next)
  }
  return { policy: refresh() }
}

/**
 * Lets the held change apply: the files, as last read, become the confirmed state. Only the owner's own answer may
 * lead here, from the app's dialog or a terminal, never the agent: under the agent marker it refuses and changes
 * nothing. A file Vector could not read states nothing, so the confirmed state stays.
 */
export function confirm(): { readonly refused: string } | { readonly policy: ZdrPolicy.Info } {
  if (agentMarked()) return { refused: AGENT_REFUSAL }
  if (state.file !== ZdrPolicy.UNREADABLE) {
    state.confirmed = state.file
    save(state.file)
  }
  return { policy: refresh() }
}

/**
 * Drops the held change: writes the confirmed state back as the `zdr` block of each user config file that has one,
 * or of the global config file when none has, so the files state the policy in effect. Refused while a file cannot be
 * read or parsed, which it must not write over.
 */
export function discard(): { readonly refused: string } | { readonly policy: ZdrPolicy.Info } {
  const read = readFiles()
  if (read.unreadable.length > 0) return { refused: unreadableMessage(read.unreadable) }
  // Nothing is held: the files already state the policy in effect, or a stricter one, so they stay as they are.
  if (ZdrPolicy.loosening(state.confirmed, read.file).length === 0) return { policy: refresh() }
  // As the files are now: one just made stricter, which nothing has applied yet, stays so.
  writeBlock(ZdrPolicy.effective(state.confirmed, read.file, {}))
  return { policy: refresh() }
}

/** Hears each change to the policy in effect. */
export function subscribe(listener: (policy: ZdrPolicy.Info) => void) {
  state.listeners.add(listener)
  return () => {
    state.listeners.delete(listener)
  }
}

/**
 * Hears each change to what waits for the owner (`status().held`) or to what Vector could not read or use, when the
 * policy in effect stays as it was: nothing applies, but the app's settings and the terminal UI's badge show it.
 */
export function subscribeHeld(listener: () => void) {
  state.heldListeners.add(listener)
  return () => {
    state.heldListeners.delete(listener)
  }
}

/** Where the confirmed state is kept between runs, one file per user config location. */
export function confirmedFile() {
  return path.join(Global.Path.state, `zdr-confirmed-${ConfigUserFiles.key()}.json`)
}

// What the user's own config files state, made stricter by what their home's `.vector` folder adds. An own file Vector
// cannot read or parse makes the whole of them unreadable: it might say anything.
function readFiles(): { file: ZdrPolicy.File; problems: readonly string[]; unreadable: readonly string[] } {
  const files = ConfigUserFiles.files()
  const own = readOwn(files.user)
  // While the user's own files cannot be read, the confirmed state stands in for them.
  const start = own.file === ZdrPolicy.UNREADABLE ? (state.confirmed ?? ZdrPolicy.OFF) : own.file
  const raised = files.shared.reduce(
    (so, file) => {
      const value = readFile(file)
      if (!isRecord(value))
        return {
          ...so,
          problems: [...so.problems, `Vector can't read ${file}, so it doesn't use a "zdr" block in it.`],
        }
      const next = ZdrPolicy.raise(so.policy, value.zdr, file)
      return { policy: next.policy, problems: [...so.problems, ...next.problems] }
    },
    { policy: start, problems: own.problems },
  )
  return {
    file:
      own.file === ZdrPolicy.UNREADABLE && ZdrPolicy.tighten(start, raised.policy) === undefined
        ? own.file
        : raised.policy,
    problems: raised.problems,
    unreadable: own.unreadable,
  }
}

function readOwn(files: readonly string[]): ReturnType<typeof readFiles> {
  const read = files.map((file) => ({ file, value: readFile(file) }))
  const unreadable = read.filter((item) => !isRecord(item.value)).map((item) => item.file)
  if (unreadable.length > 0) return { file: ZdrPolicy.UNREADABLE, problems: [], unreadable }
  const raw = read
    .flatMap((item) => (isRecord(item.value) && Object.hasOwn(item.value, "zdr") ? [item.value.zdr] : []))
    .reduce<unknown>(
      (merged, value) => (isRecord(merged) && isRecord(value) ? mergeDeep(merged, value) : value),
      undefined,
    )
  const result = ZdrPolicy.read(raw)
  return { file: result.policy, problems: result.problems, unreadable: [] }
}

// The confirmed copy, read when this module loads. A copy that exists but cannot be read or parsed was written while
// zero data retention was confirmed at some point, so it reads as on with no agreements.
function readConfirmed() {
  const text = readText(confirmedFile())
  if (text === undefined) return undefined
  state.saved = text ?? undefined
  const value = text === null ? undefined : parseText(text)
  return ZdrPolicy.read(isRecord(value) && isRecord(value.zdr) ? value.zdr : null).policy
}

function save(policy: ZdrPolicy.Info) {
  const text = JSON.stringify({ zdr: policy }, null, 2)
  // A process under the agent marker never writes the copy a later start reads: the user's config it read may be the
  // agent's.
  if (agentMarked() || text === state.saved) return
  const file = confirmedFile()
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  // Best effort: a copy that cannot be written only means the next start compares with an older state, or none.
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(temporary, text, { mode: 0o600 })
    renameSync(temporary, file)
    state.saved = text
  } catch {
    return
  }
}

// Writes `block` as the `zdr` block of each user config file that has one, or of the global config file when none
// has, so the merged files state it. A block in the home's `.vector` folder would undo the owner's own change where it
// is stricter, so that part of it goes.
function writeBlock(block: ZdrPolicy.Info) {
  const files = ConfigUserFiles.files()
  const holding = files.user.filter((file) => {
    const value = readFile(file)
    return isRecord(value) && Object.hasOwn(value, "zdr")
  })
  const targets = holding.length > 0 ? holding : [globalFile()]
  targets.forEach((file) => edit(file, ["zdr"], block))
  files.shared.forEach((file) => {
    const value = readFile(file)
    if (!isRecord(value)) return
    if (!block.enabled && ZdrPolicy.read(value.zdr).policy.enabled)
      edit(file, isRecord(value.zdr) ? ["zdr", "enabled"] : ["zdr"], isRecord(value.zdr) ? false : { enabled: false })
    if (block.web && ZdrPolicy.keepsWebOff(value.zdr)) edit(file, ["zdr", "web"], undefined)
  })
}

// Sets a key of a config file, or takes it out when `value` is undefined, leaving the rest of the file as written.
function edit(file: string, key: string[], value: unknown) {
  const text = readText(file) || "{}"
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(
    file,
    applyEdits(text, modify(text, key, value, { formattingOptions: { insertSpaces: true, tabSize: 2 } })),
  )
}

function unreadableMessage(files: readonly string[]) {
  return `Vector can't read ${files.join(", ")}. Fix it first, then try again.`
}

// The global config file the config service writes: the first of these that exists, or a new vector.jsonc.
function globalFile() {
  const candidates = ["vector.jsonc", "vector.json", "config.json"].map((file) => path.join(Global.Path.config, file))
  return candidates.find((file) => existsSync(file)) ?? candidates[0]
}

// A config file's value: an empty object when there is no file or it is blank, and undefined when Vector cannot
// read or parse it.
function readFile(file: string): unknown {
  const text = readText(file)
  if (text === null) return undefined
  return text?.trim() ? parseText(text) : {}
}

// JSONC text, undefined when it does not parse.
function parseText(text: string): unknown {
  const errors: ParseError[] = []
  const value: unknown = parse(text, errors, { allowTrailingComma: true })
  return errors.length > 0 ? undefined : value
}

// A file's text, undefined when it does not exist, or null when the file system refuses to read it.
function readText(file: string) {
  if (!existsSync(file)) return undefined
  try {
    return readFileSync(file, "utf8")
  } catch {
    return null
  }
}

/**
 * Whether this process runs under the agent marker, which every untrusted child of a process that runs agents carries,
 * whatever its value: it cannot loosen zero data retention (`change`, `confirm`), and `vector zdr` refuses before
 * asking.
 */
export function agentMarked() {
  return process.env[ChildEnvironment.AGENT_MARKER] !== undefined
}

state.confirmed = readConfirmed()
refresh()
