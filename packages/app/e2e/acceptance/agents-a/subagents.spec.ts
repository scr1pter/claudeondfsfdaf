import { appendFileSync } from "node:fs"
import {
  answers,
  expect,
  messagesOf,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  textOf,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import {
  allText,
  childTurns,
  concurrentEngine,
  lastUserText,
  openCard,
  openTasks,
  rootSession,
  sessionChildren,
  taskList,
  token,
  toolDescription,
  toolNames,
} from "./support"

// Feature 28: subagents through the task tool. The scripted main agent calls `task`; the engine starts a child session
// whose turns reach the same scripted model with the parent's session in a header, and the child's report comes back
// to the parent. Every reply is matched to the prompt it answers, so the parent's and the child's turns never take each
// other's replies.

test("a background general subagent works its brief and its report comes back to the parent", async ({
  page,
  model,
}) => {
  const project = await newProject("agents-background")
  const ask = token("delegate")
  const brief = token("brief")
  const report = token("report")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: { description: "Survey the readme", prompt: `${brief}: read README.md and say what it names.` },
        },
      ],
    },
    { match: ask, text: "One helper is surveying the readme." },
    { match: brief, text: `${report}: the README names the acceptance project.` },
    { match: report, text: "The helper says the README names the acceptance project." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: hand the README survey to a helper`)
  await waitForReply(page, "The helper says the README names the acceptance project.")

  // The timeline shows where the subagent started, as a chip that opens it in Background tasks.
  const chip = transcript(page).getByRole("button", { name: /Survey the readme.*Show in Background tasks/ })
  await expect(chip).toBeVisible()

  // The main agent was offered the task tool, with general among the agent types it may launch.
  const root = await rootSession(model)
  const parentTurns = await model.chats()
  expect(toolNames(parentTurns[0])).toContain("task")
  expect(toolDescription(parentTurns[0], "task")).toMatch(/^- general:/m)

  // The engine made one child session under the parent, and its only turn was the brief.
  const children = await sessionChildren(root)
  expect(children).toHaveLength(1)
  expect(children[0].parentID).toBe(root)
  const turns = await childTurns(model, root)
  expect(turns.map((hit) => hit.session)).toEqual([children[0].id])
  expect(lastUserText(turns[0].body)).toContain(brief)
  // A child sees its brief, not the parent's conversation.
  expect(allText(turns[0])).not.toContain(ask)

  // The task ended as completed, in the background, as a general subagent.
  const listed = await taskList(root, project)
  expect(listed.tasks).toHaveLength(1)
  expect(listed.tasks[0]).toMatchObject({
    id: children[0].id,
    source: "subagent",
    status: "completed",
    title: "Survey the readme",
    background: true,
  })

  // The parent's last turn was the automated notification carrying the child's report.
  const notified = parentTurns.at(-1)!
  expect(lastUserText(notified.body)).toContain("<task-notification")
  expect(lastUserText(notified.body)).toContain(`${report}: the README names the acceptance project.`)

  // Clicking the chip shows the finished subagent in Background tasks.
  await chip.click()
  const panel = await openTasks(page)
  const item = await openCard(panel, "Survey the readme")
  await expect(item.getByRole("button", { name: /^Open Survey the readme \(Subagent, Done\)$/ })).toBeVisible()
})

test("a specialist subagent runs as that specialist with its own tools", async ({ page, model }) => {
  const project = await newProject("agents-specialist")
  const ask = token("explore")
  const brief = token("map")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: {
            description: "Map the project files",
            prompt: `${brief}: list the files at the top of the repository.`,
            subagent_type: "explore",
            background: false,
          },
        },
      ],
    },
    { match: brief, text: "Only README.md is at the top." },
    { match: ask, text: "The explorer found only README.md." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `${ask}: have the explore specialist map the files`)
  await waitForReply(page, "The explorer found only README.md.")

  const root = await rootSession(model)
  const turns = await childTurns(model, root)
  expect(turns).toHaveLength(1)
  // Explore is read-only: it may read and search, never write or edit.
  const tools = toolNames(turns[0])
  expect(tools).toEqual(expect.arrayContaining(["read", "grep", "glob"]))
  expect(tools).not.toContain("write")
  expect(tools).not.toContain("edit")

  const listed = await taskList(root, project)
  expect(listed.tasks).toHaveLength(1)
  expect(listed.tasks[0]).toMatchObject({ agent: "explore", status: "completed", title: "Map the project files" })

  // In the foreground, the report reached the parent as the task tool's own result in the same turn.
  const parent = await model.chats()
  expect(parent).toHaveLength(2)
  const result = messagesOf(parent[1].body).findLast((message) => message.role === "tool")
  expect(textOf(result)).toContain(`<task id="${listed.tasks[0].id}" state="completed">`)
  expect(textOf(result)).toContain("Only README.md is at the top.")

  // The pane marks it a specialist (a dot rather than a square) by name.
  const panel = await openTasks(page)
  const item = await openCard(panel, "Map the project files")
  await expect(
    item.getByRole("button", { name: /^Open Map the project files \(Subagent specialist, Done\)$/ }),
  ).toBeVisible()
})

// The main agent's next request must reach the model while the subagent's held reply is still open.
test.describe("on an engine whose model takes several requests at once", () => {
  test.afterAll(() => restartEngine())

  // Repro: send a prompt whose model reply calls task with background: false, and hold the subagent's first model reply
  // (15s). While it is held, GET /experimental/session/<root>/tasks answers controls.background: true for it, and the
  // app's own board fetches that answer, yet the task chip in the transcript never shows Move to background, so the
  // user cannot free the main agent. app-task-lists.log in the test's results records each task list the app fetched.
  test("Move to background frees the main agent from a foreground subagent", async ({ page, model }) => {
    test.fail(true, "bug: Move to background never appears for a running foreground subagent the engine offers to move")
    // Every task list the app's board fetched, to tell a stale board from a bad merge.
    const fetched = test.info().outputPath("app-task-lists.log")
    page.on("response", (response) => {
      if (!/\/experimental\/session\/[^/]+\/tasks\b/.test(response.url())) return
      void response
        .json()
        .then((body: { tasks?: { title: string; status: string; controls: unknown }[] }) =>
          appendFileSync(fetched, `${new Date().toISOString()} app ${JSON.stringify(body.tasks)}\n`),
        )
        .catch(() => undefined)
    })
    await concurrentEngine()
    const project = await newProject("agents-promote")
    const ask = token("wait")
    const brief = token("slow")
    const report = token("slow-report")
    await model.queue(
      {
        match: ask,
        tools: [
          {
            name: "task",
            input: { description: "Slow survey", prompt: `${brief}: take your time and report.`, background: false },
          },
        ],
      },
      // Held, so the subagent is still working when the user moves it.
      { match: brief, text: `${report}: done slowly.`, hold: 15_000 },
      { match: ask, text: "I moved on while the survey runs." },
      { match: report, text: "The slow survey reported back." },
    )
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `${ask}: run a slow survey and wait for it`)

    // The engine offers the move for the running foreground subagent, and the chip shows it.
    const root = await rootSession(model)
    await expect.poll(async () => (await taskList(root, project)).tasks[0]?.controls.background ?? false).toBe(true)
    appendFileSync(fetched, `${new Date().toISOString()} engine offers background to the test's own request\n`)
    const move = transcript(page).getByRole("button", { name: "Move to background", exact: true })
    await expect(move).toBeVisible()
    // While the subagent blocks it, the main agent has asked the model only once.
    expect(await model.chats()).toHaveLength(1)
    await move.click()

    // The main agent continues at once, before the subagent's held reply ends.
    await expect(answers(page).getByText("I moved on while the survey runs.")).toBeVisible()
    const running = await taskList(root, project)
    expect(running.tasks[0]).toMatchObject({ title: "Slow survey", background: true })
    expect(["running", "completed"]).toContain(running.tasks[0].status)

    // Its report later arrives as a notification and the main agent answers it.
    await waitForReply(page, "The slow survey reported back.")
    const parent = await model.chats()
    expect(lastUserText(parent.at(-1)!.body)).toContain(`${report}: done slowly.`)
    await waitForIdle(page)
  })
})
