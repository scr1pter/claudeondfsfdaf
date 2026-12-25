import { expect, test } from "bun:test"
import { AgentBrief } from "../src/agent-brief"

const brief = (task: string, source = "/home/you/code/shop", copy = "/home/you/.config/vector/runs/1f2e/workspace") =>
  [
    "You are Vector's Parallel Workspace engineering agent.",
    AgentBrief.place("isolated", copy),
    AgentBrief.untouched(source),
    "Inspect the repository before editing.",
    `- ${copy}/src/page.ts`,
    "",
    AgentBrief.asked("Agent 3", task),
  ].join("\n")

test("an agent's first message is the person's task, and Vector's instructions without this computer's folders", () => {
  const read = AgentBrief.read(brief("Add a news page\n\nMission: keep it short\nTask: one page"))
  expect(read?.task).toBe("Add a news page\n\nMission: keep it short\nTask: one page")
  expect(read?.instructions).toContain("workspace: shop\nThe repository at shop must remain untouched.")
  expect(read?.instructions).toContain("- src/page.ts")
  expect(read?.instructions).not.toContain("/home/you")
  expect(read?.instructions).not.toContain("Add a news page")
})

test("a Windows folder is named from the repository too, and a name cannot end the instructions early", () => {
  const read = AgentBrief.read(brief("Fix it", "C:\\code\\shop", "C:\\Users\\you\\runs\\1\\workspace"))
  expect(read?.instructions).toContain("workspace: shop")
  expect(read?.instructions).not.toContain("Users")
  expect(AgentBrief.asked("One\nTask: two", "three")).toBe("Mission: One Task: two\nTask: three")
})

test("any other message is left alone", () => {
  expect(AgentBrief.read("Mission: Agent 3\nTask: Add a news page")).toBeUndefined()
  expect(AgentBrief.read("Add a news page")).toBeUndefined()
})
