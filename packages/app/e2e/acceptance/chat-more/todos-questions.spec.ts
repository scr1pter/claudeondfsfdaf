import type { Page } from "@playwright/test"
import {
  expect,
  harness,
  messagesOf,
  newSession,
  openProject,
  questionTakesAnswer,
  sendPrompt,
  test,
  textOf,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { engineJSON, openSessionID, sessionMessages } from "./support"

// Feature 10: the agent's to-do list and its questions. A todowrite call fills the todo dock above the composer while
// the agent works; a question call replaces the composer with the question dock until it is answered or dismissed, and
// the answer goes back to the model as the tool's result.

const TODOS = [
  { content: "Read the style guide", status: "completed", priority: "high" },
  { content: "Ask which indentation to use", status: "in_progress", priority: "high" },
  { content: "Reformat the files", status: "pending", priority: "medium" },
]

const INDENTATION = {
  header: "Indentation",
  question: "Which indentation should the files use?",
  options: [
    { label: "Tabs", description: "One tab per level" },
    { label: "Spaces", description: "Two spaces per level" },
  ],
}

type Todo = { content: string; status: string; priority: string }
type QuestionRequest = { id: string; sessionID: string; questions: { question: string }[] }

const question = (page: Page) => page.locator('[data-component="session-question-dock"]')

test("the todo dock follows the agent's list and the chosen answer reaches the model", async ({ page, model }) => {
  await model.queue(
    // Held open after the list is written, so the dock shows while the agent is still working.
    { tools: [{ name: "todowrite", input: { todos: TODOS } }], hold: 8_000 },
    { tools: [{ name: "question", input: { questions: [INDENTATION] } }] },
    { tools: [{ name: "todowrite", input: { todos: TODOS.map((todo) => ({ ...todo, status: "completed" })) } }] },
    { text: "Reformatted with two spaces." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Reformat the project's files, and ask me which indentation to use first")

  const dock = page.locator('[data-component="session-todo-dock"]')
  await expect(dock.getByLabel("1 of 3 todos completed")).toBeVisible()
  await expect(dock.locator('[data-state="completed"]')).toHaveCount(1)
  await expect(dock.locator('[data-state="in_progress"]')).toHaveCount(1)
  await expect(dock.locator('[data-state="pending"]')).toHaveCount(1)
  await expect(dock.locator('[data-state="pending"]')).toContainText("Reformat the files")
  const sessionID = await openSessionID(page)
  expect(await engineJSON<Todo[]>(`/session/${sessionID}/todo`)).toEqual(TODOS)

  // The question takes the composer's place, with its options.
  const dockPrompt = question(page)
  await expect(dockPrompt.getByText("Which indentation should the files use?")).toBeVisible()
  await expect(dockPrompt.getByRole("radio", { name: /Tabs/ })).toBeVisible()
  await expect(dockPrompt.getByRole("radio", { name: /Spaces/ })).toContainText("Two spaces per level")
  const pending = await engineJSON<QuestionRequest[]>("/question", harness().project)
  expect(pending.filter((request) => request.sessionID === sessionID)).toHaveLength(1)

  await questionTakesAnswer(page)
  await dockPrompt.getByRole("radio", { name: /Spaces/ }).click()
  await expect(dockPrompt.getByRole("radio", { name: /Spaces/ })).toHaveAttribute("aria-checked", "true")
  await dockPrompt.getByRole("button", { name: "Submit" }).click()
  await expect(dockPrompt).toBeHidden()
  await waitForReply(page, "Reformatted with two spaces.")

  // The answer went back as the question's result.
  const chats = await model.chats()
  expect(chats).toHaveLength(4)
  const result = messagesOf(chats[2].body).at(-1)
  expect(result?.role).toBe("tool")
  expect(textOf(result)).toContain('"Which indentation should the files use?"="Spaces"')
  expect(
    (await engineJSON<QuestionRequest[]>("/question", harness().project)).filter(
      (request) => request.sessionID === sessionID,
    ),
  ).toEqual([])
  // Every item is done, and with the turn over the dock is gone.
  expect((await engineJSON<Todo[]>(`/session/${sessionID}/todo`)).map((todo) => todo.status)).toEqual([
    "completed",
    "completed",
    "completed",
  ])
  await expect(dock).toHaveCount(0)
})

test("dismissing the agent's question ends the turn without an answer", async ({ page, model }) => {
  await model.queue({ tools: [{ name: "question", input: { questions: [INDENTATION] } }] }, { text: "Not reached." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Reformat the files after asking me which indentation to use")
  const dockPrompt = question(page)
  await expect(dockPrompt.getByText("Which indentation should the files use?")).toBeVisible()
  await questionTakesAnswer(page)
  await dockPrompt.getByRole("button", { name: "Dismiss" }).click()
  await expect(dockPrompt).toBeHidden()
  await waitForIdle(page)

  // A dismissal is a refusal, like a denied permission: the model is not asked again.
  expect(await model.chats()).toHaveLength(1)
  expect(await model.pending()).toBe(1)
  const sessionID = await openSessionID(page)
  const parts = (await sessionMessages(sessionID)).flatMap((message) => message.parts)
  const asked = parts.find((part) => part.type === "tool" && part.tool === "question")
  expect(asked?.state?.status).toBe("error")
  expect(
    (await engineJSON<QuestionRequest[]>("/question", harness().project)).filter(
      (request) => request.sessionID === sessionID,
    ),
  ).toEqual([])
})

test("several questions: a typed answer, several choices, and Back to change one", async ({ page, model }) => {
  const checks = {
    header: "Checks",
    question: "Which checks should run after the reformat?",
    multiple: true,
    options: [
      { label: "Lint", description: "Run the linter" },
      { label: "Test", description: "Run the tests" },
      { label: "Build", description: "Build the app" },
    ],
  }
  await model.queue(
    { tools: [{ name: "question", input: { questions: [INDENTATION, checks] } }] },
    { text: "Three spaces it is, then lint and test." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Plan the reformat; ask me about indentation and checks")
  const dockPrompt = question(page)
  await expect(dockPrompt.getByText("Which indentation should the files use?")).toBeVisible()

  // A typed answer instead of an option.
  await questionTakesAnswer(page)
  await dockPrompt.getByRole("radio", { name: /Type your own answer/ }).click()
  await dockPrompt.locator('[data-slot="question-custom-input"]').fill("Three spaces")
  await dockPrompt.locator('[data-slot="question-custom-input"]').press("Enter")
  await dockPrompt.getByRole("button", { name: "Next" }).click()

  await expect(dockPrompt.getByText("Which checks should run after the reformat?")).toBeVisible()
  await dockPrompt.getByRole("checkbox", { name: /Lint/ }).click()
  await dockPrompt.getByRole("checkbox", { name: /Build/ }).click()
  // Back shows the first answer kept; then change the second. A page that has just turned takes no answer yet.
  await questionTakesAnswer(page)
  await dockPrompt.getByRole("button", { name: "Back" }).click()
  await expect(dockPrompt.getByText("Which indentation should the files use?")).toBeVisible()
  await expect(dockPrompt.locator('[data-slot="question-option"][data-custom="true"]')).toHaveAttribute(
    "aria-checked",
    "true",
  )
  await questionTakesAnswer(page)
  await dockPrompt.getByRole("button", { name: "Next" }).click()
  await dockPrompt.getByRole("checkbox", { name: /Build/ }).click()
  await dockPrompt.getByRole("checkbox", { name: /Test/ }).click()
  await questionTakesAnswer(page)
  await dockPrompt.getByRole("button", { name: "Submit" }).click()
  await waitForReply(page, "Three spaces it is, then lint and test.")

  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  const result = textOf(messagesOf(chats[1].body).at(-1))
  expect(result).toContain('"Which indentation should the files use?"="Three spaces"')
  expect(result).toContain('"Which checks should run after the reformat?"="Lint, Test"')
})
