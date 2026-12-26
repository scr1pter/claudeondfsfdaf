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
          groups: [
            {
              name: "Morning queue",
              label: true,
              sessions: [{ title: "Reproduce Windows packaging limit", state: "queued" }],
            },
          ],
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

/** Where the button check (signature-controls.ts) finds the app apart from the board on purpose. */
export const controls = [
  { problem: "extra", role: "link", name: "CI · build", reason: "Opens the run on GitHub, as it does today." },
  { problem: "extra", role: "link", name: "CI · test", reason: "Opens the run on GitHub, as it does today." },
  {
    problem: "missing",
    role: "button",
    name: "Not reviewed Branch scope-evidence vs main Codium Auto nothing was sent Automation “Nightly branch review” · Vector Local was on, so cloud models were refused 15h ago",
    reason: "A run that sent nothing and names no pull request or changes has nothing to open, so it is a plain row.",
  },
  ...["running", "estimate"].map((state) => ({
    problem: "different",
    name: "Sign out of GitHub",
    state: `state=${state}`,
    reason: "Signing out ends the review that is under way, so today's app turns it off too.",
  })),
  ...[
    "Blocking Pull request #2184 a1c4e02 Codium Auto Vector Codium Codium 2m 04s 1 blocking 1 concern 2 nits Vectorscope · Review again: 1 fixed · 1 still open · 3 new 4m ago",
    "Clean Your changes 3 files coder-large your model server gpu-box your network no charge (local model) 3m 40s no findings vector review --uncommitted, in the terminal 52m ago",
    "Findings Pull request #2184 9f8e7d6 Codium Auto Vector Codium Codium 1m 52s 1 concern 1 nit Vectorscope 2h ago",
    "Clean Pull request #2179 51d0b7a Codium Auto Vector Codium Codium 1m 10s no findings Vectorscope yesterday",
    "Incomplete Your changes 2 files coder-small this computer local no charge (local model) 10m 00s 1 nit /vectorscope in “Recheck keyboard focus across menu reads” · Stopped at the 10-minute time limit; 1 file not reviewed yesterday",
    "Open pull request #2184",
    "Open pull request #2179",
  ].map((name) => ({
    problem: "different",
    name,
    state: "state=running",
    reason: "One review at a time: the model opens nothing else until it ends. The control says so.",
  })),
]
