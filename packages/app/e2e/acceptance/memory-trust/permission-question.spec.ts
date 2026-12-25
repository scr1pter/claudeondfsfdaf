import { existsSync } from "node:fs"
import path from "node:path"
import type { Page } from "@playwright/test"
import { readPermission, signature } from "../../utils/app"
import { submitButton } from "../chat-core/support"
import {
  answerPermission,
  expect,
  harness,
  lastUserText,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import {
  answer,
  answerButton,
  answerElsewhere,
  ask,
  asked,
  bash,
  calls,
  dock,
  toasts,
  toolResults,
  waiting,
} from "./support-c"

// Feature 61, the permission question above the message box: what each answer does, that an answer only ever goes to
// the question on screen, and what a waiting question goes through (another window, Stop, a reload, an engine restart).
// What Allow always saves and which rules ask at all is permission-rules.spec.ts.

// The model server takes a subagent's request beside its conversation's, so both can wait for an answer.
test.beforeAll(() =>
  restartEngine({
    config: {
      permission: { bash: "ask", webfetch: "ask" },
      provider: { scripted: { options: { concurrency: 4 } } },
    },
  }),
)
test.afterAll(() => restartEngine())

const made = (project: string) =>
  ["one", "two", "three"].filter((name) => existsSync(path.join(project, `${name}.txt`)))
const three = [bash("touch one.txt"), bash("touch two.txt"), bash("touch three.txt")]

/**
 * Clicks at a point of the page as soon as `text` stands in the question, as a second click of a double click or one
 * already on its way does. Returns the button that stood there.
 */
function clickWhenAsked(page: Page, point: { x: number; y: number }, text: string) {
  return page.evaluate(
    ({ point, text }) =>
      new Promise<string>((resolve) => {
        const hit = () => {
          const shown = document.querySelector('[data-kind="permission"], [data-vxs-composer="permission"]')
          if (!shown?.textContent?.includes(text)) return false
          const met = document.elementFromPoint(point.x, point.y)
          // A disabled button of the new design lets the pointer through, so the button is found by its place.
          const button = [...document.querySelectorAll("button")].find((item) => {
            const box = item.getBoundingClientRect()
            return (
              (item === met || item.contains(met) || shown.contains(item)) &&
              box.left <= point.x &&
              point.x <= box.right &&
              box.top <= point.y &&
              point.y <= box.bottom
            )
          })
          resolve(button?.textContent?.trim() || button?.getAttribute("aria-label") || "nothing")
          if (met instanceof HTMLElement) met.click()
          return true
        }
        if (hit()) return
        const observer = new MutationObserver(() => {
          // The next frame: the question is painted and its place is final.
          if (document.body.textContent?.includes(text)) requestAnimationFrame(() => hit() && observer.disconnect())
        })
        observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      }),
    { point, text },
  )
}

async function middle(button: ReturnType<typeof answerButton>) {
  const box = (await button.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test.describe("each answer", () => {
  test("Allow once runs the command it shows, once: the same command asks again", async ({ page, model }) => {
    const project = await newProject("question-once")
    await model.queue({ tools: [bash("touch one.txt")] }, { tools: [bash("touch one.txt")] }, { text: "Ran." })
    const id = await ask(page, project, "Touch it twice")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const [first] = await waiting(project)
    await answer(page, "Allow once")
    await expect.poll(async () => (await waiting(project)).filter((item) => item.id !== first!.id)).toHaveLength(1)
    await expect(asked(page)).toHaveText(["touch one.txt"])
    expect((await calls(id)).map((call) => call.status)).toEqual(["completed", "running"])
    await answerPermission(page, "once")
    await waitForReply(page, "Ran.")
    expect((await calls(id)).map((call) => call.status)).toEqual(["completed", "completed"])
  })

  test("Deny runs nothing, ends the turn and takes the session's other questions with it", async ({ page, model }) => {
    const project = await newProject("question-deny")
    await model.queue({ tools: three }, { text: "Never said." })
    const id = await ask(page, project, "Make three files")
    await expect.poll(async () => (await waiting(project)).length).toBe(3)
    await answerPermission(page, "deny")
    await waitForIdle(page)
    expect(await waiting(project)).toEqual([])
    expect(made(project)).toEqual([])
    expect((await calls(id)).map((call) => call.error)).toEqual(
      three.map(() => "The user rejected permission to use this specific tool call."),
    )
    expect(await model.pending()).toBe(1)
    // The next message works, and the model hears what became of each call.
    await model.reset()
  })

  test("a no with a note runs nothing and tells the model the note, and the turn goes on", async ({ page, model }) => {
    const project = await newProject("question-note")
    await model.queue({ tools: [bash("touch one.txt")] }, { text: "I will use two.txt instead." })
    const id = await ask(page, project, "Make a file")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    // The app has no place to write the note; the terminal app and the route do.
    const note = 'Call it "two.txt" \u{1F642}\nnot one'
    const [request] = await waiting(project)
    expect((await answerElsewhere(project, request!.id, { reply: "reject", message: note })).status).toBe(200)
    await waitForReply(page, "I will use two.txt instead.")
    await expect(dock(page)).toHaveCount(0)
    expect(made(project)).toEqual([])
    const told = `The user rejected permission to use this specific tool call with the following feedback: ${note}`
    expect((await calls(id)).map((call) => call.error)).toEqual([told])
    expect(toolResults((await model.chats()).at(-1)!)).toEqual([told])
  })
})

test.describe("an answer goes to the question on screen", () => {
  test("three questions at once come one at a time, oldest first, each answer to the one shown", async ({
    page,
    model,
  }) => {
    const project = await newProject("question-three")
    await model.queue({ tools: three }, { text: "Made three." })
    await ask(page, project, "Make three files")
    await expect.poll(async () => (await waiting(project)).length).toBe(3)
    await expect(asked(page)).toHaveText(["touch one.txt"])
    await answer(page, "Allow once")
    await expect(asked(page)).toHaveText(["touch two.txt"])
    await expect.poll(() => made(project)).toEqual(["one"])
    expect((await waiting(project)).map((item) => item.patterns)).toEqual([["touch two.txt"], ["touch three.txt"]])
    await answer(page, "Allow once")
    await expect(asked(page)).toHaveText(["touch three.txt"])
    await expect.poll(() => made(project)).toEqual(["one", "two"])
    await answerPermission(page, "once")
    await waitForReply(page, "Made three.")
    expect(made(project)).toEqual(["one", "two", "three"])
  })

  for (const next of ["was waiting behind it", "is asked once it is answered"] as const)
    test(`the second click of a double click does not answer the question that ${next}`, async ({ page, model }) => {
      const project = await newProject("question-double")
      const behind = next === "was waiting behind it"
      await model.queue(...(behind ? [{ tools: three }] : three.map((tool) => ({ tools: [tool] }))), { text: "Made." })
      await ask(page, project, "Make three files")
      await expect.poll(async () => (await waiting(project)).length).toBe(behind ? 3 : 1)
      await readPermission(page)
      const point = await middle(answerButton(page, "Allow once"))
      const second = clickWhenAsked(page, point, "touch two.txt")
      await page.mouse.click(point.x, point.y)
      expect(await second).toBe("Allow once")
      // Long enough for a wrong answer to run its command.
      await page.waitForTimeout(1_500)
      expect(made(project)).toEqual(["one"])
      await expect(asked(page)).toHaveText(["touch two.txt"])
      // A click meant for it still works.
      await answer(page, "Allow once")
      await expect.poll(() => made(project)).toEqual(["one", "two"])
    })

  test("a question of the conversation that takes a subagent's place does not get the click meant for that one", async ({
    page,
    model,
  }) => {
    const project = await newProject("question-place")
    await model.queue(
      {
        match: "Have a helper make one",
        tools: [
          {
            name: "task",
            input: { description: "Make one", prompt: "HELPER-WORK: make one", subagent_type: "general" },
          },
        ],
      },
      { match: "HELPER-WORK", tools: [bash("touch one.txt")] },
      // Long enough for the subagent to ask first.
      { match: "Have a helper make one", tools: [bash("touch two.txt")], hold: 8_000 },
    )
    await ask(page, project, "Have a helper make one")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const second = clickWhenAsked(page, await middle(answerButton(page, "Allow once")), "touch two.txt")
    expect(await second).toBe("Allow once")
    await page.waitForTimeout(1_500)
    expect(made(project)).toEqual([])
    await expect(asked(page)).toHaveText(["touch two.txt"])
    await answer(page, "Allow once")
    await expect.poll(() => made(project)).toEqual(["two"])
    await expect(asked(page)).toHaveText(["touch one.txt"])
    await answerPermission(page, "deny")
  })

  test("Enter held down answers one question", async ({ page, model }) => {
    const project = await newProject("question-held")
    await model.queue({ tools: three }, { text: "Made." })
    await ask(page, project, "Make three files")
    await expect.poll(async () => (await waiting(project)).length).toBe(3)
    await readPermission(page)
    await answerButton(page, "Allow once").focus()
    await page.keyboard.down("Enter")
    await expect(asked(page)).toHaveText(["touch two.txt"])
    // The key repeats for as long as it is down.
    for (const _ of Array.from({ length: 40 })) {
      await page.keyboard.down("Enter")
      await page.waitForTimeout(30)
    }
    await page.keyboard.up("Enter")
    await page.waitForTimeout(500)
    expect((await waiting(project)).map((item) => item.patterns)).toEqual([["touch two.txt"], ["touch three.txt"]])
    expect(made(project)).toEqual(["one"])
  })

  test("once it takes an answer, the next click and the next Enter give it", async ({ page, model }) => {
    // Today's design counts half a second. The new one waits a little longer, and marks when that is over.
    const ready = async () => {
      if (await signature(page)) return expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
      await page.waitForTimeout(550)
    }
    const project = await newProject("question-prompt")
    await model.queue({ tools: three }, { text: "Made three." })
    await ask(page, project, "Make three files")
    await expect.poll(async () => (await waiting(project)).length).toBe(3)
    await expect(asked(page)).toHaveText(["touch one.txt"])
    await ready()
    const point = await middle(answerButton(page, "Allow once"))
    await page.mouse.click(point.x, point.y)
    await expect(asked(page)).toHaveText(["touch two.txt"])
    await ready()
    await page.mouse.click(point.x, point.y)
    await expect(asked(page)).toHaveText(["touch three.txt"])
    await answerButton(page, "Allow once").focus()
    await ready()
    await page.keyboard.press("Enter")
    await waitForReply(page, "Made three.")
    expect(made(project)).toEqual(["one", "two", "three"])
  })

  test("a click on its way to Stop does not allow a question that comes up in that moment", async ({ page, model }) => {
    const project = await newProject("question-stop-click")
    await model.queue({ text: "Thinking it over.", tools: [bash("touch one.txt")], hold: 1_500 }, { text: "Made." })
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Make a file")
    await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
    const second = clickWhenAsked(page, await middle(submitButton(page)), "touch one.txt")
    // The new design keeps the message box, and Stop, where they were; in the old one the question takes their place.
    expect(await second).toBe((await signature(page)) ? "Stop" : "Allow once")
    await page.waitForTimeout(1_500)
    expect(made(project)).toEqual([])
    expect((await waiting(project)).length).toBe((await signature(page)) ? 0 : 1)
  })

  test("a subagent's question shows in the conversation that started it, and the answer runs its command", async ({
    page,
    model,
  }) => {
    const project = await newProject("question-subagent")
    await model.queue(
      {
        match: "Have a helper make it",
        tools: [
          {
            name: "task",
            input: { description: "Make it", prompt: "HELPER-WORK: make one", subagent_type: "general" },
          },
        ],
      },
      { match: "HELPER-WORK", tools: [bash("touch one.txt")] },
      { match: "HELPER-WORK", text: "Helper made it." },
      { match: "Have a helper make it", text: "The helper made it." },
    )
    const id = await ask(page, project, "Have a helper make it")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const [request] = await waiting(project)
    expect(request!.sessionID).not.toBe(id)
    expect(made(project)).toEqual([])
    await answerPermission(page, "once")
    await waitForReply(page, "The helper made it.")
    expect(made(project)).toEqual(["one"])
    expect((await calls(request!.sessionID)).map((call) => call.status)).toEqual(["completed"])
  })

  for (const other of ["session", "repository"] as const)
    test(`two conversations wait, the second in another ${other}: each shows and answers its own`, async ({
      page,
      model,
    }) => {
      const first = await newProject(`question-two-${other}`)
      const second = other === "session" ? first : await newProject(`question-two-${other}-other`)
      await model.queue(
        { match: "First", tools: [bash("touch one.txt")] },
        { match: "Second", tools: [bash("touch two.txt")] },
        { match: "First", text: "First done." },
        { match: "Second", text: "Second done." },
      )
      await ask(page, first, "First asks")
      await expect(asked(page)).toHaveText(["touch one.txt"])
      const url = page.url()
      await ask(page, second, "Second asks")
      await expect(asked(page)).toHaveText(["touch two.txt"])
      await answerPermission(page, "once")
      await waitForReply(page, "Second done.")
      expect(made(second)).toEqual(["two"])
      expect((await waiting(first)).map((item) => item.patterns)).toEqual([["touch one.txt"]])
      await page.goto(url)
      await expect(asked(page)).toHaveText(["touch one.txt"])
      await answerPermission(page, "deny")
      expect(made(first)).toEqual(other === "session" ? ["two"] : [])
    })
})

test.describe("while a question waits", () => {
  test("answered in one window, it goes from the other", async ({ page, context, model }) => {
    const project = await newProject("question-windows")
    await model.queue({ tools: three.slice(0, 2) }, { text: "Made two." })
    await ask(page, project, "Make two files")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(asked(other)).toHaveText(["touch one.txt"])
    await answer(other, "Allow once")
    await expect(asked(other)).toHaveText(["touch two.txt"])
    await expect(asked(page)).toHaveText(["touch two.txt"])
    await answerPermission(page, "once")
    await waitForReply(page, "Made two.")
    await expect(dock(other)).toHaveCount(0)
    expect(made(project)).toEqual(["one", "two"])
  })

  test.describe("answered twice", () => {
    test.use({ allowedErrors: { "the second answer comes too late, on purpose": /404/ } })

    test("the first answer counts, and the second hears that it came too late", async ({ page, model }) => {
      const project = await newProject("question-late")
      await model.queue({ tools: [bash("touch one.txt")] }, { text: "Never said." })
      await ask(page, project, "Make a file")
      await expect(asked(page)).toHaveText(["touch one.txt"])
      const [request] = await waiting(project)
      // Another window's no arrives while this window's yes is on its way.
      await page.route(`**/permissions/${request!.id}*`, async (route) => {
        await answerElsewhere(project, request!.id, { reply: "reject" })
        await route.continue()
      })
      await answer(page, "Allow once")
      await expect(toasts(page)).toHaveText(/already answered/)
      await expect(toasts(page).filter({ hasText: "per_" })).toHaveCount(0)
      await expect(dock(page)).toHaveCount(0)
      await waitForIdle(page)
      expect(made(project)).toEqual([])
    })
  })

  test("a page loaded again shows every waiting question, and the answers still count", async ({ page, model }) => {
    const project = await newProject("question-reload")
    // A web fetch asks with less to tell than most: it once broke the whole folder's list.
    await model.queue(
      {
        tools: [
          { name: "webfetch", input: { url: "https://example.invalid/page", format: "text" } },
          bash("touch one.txt"),
        ],
      },
      { text: "Both done." },
    )
    const id = await ask(page, project, "Fetch and make a file")
    await expect.poll(async () => (await waiting(project)).length).toBe(2)
    await page.reload()
    await expect(dock(page)).toBeVisible()
    await expect(asked(page)).toHaveText(["https://example.invalid/page"])
    await answer(page, "Allow once")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    await answerPermission(page, "once")
    await waitForReply(page, "Both done.")
    expect((await calls(id)).map((call) => call.status)).toEqual(["error", "completed"])
    expect(made(project)).toEqual(["one"])
  })

  test("Stop takes the question back and runs nothing", async ({ page, model }) => {
    const project = await newProject("question-stop")
    await model.queue({ tools: three.slice(0, 2) }, { text: "Never said." })
    const id = await ask(page, project, "Make two files")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const waited = await waiting(project)
    // Today's design has no Stop while a question waits, only Deny: there it is another window's Stop.
    if (await signature(page)) await submitButton(page).click()
    else await fetch(new URL(`/session/${id}/abort`, harness().engine), { method: "POST" })
    await expect(dock(page)).toHaveCount(0)
    await waitForIdle(page)
    expect(await waiting(project)).toEqual([])
    // An answer that was already on its way finds nothing to approve.
    expect((await answerElsewhere(project, waited[0]!.id, { reply: "once" })).status).toBe(404)
    expect(made(project)).toEqual([])
    expect(await model.pending()).toBe(1)
  })

  test("an engine restart takes the question back, runs nothing, and the session goes on", async ({ page, model }) => {
    const project = await newProject("question-restart")
    await model.queue({ tools: [bash("touch one.txt")] }, { match: "Carry on", text: "Carried on." })
    const id = await ask(page, project, "Make a file")
    await expect(asked(page)).toHaveText(["touch one.txt"])
    const [request] = await waiting(project)
    await restartEngine({ config: { permission: { bash: "ask", webfetch: "ask" } } })
    expect(await waiting(project)).toEqual([])
    expect((await answerElsewhere(project, request!.id, { reply: "once" })).status).toBe(404)
    await page.reload()
    await expect(transcript(page).locator('[data-component="user-message"]')).toContainText("Make a file")
    await expect(dock(page)).toHaveCount(0)
    await sendPrompt(page, "Carry on")
    await waitForReply(page, "Carried on.")
    expect(made(project)).toEqual([])
    // The call's record stays as the stopped engine left it; the model hears that it was cut off.
    expect(toolResults((await model.chats()).at(-1)!)).toEqual(["[Tool execution was interrupted]"])
    expect(lastUserText((await model.chats()).at(-1)!.body)).toContain("Carry on")
  })
})

test.describe("what the question shows", () => {
  test("characters that hide or reorder part of a command are spelled out", async ({ page, model }) => {
    const project = await newProject("question-hidden")
    // A reader would see "echo "aexe.png"" and "echo xy".
    const command = 'echo "a\u202Egnp.exe\u202C" && echo x\u200By && echo \'one\ntwo\' && echo "\u001B[2Jz"'
    await model.queue({ tools: [bash(command)] }, { text: "Never said." })
    await ask(page, project, "Echo")
    await expect(dock(page)).toBeVisible()
    expect(await asked(page).allInnerTexts()).toEqual([
      'echo "a\\u{202e}gnp.exe\\u{202c}" && echo x\\u{200b}y && echo \'one\ntwo\' && echo "\\u{1b}[2Jz"',
    ])
    await answerPermission(page, "deny")
  })

  test("a very long command keeps its end within reach and the buttons on screen", async ({ page, model }) => {
    const project = await newProject("question-long")
    await model.queue(
      { tools: [bash(`echo ${"long ".repeat(3_000)}; ${"true; ".repeat(60)}rm -rf build`)] },
      { text: "Never said." },
    )
    await ask(page, project, "Echo a lot")
    await expect(asked(page)).toHaveText(/rm -rf build$/)
    // Whether the last letters of the command are on screen: what is drawn where they are is the command itself.
    const end = () =>
      asked(page).evaluate((line) => {
        const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode()!
        const range = document.createRange()
        range.setStart(text, text.textContent!.length - 3)
        range.setEnd(text, text.textContent!.length)
        const box = range.getBoundingClientRect()
        return line.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })
    expect(await end()).toBe(false)
    for (const answer of ["Deny", "Allow always", "Allow once"] as const)
      await expect(answerButton(page, answer)).toBeInViewport({ ratio: 1 })
    await expect(dock(page)).toBeInViewport({ ratio: 1 })
    // With the wheel, as a person gets there.
    await asked(page).hover({ position: { x: 5, y: 5 } })
    await page.mouse.wheel(0, 100_000)
    await expect.poll(end).toBe(true)
    await answerPermission(page, "deny")
  })
})
