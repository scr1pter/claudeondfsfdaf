import { readFile } from "node:fs/promises"
import path from "node:path"
import { signature } from "../../utils/app"
import {
  README,
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  pickMode,
  test,
  waitForReply,
} from "../helpers"
import { answerTrustWhenAsked, engineJSON, openSessionID, sessionMessages, writeFiles } from "./support"

// Feature 8: slash commands. The composer's "/" lists the engine's commands (built-in /init and /review, a project's own
// .vector/command files once the project is trusted) beside the app's own; choosing one sends it to the engine, which
// expands its template with the arguments.

const GREET = "---\ndescription: Greet someone by name\n---\nSay hi to $ARGUMENTS and nothing else.\n"

type Command = { name: string; description?: string; source?: string }
type Trust = { trusted: boolean; ignored: boolean; settings: boolean }

async function openSlash(page: Parameters<typeof composer>[0], text = "/") {
  await composer(page).click()
  await page.keyboard.type(text)
}

test("a trusted project's own command is offered and runs with what is typed after it", async ({ page, model }) => {
  const project = await newProject("slash-greet")
  await writeFiles(project, { ".vector/command/greet.md": GREET })
  await model.text("Hi Ada, from the greet command.")
  // The session view asks about the project's own settings; the user trusts it.
  const trust = await answerTrustWhenAsked(page, "trust")
  await openProject(page, project)
  await newSession(page)
  await trust.answered()
  await expect.poll(async () => (await engineJSON<Trust>("/config/trust", project)).trusted).toBe(true)
  // Trusted, the engine reads the project's command file.
  await expect
    .poll(async () => (await engineJSON<Command[]>("/command", project)).map((command) => command.name))
    .toContain("greet")

  await openSlash(page)
  const greet = page.locator('[data-slash-id="custom.greet"]')
  await expect(greet).toContainText("/greet")
  await expect(greet).toContainText("Greet someone by name")
  // The new design has words of its own for the engine's two.
  const design = await signature(page)
  await expect(page.locator('[data-slash-id="custom.init"]')).toContainText(
    design ? "Set up AGENTS.md for this repository" : "guided AGENTS.md setup",
  )
  await expect(page.locator('[data-slash-id="custom.review"]')).toContainText(
    design ? "Review the current changes" : "review changes",
  )
  // Typing narrows the list to what matches.
  await page.keyboard.type("gre")
  await expect(greet).toBeVisible()
  await expect(page.locator('[data-slash-id="custom.init"]')).toHaveCount(0)
  await expect(page.locator('[data-slash-id="custom.review"]')).toHaveCount(0)

  // Choosing it puts the command in the composer for its arguments.
  await greet.click()
  await expect(composer(page)).toContainText("/greet")
  await page.keyboard.type("Ada")
  await page.keyboard.press("Enter")
  await waitForReply(page, "Hi Ada, from the greet command.")

  // The model got the template with the arguments in place of $ARGUMENTS.
  const chats = await model.chats()
  expect(chats).toHaveLength(1)
  expect(lastUserText(chats[0].body)).toContain("Say hi to Ada and nothing else.")
  // The session keeps it as the user's message.
  const messages = await sessionMessages(await openSessionID(page))
  const user = messages.find((message) => message.info.role === "user")
  expect(user?.parts.some((part) => part.type === "text" && part.text?.includes("Say hi to Ada"))).toBe(true)
})

test("an untrusted project's own command is neither loaded nor offered", async ({ page, model }) => {
  const project = await newProject("slash-untrusted")
  await writeFiles(project, { ".vector/command/greet.md": GREET })
  const trust = await answerTrustWhenAsked(page, "not now")
  await openProject(page, project)
  await newSession(page)
  await trust.answered()
  expect(await engineJSON<Trust>("/config/trust", project)).toMatchObject({ trusted: false, ignored: true, settings: true })
  await openSlash(page)
  // The engine's own commands are there; the project's is not.
  await expect(page.locator('[data-slash-id="custom.init"]')).toBeVisible()
  await expect(page.locator('[data-slash-id="custom.greet"]')).toHaveCount(0)
  await page.keyboard.type("greet")
  await expect(
    page
      .getByText("No matching commands", { exact: true })
      .or(page.getByRole("listbox", { name: "Commands" }).getByText("No commands match", { exact: true })),
  ).toBeVisible()
  const names = (await engineJSON<Command[]>("/command", project)).map((command) => command.name)
  expect(names).toEqual(expect.arrayContaining(["init", "review"]))
  expect(names).not.toContain("greet")
  expect(await model.hits()).toEqual([])
})

test("/init has the agent write the project's AGENTS.md", async ({ page, model }) => {
  const project = await newProject("slash-init")
  const agents = "# AGENTS.md\n\n- Run the tests from the package folder.\n"
  await model.queue(
    { tools: [{ name: "write", input: { filePath: path.join(project, "AGENTS.md"), content: agents } }] },
    { text: "AGENTS.md is written." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await openSlash(page, "/init")
  await page.locator('[data-slash-id="custom.init"]').click()
  await page.keyboard.press("Enter")
  await waitForReply(page, "AGENTS.md is written.")

  expect(await readFile(path.join(project, "AGENTS.md"), "utf8")).toBe(agents)
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  // The init template, naming the repository it runs in.
  const prompt = lastUserText(chats[0].body)
  expect(prompt).toContain("Create or update `AGENTS.md` for this repository.")
  expect(prompt).toContain(`If \`AGENTS.md\` already exists at \`${project}\``)
})

test("/review runs a review subagent on the uncommitted changes and the agent reports back", async ({
  page,
  model,
}) => {
  const project = await newProject("slash-review")
  await writeFiles(project, { "README.md": `${README}\nA new line with a tpyo.\n` })
  await model.queue(
    { match: "You are a code reviewer", text: "Finding: README.md spells typo as tpyo." },
    { match: "Summarize the task tool output", text: "The review found one typo in README.md." },
  )
  await openProject(page, project)
  await newSession(page)
  await openSlash(page, "/review")
  await page.locator('[data-slash-id="custom.review"]').click()
  await page.keyboard.press("Enter")
  await waitForReply(page, "The review found one typo in README.md.")

  const sessionID = await openSessionID(page)
  // A subagent of the session got the review template, with no arguments: review what is uncommitted.
  const hits = await model.hits()
  const review = hits.filter((hit) => hit.kind === "chat" && hit.parent === sessionID)
  expect(review.length).toBeGreaterThanOrEqual(1)
  expect(lastUserText(review[0].body)).toContain("You are a code reviewer")
  expect(lastUserText(review[0].body)).toContain("Review all uncommitted changes")
  // The session itself was asked once, to sum up the subagent's report.
  const chats = await model.chats()
  expect(chats).toHaveLength(1)
  expect(lastUserText(chats[0].body)).toContain("Summarize the task tool output above")
  const children = await engineJSON<{ id: string }[]>(`/session/${sessionID}/children`)
  expect(children).toHaveLength(1)
  const child = await sessionMessages(children[0].id)
  expect(
    child.some((message) => message.parts.some((part) => part.text === "Finding: README.md spells typo as tpyo.")),
  ).toBe(true)
})
