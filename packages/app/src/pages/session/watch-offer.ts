import { createSignal } from "solid-js"

/** The offer to watch a file being written in the editor. The side panel makes it; the redesign draws it on the line
    over the message box, where it covers nothing of the chat. */
export type WatchOffer = {
  /** The session on screen. The panel outlives a switch to another one. */
  page: string
  agent: string
  file: string
  open: () => void
}

const [offer, setOffer] = createSignal<WatchOffer>()

export const watchOffer = offer
export const setWatchOffer = setOffer
