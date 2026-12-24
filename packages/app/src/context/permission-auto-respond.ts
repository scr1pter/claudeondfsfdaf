import { base64Encode } from "@vectordevai/core/util/encode"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { canAutoAcceptPermission } from "./permission-policy"

export function acceptKey(sessionID: string, directory?: string) {
  if (!directory) return sessionID
  return `${base64Encode(directory)}/${sessionID}`
}

export function directoryAcceptKey(directory: string) {
  return `${base64Encode(directory)}/*`
}

function accepted(autoAccept: Record<string, boolean>, sessionID: string, directory?: string) {
  const key = acceptKey(sessionID, directory)
  const directoryKey = directory ? directoryAcceptKey(directory) : undefined
  return autoAccept[key] ?? autoAccept[sessionID] ?? (directoryKey ? autoAccept[directoryKey] : undefined)
}

export function isDirectoryAutoAccepting(autoAccept: Record<string, boolean>, directory: string) {
  const key = directoryAcceptKey(directory)
  return autoAccept[key] ?? false
}

/** The session and every session above it, nearest first: the ones whose auto-accept setting applies. */
export function sessionLineage(session: { id: string; parentID?: string }[], sessionID: string) {
  const parent = session.reduce((acc, item) => {
    if (item.parentID) acc.set(item.id, item.parentID)
    return acc
  }, new Map<string, string>())
  const seen = new Set([sessionID])
  const ids = [sessionID]

  for (const id of ids) {
    const parentID = parent.get(id)
    if (!parentID || seen.has(parentID)) continue
    seen.add(parentID)
    ids.push(parentID)
  }

  return ids
}

/**
 * Whether auto-accept answers a request. The mode the engine holds for the conversation decides, where it holds one: in
 * Manual no older setting of this window answers for the person.
 */
export function autoRespondsPermission(
  autoAccept: Record<string, boolean>,
  session: (PermissionMode.Node & { id: string; parentID?: string })[],
  permission: { sessionID: string; permission?: string; always?: string[]; patterns?: string[] },
  directory?: string,
  /** A session set to ask also asks for its subagents where the folder's setting would not (Signature). */
  asksBelow = false,
) {
  if (!canAutoAcceptPermission(permission.permission, permission.always, permission.patterns)) return false
  const lineage = sessionLineage(session, permission.sessionID)
  const mark = PermissionMode.of(lineage.flatMap((id) => session.find((item) => item.id === id) ?? []))
  if (mark) return mark.mode === "full"
  const nearest = (values: (boolean | undefined)[]) => values.find((item): item is boolean => item !== undefined)
  // It only ever asks more: a session set to ask covers the agents under it.
  if (asksBelow && nearest(lineage.map((id) => autoAccept[acceptKey(id, directory)] ?? autoAccept[id])) === false)
    return false
  const value = nearest(lineage.map((id) => accepted(autoAccept, id, directory)))
  return value ?? false
}

/**
 * The phone-started review a Connect ask may belong to: its run, the session asked and the directory. The desktop holds
 * a detached review's asks by this exact identity after the turn that started it is over; other asks name none.
 */
export function phoneReviewAsk(
  permission: { sessionID: string; permission?: string; metadata?: Record<string, unknown> },
  directory?: string,
) {
  const runID = permission.metadata?.runID
  if (!directory || typeof runID !== "string") return
  if (permission.permission !== "connect" && permission.permission !== "connect_model") return
  return { runID, sessionID: permission.sessionID, directory }
}

/**
 * Whether a turn a paired phone started leaves auto-accept free to answer (Vector Remote, WP A41, S6): a turn started
 * from the phone is never auto-approved, so a request in it, or in a subagent under it, waits for a person on the phone
 * or here. `isPhoneTurn` is the desktop's check (absent outside the desktop app, where no phone can start a turn); a
 * check that fails counts as a phone's turn.
 */
export async function phoneTurnAllows(
  isPhoneTurn: ((sessionIDs: string[]) => Promise<boolean>) | undefined,
  lineage: string[],
) {
  if (!isPhoneTurn) return true
  return isPhoneTurn(lineage).then(
    (started) => started === false,
    () => false,
  )
}
