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
  /** What the picture shows, for people who cannot see it. */
  about: string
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
    about: "A Vector session. The agent has edited two files, run the typecheck and had the change reviewed.",
    states: {
      session: { props: { view: "session" } },
      new: { props: { view: "new" } },
      running: { props: { view: "running" } },
      permission: { props: { view: "permission" } },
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
          { at: 9000, show: "permission" },
          { at: 10800, press: "Allow once" },
          { at: 12400, show: "session" },
          { at: 14200, press: "Apply fix" },
          { at: 15200, scroll: 900, in: "main .vx-scroll" },
        ],
      },
      // The review's fix, then the files behind it.
      review: {
        from: "session",
        steps: [
          { at: 1400, press: "Apply fix" },
          { at: 2600, scroll: 900, in: "main .vx-scroll" },
          { at: 4400, press: "Toggle review  ⌘⇧R" },
          { at: 4900, look: 988 },
          { at: 6400, press: "#review-panel >> stock-state.ts" },
        ],
      },
      permission: {
        from: "permission",
        steps: [
          { at: 1600, press: "Allow once" },
          { at: 3600, show: "session" },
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
    about: "A plan beside the chat: five steps with their files, waiting to be approved.",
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
      write: {
        from: "drafting",
        steps: [
          { at: 2400, show: "ready" },
          { at: 4600, press: "aside >> Approve and run" },
          { at: 7600, show: "done" },
        ],
      },
    },
    focus: { plan: { x: 866, y: 44, width: 470, height: 856 } },
  },
  Changes: {
    about: "The files an agent changed, beside the chat, each with its added and removed lines.",
    states: {
      list: { props: { view: "list" } },
      expanded: { props: { view: "expanded" } },
      reader: { props: { view: "reader" } },
      done: { props: { view: "empty" } },
    },
    stories: {
      // Open a file where it is, then read it on its own.
      read: {
        from: "list",
        steps: [
          { at: 1400, press: "packages/app/src/features/shopping-cart/cart-item.ts" },
          { at: 3800, press: "Open the diff of cart-item.ts" },
          { at: 6600, press: "Back to Changes" },
        ],
      },
    },
    focus: { files: { x: 984, y: 44, width: 470, height: 856 } },
  },
  "Browser-A": {
    about:
      "Vector's browser beside the chat. The agent is typing into a page, and each of its steps is listed below it.",
    states: {
      driving: { props: { state: "driving" } },
      waiting: { props: { state: "waiting" } },
      control: { props: { state: "control" } },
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
      takeover: {
        from: "driving",
        steps: [
          { at: 2000, press: "Take over" },
          { at: 4600, press: "Give back" },
        ],
      },
    },
    focus: {
      page: { x: 969, y: 44, width: 470, height: 856 },
      permission: { x: 468, y: 44, width: 470, height: 856 },
    },
  },
  "Vectorscope-Review": {
    about: "Vectorscope's review of a pull request: a risk score, a short summary and four findings.",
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
    about: "The Agent Dashboard: eight agents in three columns, running, waiting for you and done.",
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
  Commands: {
    about: "Vector Hands typing a list into Notes, with the session that asked for it behind.",
    states: {
      running: { props: { state: "running" } },
      menu: { props: { state: "menu" } },
      palette: { props: { state: "palette" } },
      firstrun: { props: { state: "firstrun" } },
      cloud: { props: { state: "cloud" } },
    },
    stories: {
      // Ask for the computer, turn Vector Hands on, and it writes the note.
      computer: {
        from: "menu",
        steps: [
          { at: 1000, type: "computer", into: "main textarea" },
          { at: 2600, press: "/computer" },
          { at: 3000, look: 520 },
          { at: 5000, press: "Turn on Vector Hands" },
          { at: 5500, look: 752 },
        ],
      },
    },
    focus: { chat: { x: 580, y: 0, width: 480, height: 900 } },
  },
  Brain: {
    about:
      "What Vector remembers about a repository: two new entries waiting for your review, and what it already uses.",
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
    about:
      "Deep research beside the chat: three researchers read web pages, and each source lists the notes taken from it.",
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
    about:
      "The model picker: models from several companies on your own keys, free models, and models on your computer.",
    states: {
      picker: { props: { account: "keys", view: "picker" } },
      local: { props: { account: "keys", view: "picker", local: true } },
      sent: { props: { account: "keys", view: "sent" } },
    },
    stories: {
      // From a company's model to one on this computer, and what was sent where.
      private: {
        from: "picker",
        steps: [
          { at: 2200, press: "Vector Local" },
          { at: 4200, press: "GPT OSS 20B" },
          { at: 6000, look: 580 },
          { at: 6400, show: "sent" },
        ],
      },
    },
    focus: { chat: { x: 840, y: 44, width: 480, height: 856 } },
  },
}
