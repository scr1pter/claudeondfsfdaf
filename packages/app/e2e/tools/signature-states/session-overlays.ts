// The SessionTools board's `overlay` states (U35): the find bar, the status popover and the session dialogs. SessionTools.ts
// spreads them into its `overlay` tweak. Each is compared inside its own rectangle (`regions`): what is behind it, the
// editor on this board, belongs to other units.

import { KNOWN, OLD_LINKS } from "../signature-scenarios/session-dialogs"
import type { Action, StatePatch } from "./types"

const scenario = "session-dialogs"
const trigger = '[data-vxs-part="session-menu-trigger"]'
const pick = (row: string): Action[] => [
  { do: "click", selector: trigger },
  { do: "click", selector: `[role="menuitem"]:has-text("${row}")` },
]
/** The pointer and the focus rest where the board draws neither: on the dialog's title. */
const settle: Action = { do: "click", selector: "[data-vxs-session-dialog] :is(h1, h2)" }
const MESSAGE = `Warn on stale review evidence\n\n${KNOWN}`

export const overlays: Record<string, StatePatch> = {
  none: {},
  // The bar opens over the transcript with the board's search typed in.
  find: {
    scenario,
    actions: [
      { do: "press", key: "Meta+f" },
      { do: "type", selector: "[data-vxs-find] input", text: "evidence" },
      { do: "click", selector: '[data-vxs-part="header-title"]' },
    ],
    masks: [
      [1204, 84],
      [1494, 84],
      [1204, 110],
      [1494, 110],
    ].map(([x, y]) => ({ x: x!, y: y!, width: 10, height: 10, note: "what shows behind the bar's round corners" })),
  },
  status: {
    scenario,
    actions: [
      { do: "click", selector: '[data-vxs-part="header-status"]' },
      { do: "wait", selector: '[data-vxs-status-popover]' },
    ],
  },
  share: {
    scenario,
    actions: [...pick("Share publicly…"), { do: "wait", selector: '[data-vxs-session-dialog="share"][data-ready]' }, settle],
  },
  fork: {
    scenario,
    actions: [
      ...pick("Fork…"),
      { do: "click", selector: '[data-vxs-session-dialog="fork"] [role="radio"]:nth-of-type(2)' },
      settle,
    ],
  },
  push: {
    scenario,
    scenarioOptions: { github: { state: "repos" }, repeats: [KNOWN] },
    actions: [
      ...pick("Push to GitHub…"),
      { do: "click", selector: '[data-vxs-session-dialog="push"] [role="radio"]:has-text("you/vector")' },
      { do: "type", selector: '[data-vxs-session-dialog="push"] textarea', text: MESSAGE },
      settle,
    ],
  },
  "push-new": {
    scenario,
    scenarioOptions: { github: { state: "empty" }, repeats: [KNOWN] },
    actions: [
      ...pick("Push to GitHub…"),
      { do: "click", selector: '[data-vxs-session-dialog="push"] [role="radio"]:has-text("Create new repository")' },
      { do: "type", selector: '[data-vxs-session-dialog="push"] textarea', text: MESSAGE },
      settle,
    ],
  },
  // The board opens on the second step: the links an earlier release shared.
  delete: {
    scenario,
    scenarioOptions: { oldLinks: OLD_LINKS },
    actions: [
      ...pick("Delete…"),
      { do: "click", selector: '[data-vxs-session-dialog="delete"] [data-kind="danger"]' },
      { do: "wait", selector: '[data-vxs-session-dialog="delete"] [data-part="links"]' },
      settle,
    ],
  },
  // Another conversation holds the computer, as on the board; its card is in this conversation's Tasks pane.
  watch: {
    scenario,
    scenarioOptions: { hands: "working" },
    actions: [
      { do: "click", selector: '[data-vxs-tool="tasks"]' },
      { do: "click", selector: 'button:has-text("Watch")' },
      settle,
    ],
    masks: [{ x: 430, y: 222, width: 160, height: 100, note: "the computer's screenshot, which is the scenario's" }],
  },
}

/** Each state's own rectangle in the 1520 x 900 window (x,y,width,height), for signature-run's `--region`. */
export const regions = {
  find: "1204,84,300,36",
  status: "797,40,300,139",
  share: "500,290,520,321",
  fork: "500,290,520,321",
  push: "500,187,520,527",
  "push-new": "500,139,520,622",
  delete: "540,330,440,241",
  watch: "400,77,720,746",
}
