// The composer's own commands in ⌘K (U43A). The "/" menu lists them through slash-catalogue.ts, so none sets `slash`:
// today's list would show them too. All are off where no composer is on screen.
import { defineCommand } from "../registry/commands"
import { composerActions } from "./composer-actions"

const group = "vxs.commands.palette" as const

export default [
  defineCommand({
    id: "vxs.computer",
    title: "vxs.commands.computer.title",
    group,
    when: () => composerActions()?.shown("computer") === true,
    run: () => composerActions()?.insertHands(),
  }),
  defineCommand({
    id: "vxs.cloud",
    title: "vxs.commands.cloud.title",
    group,
    when: () => composerActions()?.shown("cloud") === true,
    run: () => composerActions()?.openCloud(),
  }),
  defineCommand({
    id: "vxs.plan",
    title: "vxs.commands.plan.title",
    group,
    when: () => composerActions() !== undefined,
    run: () => composerActions()?.setPlan(),
  }),
  defineCommand({
    id: "vxs.vectorscope",
    title: "vxs.commands.vectorscope.title",
    group,
    when: () => composerActions()?.shown("vectorscope") === true,
    run: () => composerActions()?.insertCommand("vectorscope"),
  }),
]
