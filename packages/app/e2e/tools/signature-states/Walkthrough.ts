// Walkthrough board states (docs/vector/design/signature/canvas/Walkthrough.dc.html): the quick tour over Chat's
// session view at 1520 x 900. The tour is opened the way a person replays it, from Help, and each stop is reached with
// the tour's own buttons.
import chat from "./Chat"
import type { Action, BoardStates } from "./types"

const help: Action[] = [
  { do: "click", selector: '[data-vector-nav-footer] button[aria-label="Help"]' },
  { do: "wait", selector: '[data-vxs-sidebar-menu="help"]' },
]
const welcome: Action[] = [
  ...help,
  { do: "click", selector: '[data-vxs-sidebar-menu="help"] [data-vxs="menu-item"]' },
  { do: "wait", selector: '[data-vxs-tour="welcome"]' },
]
const stop = (number: number): Action[] => [
  ...welcome,
  ...Array.from({ length: number }, (): Action => ({ do: "click", selector: "[data-vxs-tour] [data-tour-next]" })),
  { do: "wait", selector: `[data-vxs-tour="${number}"]` },
]

const states: BoardStates = {
  board: "Walkthrough",
  viewport: { width: 1520, height: 900 },
  defaults: { step: "welcome" },
  base: chat.base,
  tweaks: {
    step: {
      welcome: { actions: welcome },
      "1": { actions: stop(1) },
      "2": { actions: stop(2) },
      "3": { actions: stop(3) },
      "4": { actions: stop(4) },
      // No overlay: the Help menu is open with "Take the tour" first and hovered.
      replay: { actions: [...help, { do: "hover", selector: '[data-vxs-sidebar-menu="help"] [data-vxs="menu-item"]' }] },
    },
  },
}

export default states
