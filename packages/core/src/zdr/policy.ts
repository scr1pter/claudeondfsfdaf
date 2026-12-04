export * as ZdrPolicy from "./policy"

import { readZdrAttestation } from "../review/privacy"
import type { ZdrAttestation } from "../review/types"

// Zero data retention's switch as the user config states it (the top-level `zdr` key), and how a change to it applies.
// Pure and browser-safe. ZdrState (engine zdr/state.ts) reads the file and keeps the confirmed state, the policy the
// owner last let apply, in Vector's state folder.
//
// - read: a `zdr` value, fail-closed. No key at all is off, so nothing changes for anyone who never turned it on; a
//   block is on unless `enabled` is exactly false, web is off unless `web` is exactly true, and an agreement applies
//   only when readZdrAttestation reads it and it says when it was added (`attestedAt`).
// - effective: the policy in effect, the stricter of the confirmed state and the file: on if either is on (or
//   VECTOR_ZDR raises it), only the agreements both list, entry for entry, and web only if both allow it. A file Vector
//   cannot read or parse keeps the confirmed state; with none confirmed, zero data retention was never on here, so it
//   is off.
// - tighten: what applies at once and is recorded as the new confirmed state.
// - loosening: what waits for the owner (turning it off, adding or widening an agreement, turning web on), in the
//   words the held-change banner and `vector zdr status` list.

export type Info = {
  readonly enabled: boolean
  readonly web: boolean
  readonly attested: readonly ZdrAttestation[]
}

/** What a config file with no `zdr` key states, and the confirmed state before the owner has confirmed anything. */
export const OFF: Info = Object.freeze({ enabled: false, web: false, attested: Object.freeze([]) })

/** A user config file Vector could not read or parse, in place of the policy it states. */
export const UNREADABLE = "unreadable"
export type File = Info | typeof UNREADABLE

export type Env = Readonly<Record<string, string | undefined>>

const KEYS: readonly string[] = ["enabled", "web", "attested"]

/**
 * The policy a `zdr` value states, and what in it Vector could not read, as sentences. `raw` is the key's value in the
 * user config file, undefined when the key is absent. Only the block's own keys are read; an unknown one is ignored.
 * A problem names a bad agreement by its place and `id` alone, never its project, which can be an account ID.
 */
export function read(raw: unknown): { readonly policy: Info; readonly problems: readonly string[] } {
  if (raw === undefined) return { policy: OFF, problems: [] }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return {
      policy: { enabled: true, web: false, attested: [] },
      problems: ['"zdr" isn\'t an object, so zero data retention is on, with no agreements.'],
    }
  const fields = raw as Record<string, unknown>
  const own = (key: string) => (Object.hasOwn(fields, key) ? fields[key] : undefined)
  const enabled = own("enabled")
  const web = own("web")
  const attested = readAttested(own("attested"))
  return {
    policy: { enabled: enabled !== false, web: web === true, attested: attested.entries },
    problems: [
      ...Object.keys(fields)
        .filter((key) => fields[key] !== undefined && !KEYS.includes(key))
        .map((key) => `"zdr" has the unknown key ${JSON.stringify(key)}, which Vector ignores.`),
      ...(enabled === undefined ? ['"zdr" has no "enabled", so zero data retention is on.'] : []),
      ...(enabled === undefined || typeof enabled === "boolean"
        ? []
        : ['"zdr.enabled" isn\'t true or false, so zero data retention is on.']),
      ...(web === undefined || typeof web === "boolean"
        ? []
        : ['"zdr.web" isn\'t true or false, so web access is off.']),
      ...attested.problems,
    ],
  }
}

/**
 * The policy in effect: the stricter of `confirmed` (undefined when the owner has confirmed nothing on this computer)
 * and `file`, raised to on by VECTOR_ZDR. Nothing in the environment turns it off, adds an agreement or turns web on.
 */
export function effective(confirmed: Info | undefined, file: File, env: Env): Info {
  const kept = stricter(confirmed, file)
  return raised(env) ? { ...kept, enabled: true } : kept
}

/**
 * The new confirmed state once what `file` tightens applies, or undefined when it tightens nothing, so there is
 * nothing to record. VECTOR_ZDR is never recorded: it raises the process it is set for, not later ones.
 */
export function tighten(confirmed: Info | undefined, file: File): Info | undefined {
  const base = confirmed ?? OFF
  const next = stricter(confirmed, file)
  // next.attested keeps base's entries in order, so the same count means the same list.
  return next.enabled === base.enabled && next.web === base.web && next.attested.length === base.attested.length
    ? undefined
    : next
}

/**
 * What `file` loosens compared with the confirmed state, which waits until the owner confirms it, such as "Turn off
 * zero data retention" or "Add agreement with Anthropic". Each is listed, a turn-off included, since confirming takes
 * the whole file: an agreement added while it is off would otherwise apply, unlisted, once it is turned on again.
 */
export function loosening(confirmed: Info | undefined, file: File): string[] {
  if (file === UNREADABLE) return []
  const base = confirmed ?? OFF
  const kept = new Set(base.attested.map(entryKey))
  return [
    ...new Set([
      ...(base.enabled && !file.enabled ? ["Turn off zero data retention"] : []),
      ...file.attested.filter((entry) => !kept.has(entryKey(entry))).map(added),
      ...(file.web && !base.web ? ["Let the agent use the web"] : []),
    ]),
  ]
}

// The stricter of the confirmed state and the file, setting by setting. A file Vector cannot read states the
// confirmed state, and nothing confirmed is off.
function stricter(confirmed: Info | undefined, file: File): Info {
  const base = confirmed ?? OFF
  const stated = file === UNREADABLE ? base : file
  const listed = new Set(stated.attested.map(entryKey))
  return {
    enabled: base.enabled || stated.enabled,
    web: base.web && stated.web,
    attested: base.attested.filter((entry) => listed.has(entryKey(entry))),
  }
}

// VECTOR_ZDR can only raise: set to anything but blank, "0" or "false", it turns zero data retention on.
function raised(env: Env) {
  const value = env.VECTOR_ZDR?.trim().toLowerCase()
  return value !== undefined && value !== "" && value !== "0" && value !== "false"
}

function readAttested(value: unknown): { entries: ZdrAttestation[]; problems: string[] } {
  if (value === undefined) return { entries: [], problems: [] }
  if (!Array.isArray(value))
    return { entries: [], problems: ['"zdr.attested" isn\'t a list, so no agreement applies.'] }
  const read = value.map((item, index) => readAgreement(item, index))
  const entries = read.flatMap((item) => ("attestation" in item ? [item.attestation] : []))
  return {
    // An agreement listed twice is kept once.
    entries: entries.filter((entry, at) => entries.findIndex((other) => entryKey(other) === entryKey(entry)) === at),
    problems: read.flatMap((item) => ("problem" in item ? [item.problem] : [])),
  }
}

// One `attested` entry: an attestation object, which must also say when it was added.
function readAgreement(item: unknown, index: number): { attestation: ZdrAttestation } | { problem: string } {
  const read = readZdrAttestation(item)
  const id = "attestation" in read ? read.attestation.id : read.id
  const subject = `Agreement ${index + 1}${id === undefined ? "" : ` (${JSON.stringify(id)})`} in "zdr.attested"`
  if (!("attestation" in read)) return { problem: `${subject} ${read.problem}, so it doesn't apply.` }
  if (read.attestation.attestedAt === undefined)
    return {
      problem: `${subject} has no "attestedAt", the day the agreement was added, such as "2026-12-04", so it doesn't apply.`,
    }
  return read
}

// An agreement as a whole, whatever order its keys were written in: any change to it makes a different one.
function entryKey(entry: ZdrAttestation) {
  return JSON.stringify([
    entry.id,
    entry.operator,
    entry.project ?? null,
    entry.region ?? null,
    entry.extendedCache ?? null,
    entry.verify ?? null,
    entry.attestedAt ?? null,
  ])
}

// The held change an agreement makes, named by who processes the data and what it covers. The `id` is what the
// agreement admits, so it is shown whenever the operator's name is not the same word: an operator alone could name
// any company.
function added(entry: ZdrAttestation) {
  const details = [
    ...(entry.id.toLowerCase() === entry.operator.toLowerCase() ? [] : [entry.id]),
    ...(entry.project === undefined ? [] : [`project ${entry.project}`]),
    ...(entry.region === undefined ? [] : [`${entry.region.toUpperCase()} region`]),
    ...(entry.extendedCache ? ["covers the 24-hour prompt cache"] : []),
  ]
  return `Add agreement with ${entry.operator}${details.length ? ` (${details.join(", ")})` : ""}`
}
