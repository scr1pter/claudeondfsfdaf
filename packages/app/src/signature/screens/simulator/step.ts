import type { LeaseStep } from "@/features/simulator/types"
import type { VxsKey } from "../../i18n"

type Text = { key: VxsKey; params?: { label: string } }

const PLAIN = {
  list: "vxs.simulator.step.list",
  run: "vxs.simulator.step.run",
  open_url: "vxs.simulator.step.open",
  observe: "vxs.simulator.step.look",
  tap: "vxs.simulator.step.tap.bare",
  double_tap: "vxs.simulator.step.tap.bare",
  long_press: "vxs.simulator.step.press.bare",
  swipe: "vxs.simulator.step.swipe",
  type: "vxs.simulator.step.type",
  key: "vxs.simulator.step.key",
  home: "vxs.simulator.step.home",
  rotate: "vxs.simulator.step.rotate",
  appearance: "vxs.simulator.step.appearance",
  logs: "vxs.simulator.step.logs",
  wait: "vxs.simulator.step.wait",
  close: undefined,
} satisfies Record<LeaseStep["verb"], VxsKey | undefined>

/** What the agent is doing, in words: `Tapping “Done”`. The label is the app's own text. */
export function stepText(step: LeaseStep | undefined): Text | undefined {
  if (!step) return
  if (step.label && (step.verb === "tap" || step.verb === "double_tap"))
    return { key: "vxs.simulator.step.tap", params: { label: step.label } }
  if (step.label && step.verb === "long_press")
    return { key: "vxs.simulator.step.press", params: { label: step.label } }
  const key = PLAIN[step.verb]
  return key && { key }
}
