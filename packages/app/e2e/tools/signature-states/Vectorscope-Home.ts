// Vectorscope-Home board states (docs/vector/design/signature/canvas/Vectorscope-Home.dc.html): the Overview (U27), at
// the board's window size, 1520 x 900, with the Signature flag on.

import { SIDEBAR_KEY, type BoardStates } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const ready = '[data-vxs-part="vs-automatic-row"]'
const review = '[data-vxs-part="vs-review"]:not([aria-disabled])'

// The account, the Automations time and the cloud run have no feed in a web build (signature-states/More.ts). The
// count of pull requests and the running review are this screen's own.
const sample = (reproduce = 40) => ({
  [SAMPLE_KEY]: JSON.stringify({
    account: { name: "You", plan: "Max" },
    verbs: { automations: "2:00", vectorscope: 3 },
    live: [{ title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: reproduce }],
    tree: {
      hosts: [
        {
          name: "Cloud computer",
          kind: "cloud",
          groups: [{ name: "Morning queue", label: true, sessions: [{ title: "Reproduce Windows packaging limit", state: "queued" }] }],
        },
      ],
    },
  }),
})

const states: BoardStates = {
  board: "Vectorscope-Home",
  viewport: { width: 1520, height: 900 },
  defaults: { state: "idle", evidenceNotes: "false", glass: "50", accent: "#9274EC" },
  base: {
    route: "/place/vectorscope",
    scenario: "vectorscope",
    storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }), ...sample() },
    actions: [],
    masks: [],
  },
  tweaks: {
    state: {
      idle: { actions: [{ do: "wait", selector: ready }] },
      // Live lists running work by when it started: on this board the review started before the cloud run did.
      running: {
        scenarioOptions: { hang: true },
        storage: sample(-1),
        actions: [
          { do: "wait", selector: ready },
          { do: "click", selector: review },
          { do: "wait", selector: '[data-vxs-part="vs-running"]' },
        ],
      },
      estimate: {
        scenarioOptions: { files: 64 },
        actions: [
          { do: "wait", selector: ready },
          { do: "click", selector: review },
          { do: "wait", selector: '[data-vxs-part="vs-estimate"]' },
        ],
      },
      signedout: {
        scenarioOptions: { signedIn: false },
        actions: [{ do: "wait", selector: '[data-vxs-part="vs-signin"]' }],
      },
      local: {
        scenarioOptions: { local: true },
        actions: [
          { do: "wait", selector: ready },
          { do: "wait", selector: '[data-vxs-part="vs-strip-row"][data-local]' },
        ],
      },
    },
    evidenceNotes: {
      false: {},
      true: {
        scenarioOptions: { evidence: true },
        actions: [{ do: "wait", selector: '[data-vxs-part="vs-needs"]' }],
      },
    },
  },
}

export default states
