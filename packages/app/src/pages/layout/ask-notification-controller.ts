import type { Event, PermissionRequest } from "@vectordevai/sdk/v2/client"
import { base64Encode } from "@vectordevai/core/util/encode"
import { isInternalSession } from "../../utils/internal-sessions"
import { rendererNotifies } from "../layout-computer-notify"

type Session = { id: string; title?: string | null; parentID?: string; internal?: string; metadata?: unknown }
type Kind = "permission" | "question"

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

/**
 * The conversation a running helper (subagent) belongs to, or undefined for any other session. The engine marks a
 * running helper's `waiting` for each ask it makes (task/attention.ts), and the helper path (`createHelperPhoneAlerts`,
 * Track B B09) tells the phones of that wait, titled with this conversation. A helper in any other state, or a child
 * session with no lifecycle record, is not one the helper path covers.
 */
export function helperConversation(session: Session) {
  const lifecycle = record(record(session.metadata)?.subagent)
  if (typeof session.parentID !== "string" || !lifecycle || lifecycle.status !== "running") return undefined
  return typeof lifecycle.rootSessionID === "string" ? lifecycle.rootSessionID : session.parentID
}

/** Shared by both visual layouts; only observed asks create alerts, never a re-read of a pending list. */
export function createAskNotificationController(input: {
  resolve(sessionID: string): Promise<Session | undefined>
  /** Whether auto-accept answers the request; it may ask the desktop whether a paired phone started the turn. */
  autoResponds(request: PermissionRequest, directory: string): boolean | Promise<boolean>
  desktopOwns(): boolean
  preferences(): { permissions: boolean; agent: boolean; permissionSound: boolean }
  copy(kind: Kind, session: Session, directory: string): { title: string; description: string }
  notify(title: string, description: string, href: string): unknown
  sound(): unknown
  /** Tells the paired phones a request is waiting on a person (Vector Remote, WP A41); once per alerted ask. */
  phoneAlert?(session: Session): unknown
  viewed(session: Session, directory: string): boolean
  toast(kind: Kind, title: string, description: string, href: string): number
  dismissToast(id: number): void
  now?: () => number
}) {
  const toasts = new Map<string, number>()
  const alerted = new Map<string, number>()
  let closed = false
  const key = (directory: string, sessionID: string) => `${directory}:${sessionID}`
  function dismiss(directory: string, sessionID: string) {
    const sessionKey = key(directory, sessionID)
    const id = toasts.get(sessionKey)
    if (id === undefined) return
    input.dismissToast(id)
    toasts.delete(sessionKey)
    alerted.delete(sessionKey)
  }

  // One phone alert per alerted ask (WP A41). A running helper's ask is told by the helper path, titled with its
  // conversation, so it is not told again here with the helper's own title (Track B B09). That path stays quiet while
  // the conversation is open on this computer, and every phone alert of a root's ask goes whoever is looking; so a
  // helper's ask in an open conversation is told from here, titled with the conversation. A helper whose conversation
  // cannot be read, or is not one the person sees, keeps the alert it always had.
  async function phone(session: Session, directory: string) {
    if (!input.phoneAlert) return
    const root = helperConversation(session)
    if (!root) return input.phoneAlert(session)
    const conversation = await input.resolve(root).catch(() => undefined)
    if (closed) return
    if (!conversation || conversation.parentID || isInternalSession(conversation)) return input.phoneAlert(session)
    if (input.viewed(conversation, directory)) return input.phoneAlert(conversation)
  }

  return {
    dismiss,
    async observe(event: { name: string; details: Event }) {
      if (closed) return
      const detail = event.details
      if (
        detail.type === "permission.replied" ||
        detail.type === "question.replied" ||
        detail.type === "question.rejected"
      ) {
        dismiss(event.name, detail.properties.sessionID)
        return
      }
      if (detail.type !== "permission.asked" && detail.type !== "question.asked") return
      // A request auto-accept answers needs nobody; one in a turn a phone started is left to a person (WP A41).
      if (detail.type === "permission.asked" && (await input.autoResponds(detail.properties, event.name))) return
      if (closed) return
      const session = await input.resolve(detail.properties.sessionID).catch(() => undefined)
      if (closed || !session || isInternalSession(session)) return
      const sessionKey = key(event.name, detail.properties.sessionID)
      const now = (input.now ?? Date.now)()
      if (now - (alerted.get(sessionKey) ?? 0) < 5000) return
      alerted.set(sessionKey, now)
      const kind = detail.type === "permission.asked" ? "permission" : "question"
      const copy = input.copy(kind, session, event.name)
      const href = `/${base64Encode(event.name)}/session/${detail.properties.sessionID}`
      const notifies = rendererNotifies(detail, input.desktopOwns())
      const preferences = input.preferences()
      // The paired phones hear of every ask that alerts here, whoever owns the OS notification or is looking at it.
      void phone(session, event.name)
      if (kind === "permission" && preferences.permissionSound) void input.sound()
      if (notifies && (kind === "permission" ? preferences.permissions : preferences.agent))
        void input.notify(copy.title, copy.description, href)
      if (input.viewed(session, event.name)) return
      // Replacing a toast must not clear the cooldown just established for this new alert.
      const previous = toasts.get(sessionKey)
      if (previous !== undefined) input.dismissToast(previous)
      toasts.set(sessionKey, input.toast(kind, copy.title, copy.description, href))
    },
    close() {
      if (closed) return
      closed = true
      for (const id of toasts.values()) input.dismissToast(id)
      toasts.clear()
      alerted.clear()
    },
  }
}
