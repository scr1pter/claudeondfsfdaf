// Tasks board states (docs/vector/design/signature/canvas/Tasks.dc.html): the Tasks pane beside the chat (U19).
//
// Compare the pane alone with --region 1200,44,320,856 (docked) or 1188,52,320,640 (floating): the header above and
// the chat beside it belong to other units.

import { tasksSample } from "../signature-scenarios/tasks"
import { SIDEBAR_KEY, type BoardStates, type StatePatch } from "./types"

const SAMPLE_KEY = "vector.signature.sample.v1"
const PANE_KEY = "vector.backgroundTasks.pane.v2"
const pane = (floating: boolean, expanded: boolean): StatePatch => ({
  storage: { [PANE_KEY]: JSON.stringify({ open: true, floating, expanded }) },
})
const sample = (cloud: Parameters<typeof tasksSample>[0], empty = false) =>
  JSON.stringify({
    account: { name: "You", plan: "Max" },
    verbs: { automations: "2:00", vectorscope: 3 },
    live: [
      { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1, age: 41 },
      { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4, age: 40 },
    ],
    tasks: tasksSample(cloud, empty),
  })
const cloud = (value: Parameters<typeof tasksSample>[0]): StatePatch => ({
  storage: { [SAMPLE_KEY]: sample(value) },
  ...(value === "off" ? {} : { actions: [{ do: "wait", selector: '[data-vxs-tasks] :is([data-component="vxs-tasks-cloud"], .vxs-tasks-empty)' }] }),
})

const states: BoardStates = {
  board: "Tasks",
  viewport: { width: 1520, height: 900 },
  defaults: {
    mode: "docked",
    hands: "working",
    cloud: "working",
    scroll: "top",
    empty: "false",
    glass: "50",
    accent: "#9274EC",
  },
  base: {
    route: "session",
    scenario: "tasks",
    storage: {
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: 383 }),
      [SAMPLE_KEY]: sample("working"),
      [PANE_KEY]: JSON.stringify({ open: true, floating: false, expanded: false }),
    },
    actions: [{ do: "wait", selector: "[data-vxs-tasks] :is(.vxs-tasks-card, .vxs-tasks-empty)" }],
    masks: [],
  },
  tweaks: {
    mode: { docked: pane(false, false), floating: pane(true, false), expanded: pane(false, true) },
    hands: {
      working: { actions: [{ do: "wait", selector: "[data-vxs-tasks] :is(.vxs-tasks-computer-shot img, .vxs-tasks-empty)" }] },
      needs: {
        scenarioOptions: { hands: "needs" },
        actions: [{ do: "wait", selector: "[data-arm]:not([data-computer-arming])" }],
      },
      paused: {
        scenarioOptions: { hands: "paused" },
        actions: [{ do: "wait", selector: "[data-vxs-tasks] :is(.vxs-tasks-computer-shot img, .vxs-tasks-empty)" }],
      },
      off: { scenarioOptions: { hands: "off" } },
    },
    cloud: { working: cloud("working"), control: cloud("control"), needs: cloud("needs"), off: cloud("off") },
    scroll: {
      top: {},
      // The board shows the list's foot. A click on a label puts the keyboard in the list, End scrolls it down, and
      // the pointer then rests on the pane's title, so no row is drawn hovered.
      lower: {
        actions: [
          { do: "click", selector: "#vector-bg-tasks-shells-label" },
          { do: "press", key: "End" },
          { do: "hover", selector: "#vector-bg-tasks-title" },
        ],
      },
    },
    empty: {
      false: {},
      true: { scenarioOptions: { empty: true }, storage: { [SAMPLE_KEY]: sample("off", true) } },
    },
  },
}

export default states
