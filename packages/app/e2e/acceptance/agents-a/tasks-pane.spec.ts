import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import {
  answers,
  expect,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForReply,
  type ModelServer,
} from "../helpers"
import {
  childTurns,
  concurrentEngine,
  lastUserText,
  openCard,
  openTasks,
  rootSession,
  taskList,
  token,
} from "./support"

// Feature 30: the Background tasks pane over real background subagents: Details, a message to a running subagent,
// opening its session and coming back, Stop on one of two, continuing a finished one, and the interrupted cards a
// restart leaves (Resume all, Dismiss). Tests whose subagents must reach the model side by side run on an engine whose
// scripted model takes several requests at once (see concurrentEngine).

test.afterAll(() => restartEngine())

/** The details row under an agent's row in the pane, where its actions are. */
function details(panel: Locator, title: string) {
  const row = panel
    .getByRole("row")
    .filter({ has: panel.page().getByRole("button", { name: new RegExp(`^Open ${title} \\(`) }) })
  return row.locator("xpath=following-sibling::tr[1]")
}

test("Details, a message and the session of a running subagent", async ({ page, model }) => {
  const project = await newProject("tasks-inspect")
  const ask = token("inspect")
  const brief = token("brief")
  const note = token("direction")
  await model.queue(
    {
      match: ask,
      tools: [{ name: "task", input: { description: "Read the readme", prompt: `${brief}: read README.md.` } }],
    },
    { match: ask, text: "Started the readme helper." },
    { match: brief, tools: [{ name: "read", input: { filePath: path.join(project, "README.md") } }] },
    // Held, so the subagent is still running while the user looks at it and writes to it.
    { match: brief, text: "First pass: the README names the project.", hold: 20_000 },
    { match: note, text: "Noted the direction: checked the title too." },
    { match: "<task-notification", text: "The readme helper finished with two reports." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: start a readme helper`)
  await waitForReply(page, "Started the readme helper.")
  const root = await rootSession(model)
  await expect.poll(async () => (await childTurns(model, root)).length).toBe(2)

  // The header's Tasks button counts it, and the pane lists it under Running.
  await expect(page.getByRole("button", { name: "Background tasks, 1 running", exact: true })).toBeVisible()
  const panel = await openTasks(page)
  const running = panel.getByRole("list", { name: "Running tasks" })
  await openCard(panel, "Read the readme")
  await expect(running.getByRole("button", { name: "Open Read the readme (Subagent, Running)" })).toBeVisible()
  const row = details(panel, "Read the readme")

  // Details lists the step it took.
  await row.getByRole("button", { name: "Details", exact: true }).click()
  await expect(row.locator(".vector-bg-tasks-inspect")).toContainText("read")

  // A message is delivered at its next step: its next request carries the words.
  await row.getByRole("button", { name: "Talk to this subagent", exact: true }).click()
  await row.getByRole("textbox", { name: "Message Read the readme" }).fill(`${note}: check the title as well`)
  await row.getByRole("button", { name: "Send message", exact: true }).click()
  await expect(row.getByRole("status")).toHaveText("Message queued for the next safe step.")
  await expect
    .poll(async () => (await childTurns(model, root)).map((hit) => lastUserText(hit.body)).join("\n"), {
      timeout: 40_000,
    })
    .toContain(`${note}: check the title as well`)

  // The message extended the same run, so the parent is told once, with the answer that followed the message.
  await waitForReply(page, "The readme helper finished with two reports.")
  const notice = lastUserText((await model.chats()).at(-1)!.body)
  expect(notice).toContain("<task-notification")
  expect(notice).toContain("Noted the direction: checked the title too.")
  const listed = await taskList(root, project)
  expect(listed.tasks[0]).toMatchObject({ title: "Read the readme", status: "completed" })

  // Opening it shows its own session; Back to main session, under it, leads back.
  const child = listed.tasks[0].id
  const item = await openCard(panel, "Read the readme")
  await item.getByRole("button", { name: "Open Read the readme (Subagent, Done)" }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${child}$`))
  await expect(answers(page).getByText("First pass: the README names the project.")).toBeVisible()
  await expect(answers(page).getByText("Noted the direction: checked the title too.")).toBeVisible()
  await page.getByRole("button", { name: "Back to main session", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${root}$`))
  await expect(answers(page).getByText("The readme helper finished with two reports.")).toBeVisible()
})

test("Stop ends one subagent while its sibling finishes", async ({ page, model }) => {
  await concurrentEngine()
  const project = await newProject("tasks-stop")
  const ask = token("pair")
  const slow = token("slow")
  const quick = token("quick")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: {
            tasks: [
              { description: "Slow helper", prompt: `${slow}: take a long look.` },
              { description: "Quick helper", prompt: `${quick}: take a short look.` },
            ],
          },
        },
      ],
    },
    { match: ask, text: "Two helpers are working." },
    { match: slow, text: "Still looking.", hold: 90_000 },
    { match: quick, text: "Quick look done.", hold: 6_000 },
    { match: "<task-notification", text: "The quick helper finished; the slow one was stopped." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: start two helpers`)
  await waitForReply(page, "Two helpers are working.")
  const root = await rootSession(model)
  await expect.poll(async () => (await childTurns(model, root)).length).toBe(2)

  const panel = await openTasks(page)
  // The card of a batch is named after the prompt that started it.
  await openCard(panel, ask)
  const row = details(panel, "Slow helper")
  await row.getByRole("button", { name: "Stop", exact: true }).click()
  await expect(row.getByRole("status")).toHaveText("Stopped. Partial work has been kept.")

  await waitForReply(page, "The quick helper finished; the slow one was stopped.")
  const listed = await taskList(root, project)
  const byTitle = Object.fromEntries(listed.tasks.map((task) => [task.title, task.status]))
  expect(byTitle).toEqual({ "Slow helper": "stopped", "Quick helper": "completed" })
  // The stopped helper's held reply was cut off: it never got a second turn.
  const slowTurns = (await childTurns(model, root)).filter((hit) => lastUserText(hit.body).includes(slow))
  expect(slowTurns).toHaveLength(1)
})

test("a finished subagent continues with the user's message", async ({ page, model }) => {
  const project = await newProject("tasks-continue")
  const ask = token("once")
  const brief = token("brief")
  const more = token("more")
  await model.queue(
    {
      match: ask,
      tools: [{ name: "task", input: { description: "Count the files", prompt: `${brief}: count the files.` } }],
    },
    { match: ask, text: "Counting helper started." },
    { match: brief, text: "There is one file." },
    { match: "There is one file.", text: "The helper counted one file." },
    { match: more, text: "Its name is README.md." },
    { match: "Its name is README.md.", text: "The helper named the file." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: count the files with a helper`)
  await waitForReply(page, "The helper counted one file.")
  const root = await rootSession(model)

  const panel = await openTasks(page)
  await openCard(panel, "Count the files")
  const row = details(panel, "Count the files")
  await row.getByRole("button", { name: "Talk to this subagent", exact: true }).click()
  await expect(row).toContainText("This subagent has finished. Your message continues it in the background.")
  await row.getByRole("textbox", { name: "Message Count the files" }).fill(`${more}: name the file too`)
  await row.getByRole("button", { name: "Continue with this message", exact: true }).click()

  // The parent hears from it again, and its own session holds both answers.
  await waitForReply(page, "The helper named the file.")
  const turns = await childTurns(model, root)
  expect(turns).toHaveLength(2)
  expect(lastUserText(turns[1].body)).toContain(`${more}: name the file too`)
  // The same child session continued, with its first run in its history.
  expect(turns[1].session).toBe(turns[0].session)
  const listed = await taskList(root, project)
  expect(listed.tasks[0]).toMatchObject({ title: "Count the files", status: "completed" })
  const item = await openCard(panel, "Count the files")
  await item.getByRole("button", { name: "Open Count the files (Subagent, Done)" }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${listed.tasks[0].id}$`))
  await expect(answers(page).getByText("There is one file.")).toBeVisible()
  await expect(answers(page).getByText("Its name is README.md.")).toBeVisible()
})

// A restart stops a running subagent. Nothing resumes on its own: the session shows the interrupted dock, and the pane
// an Interrupted section, until the user resumes or dismisses them.
test.describe("subagents a restart interrupted", () => {
  async function interrupt(page: Page, model: ModelServer, name: string) {
    const project = await newProject(name)
    const ask = token("restart")
    const brief = token("brief")
    await model.queue(
      {
        match: ask,
        tools: [{ name: "task", input: { description: "Long survey", prompt: `${brief}: survey slowly.` } }],
      },
      { match: ask, text: "The long survey is running." },
      { match: brief, text: "Halfway there.", hold: 120_000 },
    )
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `${ask}: run a long survey`)
    await waitForReply(page, "The long survey is running.")
    const root = await rootSession(model)
    await expect.poll(async () => (await taskList(root, project)).tasks[0]?.status).toBe("running")
    await restartEngine()
    await page.reload()
    return { project, root, brief }
  }

  test("Resume all continues an interrupted subagent", async ({ page, model }) => {
    const { project, root } = await interrupt(page, model, "tasks-resume")
    await model.setDefault({ text: "Resumed and finished the survey." })
    const before = (await childTurns(model, root)).length

    const dock = page.locator('[data-component="session-interrupted-dock"]')
    await expect(dock).toContainText("1 subagent stopped when Vector restarted. Nothing resumes on its own.")
    const panel = await openTasks(page)
    const section = panel.getByRole("region", { name: "Interrupted when Vector restarted", exact: true })
    await expect(section.getByRole("heading", { name: "Interrupted when Vector restarted" })).toBeVisible()
    await expect(section).toContainText("Long survey")
    const interrupted = (await taskList(root, project)).tasks[0]
    expect(interrupted.status).toBe("stopped")
    expect(interrupted.interrupted?.cause).toBeTruthy()
    expect(interrupted.controls.resume).toBe(true)

    await dock.getByRole("button", { name: "Resume all", exact: true }).click()
    await expect(dock).toHaveCount(0)
    await expect.poll(async () => (await childTurns(model, root)).length).toBeGreaterThan(before)
    await expect
      .poll(async () => (await taskList(root, project)).tasks[0]?.status, { timeout: 30_000 })
      .toBe("completed")
    const resumed = (await taskList(root, project)).tasks[0]
    expect(resumed.interrupted?.resumedAt).toBeGreaterThan(0)
    await expect(section).toHaveCount(0)
    // Its report reaches the main agent, which answers it.
    await expect
      .poll(async () => (await model.chats()).some((hit) => lastUserText(hit.body).includes("<task-notification")))
      .toBe(true)
    await waitForReply(page, "Resumed and finished the survey.")
  })

  test("Dismiss hides the interrupted dock and nothing resumes", async ({ page, model }) => {
    const { project, root } = await interrupt(page, model, "tasks-dismiss")
    const before = (await childTurns(model, root)).length

    const dock = page.locator('[data-component="session-interrupted-dock"]')
    await expect(dock).toContainText("1 subagent stopped when Vector restarted. Nothing resumes on its own.")
    await dock.getByRole("button", { name: "Dismiss", exact: true }).click()
    await expect(dock).toHaveCount(0)

    // Still dismissed after a reload, and the subagent never ran again.
    await page.reload()
    await expect(transcript(page).locator('[data-component="user-message"]').first()).toBeVisible()
    await expect(page.locator('[data-component="session-interrupted-dock"]')).toHaveCount(0)
    expect((await childTurns(model, root)).length).toBe(before)
    expect((await taskList(root, project)).tasks[0]).toMatchObject({ title: "Long survey", status: "stopped" })
  })
})
