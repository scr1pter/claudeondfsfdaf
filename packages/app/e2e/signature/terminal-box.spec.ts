// A message box in terminal mode runs what Enter finds in it. Words that a button puts there are for the agent, so the
// box is a message box again with them; only a terminal command that is undone comes back for the terminal. The places
// with a spec of their own: composer-handoff (Ask the agent, Fix), chat-finding, terminal-failure (Send to agent),
// workflow-dialogs, browser-inspect (a pick and its note), composer (dictation), session-docks (undo beside a command
// that was not sent yet).
import { expect, test, type Page } from "../utils/test"
import {
  assistantMessage,
  child,
  composer,
  openFinished,
  openTasks,
  posts,
  rootID,
  session,
  setup,
  submitButton,
  task,
  userMessage,
  type Setup,
} from "../utils/multiagent"
import { seedSignature } from "./flag"

const ask = "Rewrite the parser"
const command = "npm test"

/** A command the person ran in the terminal, as the engine stores it: no words of theirs, and the command as answer. */
function ran(id: string, line: string) {
  const answer = `${id.slice(0, -4)}answer`
  return [
    {
      ...userMessage(rootID, id, ""),
      parts: [
        {
          id: `prt_${id}`,
          sessionID: rootID,
          messageID: id,
          type: "text",
          text: "The following tool was executed by the user",
          synthetic: true,
        },
      ],
    },
    assistantMessage(rootID, answer, id, [
      {
        id: `prt_${answer}`,
        type: "tool",
        tool: "bash",
        callID: `call_${id}`,
        state: {
          status: "completed",
          input: { command: line },
          output: "ok",
          title: "",
          metadata: { output: "ok", description: "" },
          time: { start: 1700000001000, end: 1700000002000 },
        },
      },
    ]),
  ]
}

async function open(page: Page, on: boolean, input: Setup = {}) {
  const app = await setup(page, input)
  await seedSignature(page, { on, settings: { general: { newLayoutDesigns: true } } })
  await app.open()
  const sent = () => posts(app.capture.session, /\/(?:shell|prompt_async)$/)
  return {
    ...app,
    sent: () => sent().map((item) => item.path.split("/").at(-1)),
    last: () => JSON.stringify(sent().at(-1)?.body),
  }
}

/** The box as it is while what is in it goes to the terminal. */
const terminal = (page: Page) =>
  composer(page).and(
    page.locator('[aria-placeholder^="Run a terminal command"], [aria-label^="Run a terminal command"]'),
  )

async function halfTyped(page: Page) {
  await composer(page).click()
  await page.keyboard.type("!git status")
  await expect(terminal(page)).toHaveText("git status")
}

for (const on of [true, false]) {
  const design = on ? "Signature" : "the older design"

  test(`${design}: an undone terminal command is back for the terminal, and makes room for the message before it`, async ({
    page,
  }) => {
    const app = await open(page, on, {
      messages: {
        [rootID]: [
          userMessage(rootID, "msg_0001_user", ask),
          assistantMessage(rootID, "msg_0001_vector", "msg_0001_user", [
            { id: "prt_0001_vector", type: "text", text: "Done." },
          ]),
          ...ran("msg_0002_user", command),
        ],
      },
    })
    await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      const info = session(rootID, "Ship the parser rewrite", { revert: route.request().postDataJSON() })
      await route.fulfill({ json: info, headers: { "access-control-allow-origin": "*" } })
      await app.send("session.updated", { sessionID: rootID, info })
    })
    await composer(page).click()
    await page.keyboard.type("/undo")
    await expect(page.locator('[data-slash-id="session.undo"]')).toBeVisible()
    await page.keyboard.press("Enter")
    await expect(terminal(page)).toHaveText(command)

    // The message before it comes back as a message, and the command that stood there is not mixed into it.
    await page.getByRole("button", { name: "Revert message", exact: true }).last().press("Enter")
    await expect(composer(page)).toHaveText(ask)
    await expect(terminal(page)).toHaveCount(0)

    // Restored up to the command, it is the one that waits to be run.
    const dock = page.locator('[data-component="session-revert-dock"]')
    const rows = dock.getByRole("button", { name: /^Restore message/ })
    if (!(await rows.count())) await dock.getByRole("button").first().click()
    // Each row says what it brings back: a command has no words of its own, so it is the command.
    await expect(dock).toContainText(ask)
    await expect(dock).toContainText(command)
    await expect(dock).not.toContainText(/attachment/i)
    if (on) await expect(rows.last()).toHaveAccessibleName(`Restore message: ${command}`)
    await rows.first().click()
    await expect(terminal(page)).toHaveText(command)

    await composer(page).click()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await expect.poll(app.sent).toEqual(["shell"])
    expect(app.last()).toContain(command)
  })

  test(`${design}: in Plan mode an undone terminal command waits in the history, for what is sent goes to the agent`, async ({
    page,
  }) => {
    const app = await open(page, on, { messages: { [rootID]: ran("msg_0002_user", command) } })
    const mode = async (name: string) => {
      await page.locator('[data-action="prompt-mode"]').click()
      // Buttons in today's menu, radio rows in the new design's.
      await page
        .getByRole("group", { name: "Mode" })
        .getByRole("button", { name: new RegExp(`^${name}`) })
        .or(page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }))
        .click()
      await expect(page.locator('[data-action="prompt-mode"]')).toContainText(name)
    }
    await mode("Plan")
    await composer(page).click()
    await page.keyboard.type("/undo")
    await expect(page.locator('[data-slash-id="session.undo"]')).toBeVisible()
    const undone = page.waitForResponse((response) => /\/revert$/.test(new URL(response.url()).pathname))
    await page.keyboard.press("Enter")
    await undone
    await expect(composer(page)).toHaveText("")
    await expect(terminal(page)).toHaveCount(0)
    await mode("Manual")
    await composer(page).click()
    await page.keyboard.type("!")
    await page.keyboard.press("ArrowUp")
    await expect(terminal(page)).toHaveText(command)
    expect(app.sent()).toEqual([])
  })

  test(`${design}: "Ask Vector to continue it" on a helper's card is a message, also over a command half typed`, async ({
    page,
  }) => {
    const finished = task({
      id: "ses_finished_footer",
      title: "Audit the footer",
      agent: "explore",
      status: "completed",
      startedAt: Date.now() - 120_000,
    })
    const app = await open(page, on, {
      capabilities: { backgroundSubagents: true, taskResume: true },
      sessions: [child(finished.id, "Audit the footer")],
      messages: { [rootID]: [userMessage(rootID, "msg_0001_user", ask)] },
      taskList: () => ({ tasks: [finished], truncated: false }),
    })
    await halfTyped(page)
    const footer = await openFinished(await openTasks(page), "Audit the footer")
    await footer.getByRole("button", { name: "Talk to this subagent", exact: true }).click()
    await footer.getByRole("button", { name: "Ask Vector to continue it", exact: true }).click()
    await expect(composer(page)).toContainText(/^git status\s*Continue "Audit the footer"/)
    await expect(terminal(page)).toHaveCount(0)
    await submitButton(page).click()
    await expect.poll(app.sent).toEqual(["prompt_async"])
    expect(app.last()).toContain("Audit the footer")
  })
}
