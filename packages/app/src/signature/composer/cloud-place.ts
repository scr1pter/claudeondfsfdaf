import { createSignal } from "solid-js"

// Drafts whose "Run on" is the cloud computer. A draft's page is built again when it moves to another repository, so the
// choice is kept beside it, for this window only.
const [drafts, setDrafts] = createSignal<ReadonlySet<string>>(new Set())
// Sessions such a draft has made whose form is still to open: until it has, or was refused, nothing goes out there.
const [sessions, setSessions] = createSignal<ReadonlySet<string>>(new Set())

export const cloudDraft = (draftID: string | undefined) => !!draftID && drafts().has(draftID)

export const setCloudDraft = (draftID: string, cloud: boolean) =>
  setDrafts((all) => new Set(cloud ? [...all, draftID] : [...all].filter((item) => item !== draftID)))

export const cloudSession = (sessionID: string | undefined) => !!sessionID && sessions().has(sessionID)

export const setCloudSession = (sessionID: string, waits: boolean) =>
  setSessions((all) => new Set(waits ? [...all, sessionID] : [...all].filter((item) => item !== sessionID)))

/** The cloud computer as the "Run on" menu shows it. */
export type CloudPlace = {
  /** /cloud is offered here. */
  shown: () => boolean
  /** Why nothing may go to it now. */
  blocked: () => string | undefined
  /** Until the person picks this computer again, also while nothing may go there: then Send says why. */
  chosen: () => boolean
  /** A run this conversation started is going on there. Its messages still go where they went. */
  running: () => boolean
  choose: (cloud: boolean) => void
}
