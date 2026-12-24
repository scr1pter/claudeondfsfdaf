import type { BoardName } from "./load"
import type { Values } from "./types"

// What each board can show on the site: named states to start from or switch to, short stories, and the part of the
// window to show where the whole of it would be too small to read. BoardDemo.astro takes these by name.

/** A state of a board: its tweaks, what it holds in its own state, and controls to press once it is drawn. */
export type Scene = { props?: Values; state?: Values; press?: string[] }

/**
 * One step of a story, `at` milliseconds after it starts. A control is named the way a person would find it, by its
 * accessible name or its words, or by a CSS selector when that is not enough. `aside >> Approve` looks for it inside
 * the first `aside`.
 */
export type Step = { at: number } & (
  | { press: string }
  | { type: string; into: string }
  | { key: string; into: string }
  /** Scrolls an area down to this many pixels. */
  | { scroll: number; in: string }
  /** Goes to a named state. */
  | { show: string }
  /** Changes what the board holds in its own state, for what no control does, such as an agent finishing its work. */
  | { set: Values }
  /** Where the window is cropped: the place, in window pixels from the left, to bring to the left edge. */
  | { look: number }
)

/** A part of the 1520 x 900 window, in its own pixels. */
export type Focus = { x: number; y: number; width: number; height: number }

export type BoardScenes = {
  /** What the picture of a state shows, for people who cannot see it. */
  about: Record<string, string>
  /** The first one is the one a demo starts from unless it says otherwise. */
  states: Record<string, Scene>
  /** Each story starts from a named state, and on a phone from a named focus. */
  stories: Record<string, { from: string; focus?: string; steps: Step[] }>
  /** What a phone shows first. The first one is used unless a demo names another. */
  focus: Record<string, Focus>
}

/** What the page hands to the player. */
export type DemoConfig = {
  board: BoardName
  state: string
  scenes: Record<string, Scene>
  story: Step[]
  /** Where a cropped view starts, in window pixels from the left. */
  look: number
}

const PROMPT =
  "Warn in the shop’s cart panel when an item’s stock count is missing or older than the cart. Keep the panel layout as it is."

export const boards: Record<BoardName, BoardScenes> = {
  Chat: {
    about: {
      new: "A new session in Vector: a message box under the words What should we build?",
      session: "A Vector session. The agent has edited two files, run the typecheck and had the change reviewed.",
    },
    states: {
      session: { props: { view: "session" } },
      new: { props: { view: "new" } },
      running: { props: { view: "running" } },
      changes: { props: { view: "session" }, press: ["Toggle review  ⌘⇧R"] },
      terminal: { props: { view: "session" }, press: ["Toggle terminal  ⌃`"] },
    },
    stories: {
      // From one sentence to a reviewed change.
      prompt: {
        from: "new",
        focus: "start",
        steps: [
          { at: 900, type: PROMPT, into: "main textarea" },
          { at: 5200, press: "Send" },
          { at: 7000, show: "running" },
          { at: 9800, show: "session" },
          { at: 11600, press: "Apply fix" },
          { at: 12600, scroll: 900, in: "main .vx-scroll" },
        ],
      },
    },
    focus: {
      chat: { x: 576, y: 0, width: 470, height: 900 },
      // A new session's headline over the whole of its message box.
      start: { x: 578, y: 60, width: 746, height: 780 },
      composer: { x: 700, y: 170, width: 500, height: 440 },
    },
  },
  "Browser-A": {
    about: { waiting: "Vector's browser beside the chat. The agent asks before it sends a form on the page." },
    states: {
      waiting: { props: { state: "waiting" } },
      done: { props: { state: "idle" } },
    },
    stories: {
      // The agent asks before it sends a form, and carries on when it is allowed to.
      allow: {
        from: "waiting",
        focus: "permission",
        steps: [
          { at: 1800, press: "Allow once" },
          { at: 2700, look: 969 },
          { at: 4000, press: "Show Vector’s tab" },
          { at: 7000, show: "done" },
        ],
      },
    },
    focus: {
      page: { x: 969, y: 44, width: 470, height: 856 },
      permission: { x: 468, y: 44, width: 470, height: 856 },
    },
  },
  AgentDashboard: {
    about: { board: "The Agent Dashboard: eight agents in three columns, running, waiting for you and done." },
    states: {
      board: { props: { view: "board" } },
      list: { props: { view: "list" } },
      agent: { props: { view: "agent" } },
      review: { props: { view: "board", card: "review" } },
    },
    stories: {
      // The same agents as a board and as a list, then one of them up close.
      agents: {
        from: "board",
        steps: [
          { at: 1600, press: "List" },
          { at: 3800, press: "Board" },
          { at: 5800, press: "Open Shorten the checkout confirmation copy, Done" },
          { at: 6300, look: 576 },
        ],
      },
    },
    focus: { board: { x: 396, y: 44, width: 480, height: 800 } },
  },
}
