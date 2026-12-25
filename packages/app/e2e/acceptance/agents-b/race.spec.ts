import type { Locator } from "@playwright/test"
import { modelPicker, modelRow, modelSearch, signature } from "../../utils/app"
import type { Hit } from "../helpers"
import {
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { card, concurrentEngine, engineJSON, openSessionID, openTasks, token } from "./support"

// Feature 36, Race models: the Background tasks pane's Race models button opens a form that checks two lanes and a
// judge from three different labs, previews the race as a workflow plan, and runs it: each lane on its own model in
// its own worktree, then the judge, on the third model, comparing the lanes' reports. The scripted provider gets three
// models whose names place them with three labs; the scripted model answers several requests at once.

const raceModel = (id: string) => ({
  id,
  name: id,
  attachment: false,
  reasoning: false,
  temperature: false,
  tool_call: true,
  release_date: "2025-01-01",
  limit: { context: 100_000, output: 10_000 },
  cost: { input: 0, output: 0 },
  options: {},
})

test.beforeAll(() =>
  concurrentEngine({
    provider: {
      scripted: {
        options: { concurrency: 8 },
        models: {
          "claude-race": raceModel("claude-race"),
          "gpt-race": raceModel("gpt-race"),
          "gemini-race": raceModel("gemini-race"),
        },
      },
    },
  }),
)
test.afterAll(() => restartEngine())

/** Names a lane's model: typed as provider/model in the old design, picked from the list of models in the new one. */
async function pickLane(dialog: Locator, lane: string, model: string) {
  const page = dialog.page()
  if (!(await signature(page))) return dialog.getByLabel(lane).fill(`scripted/${model}`)
  const trigger = dialog.getByRole("button", { name: new RegExp(`^${lane}: `) })
  await trigger.click()
  // The list takes the keyboard a moment after it opens.
  await expect(modelSearch(page)).toBeFocused()
  await page.keyboard.type(model)
  await modelRow(page, new RegExp(`^${model}`)).click()
  await expect(trigger).toHaveAccessibleName(`${lane}: ${model}`)
  await expect(modelPicker(page)).toHaveCount(0)
}

const JUDGE = "Compare these independent implementations"

test("a race runs two labs in separate worktrees and a third lab judges them", async ({ page, model }) => {
  const project = await newProject("race")
  const hello = token("hello")
  const request = token("race-request")
  await model.queue(
    { match: hello, text: "Ready to race." },
    {
      match: JUDGE,
      tools: [
        {
          name: "StructuredOutput",
          input: { winner: "lane_1", rationale: "Lane one tested its change.", limitations: "Scripted reports only." },
        },
      ],
    },
    {
      match: request,
      tools: [{ name: "StructuredOutput", input: { summary: "Report A: added a.txt", tests: "ran A", limitations: "none" } }],
    },
    {
      match: request,
      tools: [{ name: "StructuredOutput", input: { summary: "Report B: added b.txt", tests: "ran B", limitations: "none" } }],
    },
    { match: "<task-notification", text: "The race is over." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready to race.")

  const panel = await openTasks(page)
  await panel.getByRole("button", { name: "Race models", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Race models" })
  await dialog.getByLabel("Request").fill(`Add a greeting file ${request}`)
  // Two lanes from one lab are refused before anything runs.
  await pickLane(dialog, "First lane", "claude-race")
  await pickLane(dialog, "Second lane", "claude-race")
  await pickLane(dialog, "Judge from a third lab", "gemini-race")
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  await expect(dialog.getByRole("alert")).toContainText("Every lane needs a different lab")
  await expect(dialog.getByRole("button", { name: "Run race", exact: true })).toBeDisabled()

  await pickLane(dialog, "Second lane", "gpt-race")
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  const plan = dialog.locator('[data-component="workflow-plan"]')
  // The new design's form says its own name once, at its top; the plan goes on with what will run.
  const race = (await signature(page)) ? "Compare both reports" : "Model race"
  await expect(plan).toContainText(race)
  await expect(plan.locator("li")).toHaveCount(3)
  // Editing a field after the preview takes the plan away until it is checked again.
  await dialog.getByLabel("Request").fill(`Add a greeting file ${request} `)
  await expect(plan).toHaveCount(0)
  await expect(dialog.getByRole("button", { name: "Run race", exact: true })).toBeDisabled()
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  await expect(plan).toContainText(race)
  await dialog.getByRole("button", { name: "Run race", exact: true }).click()
  await expect(dialog).toBeHidden()

  await expect(card(panel, "Model race")).toBeVisible()
  await waitForReply(page, "The race is over.")

  // Each lane ran on its own model in its own worktree; the judge ran on the third model with both reports.
  const turns = (await model.hits()).filter((hit) => hit.kind === "chat")
  const lanes = turns.filter((hit) => lastUserText(hit.body).includes(request) && !lastUserText(hit.body).includes(JUDGE))
  const judge = turns.filter((hit) => lastUserText(hit.body).includes(JUDGE))
  expect(lanes.map((hit) => hit.body.model).sort()).toEqual(["claude-race", "gpt-race"])
  expect(judge.map((hit) => hit.body.model)).toEqual(["gemini-race"])
  const judgePrompt = lastUserText(judge[0].body)
  expect(judgePrompt).toContain("Report A: added a.txt")
  expect(judgePrompt).toContain("Report B: added b.txt")
  // A lane's session stays listed under the project; the folder it worked in is the one on its answer.
  const directories = await Promise.all(
    lanes.map(async (hit: Hit) => {
      const messages = await engineJSON<{ info: { role: string; path?: { cwd: string } } }[]>(
        `/session/${hit.session}/message`,
      )
      return messages.find((message) => message.info.role === "assistant")?.info.path?.cwd ?? project
    }),
  )
  expect(new Set(directories).size).toBe(2)
  expect(directories).not.toContain(project)

  const id = await openSessionID(page)
  const runs = await engineJSON<{ runs: { title?: string; status: string }[] }>(
    `/experimental/session/${id}/workflow?directory=${encodeURIComponent(project)}`,
  )
  expect(runs.runs).toEqual([expect.objectContaining({ title: "Model race", status: "completed" })])
})
