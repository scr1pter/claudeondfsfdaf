// Brain board states: the Memory page (U29A), and memory in a session, tab=chat and tab=consent (U29B).
import { openSettings, settingsSample } from "../signature-scenarios/settings"
import { cloudHost, liveSample } from "./More"
import { SIDEBAR_KEY, type Action, type BoardStates, type StatePatch } from "./types"

const open = openSettings("memory")
const sample = settingsSample("more")
const SAMPLE_KEY = "vector.signature.sample.v1"
const sessionSample = JSON.stringify({
  account: { name: "You", plan: "Max" },
  verbs: { automations: "2:00", oncall: { needs: 1, working: 2, until: "6:00 PM" }, vectorscope: 3 },
  live: liveSample,
  tree: { hosts: [cloudHost] },
})
/** The Memory page in Settings, then these steps on it. */
const page = (actions: Action[]): StatePatch => ({
  ...open,
  scenario: "brain",
  scenarioOptions: { ...open.scenarioOptions, ...sample.scenarioOptions },
  storage: sample.storage,
  actions: [...(open.actions ?? []), ...actions],
})
const select = (value: string): Action[] => [
  { do: "click", selector: `[data-brain="tabs"] [data-tab="${value}"]` },
  { do: "wait", selector: `[data-vxs-brain][data-tab="${value}"]` },
]
const tab = (value: string) => page(select(value))

// U29B. The session behind these two is the sidebar's and the transcript's units'; the gate's parts are the lines under
// the reply, the ask, the message box and the question (--region, see docs/vector/design/signature/build/status/u29b.md).
const inSession: StatePatch = {
  route: "session",
  scenario: "brain-session",
  storage: { [SAMPLE_KEY]: sessionSample },
}
const FOOTER = '[data-brain-session="turn"] [data-slot="knowledge-footer-trigger"]'
const BOX = '[data-component="prompt-input"]'

/** Opens what the reply used, pastes the long text beside the PDF and types the board's message over it. */
const bringIn: Action[] = [
  { do: "wait", selector: '[data-brain-session="chip"]' },
  { do: "click", selector: FOOTER },
  { do: "click", selector: BOX },
  { do: "wait", selector: '[data-action="prompt-remember"]' },
  { do: "press", key: "F9" },
  { do: "wait", selector: '[data-action="prompt-remember-paste"]' },
  { do: "press", key: "ControlOrMeta+a" },
  { do: "type", selector: BOX, text: "Use these tiers when you update the plan cards." },
  // The board has no focus in the box and no pointer over the page.
  { do: "click", selector: "[data-vxs-header]" },
]

const states: BoardStates = {
  board: "Brain",
  viewport: { width: 1520, height: 900 },
  defaults: { tab: "skills", guard: "false" },
  base: { storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }) } },
  tweaks: {
    tab: {
      skills: tab("skills"),
      memory: page([{ do: "wait", selector: '[data-brain="item"]' }]),
      insights: tab("insights"),
      documents: tab("documents"),
      document: page([
        ...select("documents"),
        { do: "click", selector: '[data-brain="link"]' },
        { do: "wait", selector: '[data-brain="record"]' },
        { do: "click", selector: '[data-brain="record"]:nth-of-type(2) button' },
        { do: "wait", selector: '[data-brain="record"] textarea' },
      ]),
      backup: tab("backup"),
      chat: {
        ...inSession,
        scenarioOptions: { files: [".vector/agents/review.md"], draft: true },
        actions: bringIn,
        masks: [{ x: 1272, y: 812, width: 30, height: 30, note: "the send button: with text in the box it sends" }],
      },
      consent: {
        ...inSession,
        scenarioOptions: { files: [".vector/agents/review.md"], draft: true, consent: true, held: true },
        actions: [...bringIn, { do: "press", key: "F10" }, { do: "wait", selector: '[data-brain-session="consent"]' }],
      },
    },
    guard: { false: {}, true: { scenarioOptions: { held: true } } },
  },
}

/** What the button check finds in the app and not on the board, on purpose (signature-controls.ts). */
export const controls = [
  {
    problem: "different",
    role: "button",
    name: "Dismiss",
    state: "tab=chat",
    reason: "the cross keeps the text in the message, as today; the board's words say that it goes",
  },
  {
    problem: "different",
    role: "button",
    name: "Remember this text",
    state: "tab=chat",
    reason: "pressed once, the offer is gone: it is no switch, though the board draws it as one",
  },
  {
    problem: "different",
    role: "button",
    name: "Send",
    state: "tab=chat",
    reason: "the board's session still runs; this one waits for an answer and its button sends",
  },
  {
    problem: "missing",
    role: "button",
    name: "Copy message",
    state: "tab=chat",
    reason: "under the board's next message, behind the ask, and part of the transcript",
  },
  {
    problem: "extra",
    role: "button",
    name: "More actions for this entry",
    state: "tab=memory",
    reason:
      "an entry that waits can be forgotten and says where it came from, as on today's page; shown on hover and focus",
  },
  {
    problem: "extra",
    role: "button",
    name: "docs/vector/release/README.md",
    state: "tab=documents",
    reason: "the board draws this name as plain text; the app can open every document it read",
  },
  {
    problem: "extra",
    role: "button",
    name: "What people ask about Codium",
    state: "tab=documents",
    reason: "today's page opens the report of a research run; the run's name does it here",
  },
  {
    problem: "extra",
    role: "button",
    name: "source at revision d8c86521",
    state: "tab=documents",
    reason: "today's page links the model's source; the board draws the words only",
  },
  {
    problem: "extra",
    role: "button",
    name: "More actions for Codium tiers v3.pdf",
    state: "tab=documents",
    reason: "pause, read again, replace and forget from today's page; shown on hover and focus",
  },
  {
    problem: "extra",
    role: "button",
    name: "More actions for docs/vector/release/README.md",
    state: "tab=documents",
    reason: "pause, read again, replace and forget from today's page; shown on hover and focus",
  },
] as const

export default states
