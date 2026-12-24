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
      // As wide as a new session's headline and the start of the box below it.
      start: { x: 580, y: 0, width: 508, height: 900 },
      composer: { x: 700, y: 170, width: 500, height: 440 },
    },
  },
  Plan: {
    about: { ready: "A plan beside the chat: five steps with their files, waiting to be approved." },
    states: {
      ready: { props: { state: "ready" } },
      drafting: { props: { state: "drafting" } },
      running: { props: { state: "running" } },
      done: { props: { state: "done" } },
      edit: { props: { state: "ready", edit: true } },
    },
    stories: {
      // Read the plan, approve it and watch it get done.
      approve: {
        from: "ready",
        steps: [
          { at: 1800, press: "aside >> Approve and run" },
          { at: 5000, show: "done" },
        ],
      },
    },
    focus: { plan: { x: 866, y: 44, width: 470, height: 856 } },
  },
  "Vectorscope-Review": {
    about: { running: "Vectorscope's page for a pull request while its review runs." },
    states: {
      done: { props: { state: "done" } },
      running: { props: { state: "running" } },
      posted: { props: { state: "posted" } },
      blocking: { props: { state: "done", filter: "blocking" } },
    },
    stories: {
      // The review runs, reports, and its worst finding is fixed.
      review: {
        from: "running",
        steps: [
          { at: 2400, show: "done" },
          { at: 4600, press: "Blocking 1" },
          { at: 5800, scroll: 420, in: "main > div > div:last-child .vx-scroll" },
          { at: 7600, press: "Apply fix" },
        ],
      },
    },
    focus: { review: { x: 700, y: 80, width: 480, height: 820 } },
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
  Brain: {
    about: {
      memory:
        "What Vector remembers about a repository: two new entries to look at, and what it already uses.",
    },
    states: {
      memory: { props: { tab: "memory" } },
      documents: { props: { tab: "documents" } },
      document: { props: { tab: "document" } },
      skills: { props: { tab: "skills" } },
      insights: { props: { tab: "insights" } },
      chat: { props: { tab: "chat" } },
    },
    stories: {
      // Something it learned is kept, then what it read in a document.
      remember: {
        from: "memory",
        steps: [
          { at: 1800, press: "Approve" },
          { at: 4000, press: "[role=tablist] >> Documents" },
          { at: 6200, press: "Store returns v3.pdf" },
        ],
      },
    },
    focus: { page: { x: 690, y: 60, width: 480, height: 840 } },
  },
  Research: {
    about: { plan: "Deep research beside the chat: a plan with its questions, waiting to be started." },
    states: {
      plan: { props: { view: "plan" } },
      running: { props: { view: "running" } },
      report: { props: { view: "report" } },
    },
    stories: {
      // Start the plan, look over a researcher's shoulder, then follow a claim of the report to its source.
      report: {
        from: "plan",
        focus: "plan",
        steps: [
          { at: 1800, press: "Start research" },
          { at: 2600, look: 866 },
          { at: 4600, press: "Researcher 2" },
          { at: 7000, show: "report" },
          { at: 9800, press: "aside >> Citation 3" },
        ],
      },
    },
    focus: {
      side: { x: 866, y: 44, width: 470, height: 856 },
      plan: { x: 585, y: 44, width: 470, height: 856 },
    },
  },
  Models: {
    about: {
      local: "The model picker with Vector Local on: the models on this computer, with every company's models left out.",
    },
    states: {
      picker: { props: { account: "keys", view: "picker" } },
      local: { props: { account: "free", view: "picker", local: true } },
      sent: { props: { account: "free", view: "sent" } },
    },
    stories: {
      // Pick another model on this computer, then see what was sent where.
      private: {
        from: "local",
        steps: [
          { at: 2200, press: "GPT OSS 20B" },
          { at: 4000, look: 580 },
          { at: 4400, show: "sent" },
        ],
      },
    },
    focus: { chat: { x: 840, y: 44, width: 480, height: 856 } },
  },
}
