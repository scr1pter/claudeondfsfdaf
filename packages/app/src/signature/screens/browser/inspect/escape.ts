// Esc leaves pick mode wherever the focus is, and in the note it closes only the note. As in ../escape.ts, this
// listener is on the window before the side panel's own, which would close the panel.

import { isCovered } from "../../../frame/covers"

type Pick = { active(): boolean; leave(): void; note(): boolean; closeNote(): void }

const state: { current?: Pick } = {}
const NOTE = '[data-vxs-part="inspect-note"]'

globalThis.window?.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !state.current?.active()) return
    if (isCovered((surface) => surface.matches(NOTE))) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    if (state.current.note() && event.target instanceof Element && event.target.closest(NOTE))
      return state.current.closeNote()
    state.current.leave()
  },
  { capture: true },
)

export function onPickEscape(pick: Pick) {
  state.current = pick
  return () => {
    if (state.current === pick) state.current = undefined
  }
}
