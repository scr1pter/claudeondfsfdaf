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

const JUDGE = "Compare these independent implementations"

test("a race runs two labs in separate worktrees and a third lab judges them", async ({ page, model }) => {
  // bug: the race's judge stage runs on the read-only "review" agent (core race/spec.ts), whose permissions deny every
  // tool outside grep, glob, list, read, webfetch, websearch and bash (engine agent/agent.ts readonlySpecialist). Its
  // StructuredOutput call, the only way a stage with an output schema can answer, comes back "Model tried to call
  // unavailable tool 'invalid'. Available tools: bash, glob, grep, read, webfetch.", the stage is retried, fails again,
  // and the race ends "Background task failed: Model race" with no winner, though both lanes finished. Repro: run Race
  // models with three labs; the judge's first reply calls StructuredOutput with { winner: "lane_1", ... }; GET
  // /session/<judge session>/message shows that tool part in error, and the run's status is "failed".
  test.fail(true, "bug: the race judge cannot call StructuredOutput, so every race fails without a verdict")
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
  await dialog.getByLabel("First lane").fill("scripted/claude-race")
  await dialog.getByLabel("Second lane").fill("scripted/claude-race")
  await dialog.getByLabel("Judge from a third lab").fill("scripted/gemini-race")
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  await expect(dialog.getByRole("alert")).toContainText("Every lane needs a different lab")
  await expect(dialog.getByRole("button", { name: "Run race", exact: true })).toBeDisabled()

  await dialog.getByLabel("Second lane").fill("scripted/gpt-race")
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  const plan = dialog.locator('[data-component="workflow-plan"]')
  await expect(plan).toContainText("Model race")
  await expect(plan.locator("li")).toHaveCount(3)
  // Editing a field after the preview takes the plan away until it is checked again.
  await dialog.getByLabel("Request").fill(`Add a greeting file ${request} `)
  await expect(plan).toHaveCount(0)
  await expect(dialog.getByRole("button", { name: "Run race", exact: true })).toBeDisabled()
  await dialog.getByRole("button", { name: "Preview race", exact: true }).click()
  await expect(plan).toContainText("Model race")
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
  const folders = await Promise.all(lanes.map((hit: Hit) => engineJSON<{ directory: string }>(`/session/${hit.session}`)))
  const directories = folders.map((folder) => folder.directory)
  expect(new Set(directories).size).toBe(2)
  expect(directories).not.toContain(project)

  const id = await openSessionID(page)
  const runs = await engineJSON<{ runs: { title?: string; status: string }[] }>(
    `/experimental/session/${id}/workflow?directory=${encodeURIComponent(project)}`,
  )
  expect(runs.runs).toEqual([expect.objectContaining({ title: "Model race", status: "completed" })])
})
