// A picture pressed in the chat, on its way to the browser's own screenshots: the press may have opened the panel, which
// takes it once it is drawn. One that nobody takes in time is dropped, so none opens long after its press.
import { createSignal } from "solid-js"
import { LINK_WAITS } from "./link-queue"

const [shot, setShot] = createSignal<{ key: string; id: string; until: number }>()

/** `id` is the step's. */
export const addShot = (key: string, id: string) => void setShot({ key, id, until: Date.now() + LINK_WAITS })

export function takeShot(key: string) {
  const now = shot()
  if (now?.key !== key) return
  setShot(undefined)
  return Date.now() < now.until ? now.id : undefined
}
