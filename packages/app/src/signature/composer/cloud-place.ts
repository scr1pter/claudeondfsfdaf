import { createSignal } from "solid-js"

// Drafts whose "Run on" is the cloud computer. A draft's page is built again when it moves to another repository, so the
// choice is kept beside it, for this window only.
const [drafts, setDrafts] = createSignal<ReadonlySet<string>>(new Set())
// Sessions such a draft has made: their message box opens the form once, with the words it holds.
const sessions = new Set<string>()

export const cloudDraft = (draftID: string | undefined) => !!draftID && drafts().has(draftID)

export const setCloudDraft = (draftID: string, cloud: boolean) =>
  setDrafts((all) => new Set(cloud ? [...all, draftID] : [...all].filter((item) => item !== draftID)))

export const askInCloudSession = (sessionID: string) => void sessions.add(sessionID)

/** True once for a session whose form is still to open. */
export const takeCloudSession = (sessionID: string) => sessions.delete(sessionID)

/** The cloud computer as the "Run on" menu shows it. */
export type CloudPlace = {
  /** /cloud is offered here. */
  shown: () => boolean
  /** Why nothing may go to it now. */
  blocked: () => string | undefined
  chosen: () => boolean
  choose: (cloud: boolean) => void
}
