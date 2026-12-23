// Workflows board states (docs/vector/design/signature/canvas/Workflows.dc.html). The app is shot at the board's window
// size, 1520 x 900, with the Signature flag on.
//
// U26B: the saved-workflow dialog (surface=workflow) and the Race dialog (surface=race). The task drawer and the agent
// dashboard are U26A's and U26C's; they add their own values to `surface`, `drawer` and `launcher`.

import { RACE_MODELS } from "../signature-scenarios/workflows"
import { SIDEBAR_KEY, type Action, type BoardStates } from "./types"

const COMPOSER = '[data-component="prompt-input"]'
const WORKFLOW = '[data-vxs-session-dialog="workflow"]'
const RACE = '[data-vxs-session-dialog="race"]'
/** The pointer and the focus rest where the board draws neither: on the dialog's title. */
const settle = (dialog: string): Action => ({ do: "click", selector: `${dialog} :is(h1, h2)` })

/** Each state's own rectangle in the 1520 x 900 window (x,y,width,height), for signature-run's `--region`. */
export const regions = {
  "surface=workflow": "480,265,560,370",
  "surface=workflow,workflow=list": "480,242,560,416",
  "surface=workflow,workflow=sent": "732,702,440,74",
  "surface=race": "480,250,560,400",
}

const states: BoardStates = {
  board: "Workflows",
  viewport: { width: 1520, height: 900 },
  defaults: { surface: "drawer", drawer: "running", launcher: "agent", workflow: "form" },
  base: {
    route: "session",
    scenario: "workflows",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) },
    masks: [],
  },
  tweaks: {
    surface: {
      // The board opens on the release checklist's form, filled in and checked.
      workflow: {
        actions: [
          { do: "click", selector: COMPOSER },
          { do: "type", selector: COMPOSER, text: "/workflow release" },
          { do: "press", key: "Enter" },
          { do: "type", selector: `${WORKFLOW} input`, text: "2.0.1" },
          { do: "click", selector: `${WORKFLOW} button[type="submit"]` },
          { do: "wait", selector: `${WORKFLOW} [data-component="workflow-plan"]` },
          // Run waits a moment after the plan has come.
          { do: "wait", selector: `${WORKFLOW} button[type="submit"]:enabled` },
          settle(WORKFLOW),
        ],
      },
      race: {
        actions: [
          { do: "click", selector: "[data-vector-bg-tasks-launch]" },
          { do: "click", selector: 'button[aria-label="Race models"]' },
          {
            do: "type",
            selector: `${RACE} textarea`,
            text: "Make the Codium plan cards stack on phones without changing the desktop layout.",
          },
          ...["First lane", "Second lane", "Judge from a third lab"].flatMap((lane, index): Action[] => [
            { do: "click", selector: `${RACE} button[aria-label^="${lane}"]` },
            { do: "type", selector: `${RACE} [data-slot="model-picker-search"] input`, text: RACE_MODELS[index]!.name },
            { do: "press", key: "Enter" },
            { do: "wait", selector: `${RACE} button[aria-label="${lane}: ${RACE_MODELS[index]!.name}"]:focus` },
          ]),
          settle(RACE),
        ],
      },
    },
    // These start from the open form of `surface=workflow`.
    workflow: {
      form: {},
      list: {
        actions: [
          { do: "click", selector: `${WORKFLOW} button:has-text("Back")` },
          { do: "wait", selector: `${WORKFLOW} [data-workflow-name]` },
          settle(WORKFLOW),
        ],
      },
      sent: {
        actions: [
          { do: "click", selector: `${WORKFLOW} button[type="submit"]` },
          { do: "wait", selector: "[data-vxs-workflow-started]" },
        ],
      },
    },
  },
  dependent: ["workflow"],
  pairs: [
    { surface: "workflow", workflow: "list" },
    { surface: "workflow", workflow: "sent" },
  ],
}

/** Differences the button check (signature-controls.ts) is told to accept, each with its reason. */
export const controls = [
  {
    problem: "different",
    role: "button",
    name: "Docs drift check Playbook vector-docs · your config Finds docs pages that no longer match the code and drafts fixes.",
    state: "workflow=list",
    reason: "a Playbook's name always starts with vector-, so the sample's is vector-docs where the board writes docs",
  },
  {
    problem: "extra",
    name: "Workflow started: Release checklist",
    state: "workflow=sent",
    reason: "the notice listens for a swipe that puts it away, as every toast does",
  },
] as const

export default states
