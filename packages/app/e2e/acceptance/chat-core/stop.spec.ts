import type { Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  composer,
  expect,
  harness,
  lastUserText,
  type ModelServer,
  newSession,
  openProject,
  openSettings,
  pickOption,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { busySessions, engine, messageText, modelState, openSessionID, sessionMessages, submitButton } from "./support"

// Feature 3: Stop a turn, with the Stop button or Esc, and "Stop including helpers" for the background subagents the
// conversation started (the Stop menu, the toast after a main-only Stop, and the Settings choice for Stop).

const interrupted = (page: Page) =>
  transcript(page).locator('[data-slot="session-turn-compaction"]', { hasText: "Interrupted" })

async function expectStopped(page: Page, id: string) {
  await waitForIdle(page)
  // The scripted model saw its stream closed long before the hold would have ended it.
  await expect.poll(async () => (await modelState()).open, { timeout: 10_000 }).toBe(0)
  await expect.poll(async () => busySessions(harness().project)).not.toContain(id)
  // The stopped reply is the session's last message, marked aborted.
  await expect
    .poll(async () => {
      const last = (await sessionMessages(id)).at(-1)
      return [last?.info.role, last?.info.error?.name, last && messageText(last)]
    })
    .toEqual(["assistant", "MessageAbortedError", expect.any(String)])
}

test("Stop ends the running turn, keeps the partial answer, and a new message runs normally", async ({
  page,
  model,
}) => {
  await model.queue({ text: "Partial answer before Stop.", hold: 60_000 }, { text: "Second try answered." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Write a long explanation of the build")
  await expect(transcript(page).getByText("Partial answer before Stop.")).toBeVisible()
  const id = await openSessionID(page)

  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
  await submitButton(page).click()
  await expectStopped(page, id)
  await expect(transcript(page).getByText("Partial answer before Stop.")).toBeVisible()
  await expect(interrupted(page)).toBeVisible()
  expect(messageText((await sessionMessages(id)).at(-1)!)).toBe("Partial answer before Stop.")

  await sendPrompt(page, "Try once more, briefly")
  await waitForReply(page, "Second try answered.")
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  expect(lastUserText(chats[1].body)).toContain("Try once more, briefly")
  expect((await modelState()).open).toBe(0)
})

test("Esc in the composer stops the running turn", async ({ page, model }) => {
  await model.queue({ text: "Working on it until Esc.", hold: 60_000 })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Write a long explanation of the tests")
  await expect(transcript(page).getByText("Working on it until Esc.")).toBeVisible()
  const id = await openSessionID(page)

  await composer(page).click()
  await page.keyboard.press("Escape")
  await expectStopped(page, id)
  await expect(interrupted(page)).toBeVisible()
  expect(await model.chats()).toHaveLength(1)
})

// The model starts one background subagent (the task tool's default) whose reply stays open, then the main turn's next
// step stays open too: the main turn and one helper are running when the spec stops them.
async function startHelper(page: Page, model: ModelServer) {
  await model.queue(
    {
      tools: [
        {
          name: "task",
          input: {
            description: "Map the README",
            prompt: "HELPER-BRIEF: read README.md and report its headings.",
            subagent_type: "general",
          },
        },
      ],
    },
    { match: "HELPER-BRIEF", text: "Helper is still reading.", hold: 60_000 },
    { match: "Start a helper", text: "Main turn waits for the helper.", hold: 60_000 },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Start a helper to map the README, then wait for it")
  const id = await openSessionID(page)
  // A failure here says which request took which reply.
  const explain = async (error: Error) => {
    throw new Error(`${error.message}\nRequests: ${await requests(model, id)}`)
  }
  await expect(transcript(page).getByText("Main turn waits for the helper.")).toBeVisible().catch(explain)
  await expect.poll(async () => helperSession(id), { message: "the helper's session" }).not.toBeUndefined()
  const helper = (await helperSession(id))!
  await expect
    .poll(async () => (await modelState()).open)
    .toBe(2)
    .catch(explain)
  return { id, helper }
}

/** The requests so far, in short: who sent each one and which reply it took. */
async function requests(model: ModelServer, id: string) {
  const hits = await model.hits()
  return JSON.stringify(
    hits.map((hit) => [
      hit.kind,
      hit.source,
      hit.session === id ? "main" : hit.parent === id ? "helper" : hit.session,
      lastUserText(hit.body).slice(0, 60),
      hit.reply.text ?? hit.reply.tools?.map((tool) => tool.name),
    ]),
  )
}

async function helperSession(parent: string) {
  const children = await engine<{ id: string }[]>(`/session/${parent}/children`)
  return children.body?.[0]?.id
}

async function tasks(parent: string) {
  const response = await engine<{ tasks?: { sessionID?: string; status?: string }[] }>(
    `/experimental/session/${parent}/tasks`,
  )
  return response.body?.tasks ?? []
}

async function lastError(id: string) {
  return (await sessionMessages(id)).at(-1)?.info.error?.name
}

async function expectAllStopped(page: Page, ids: string[]) {
  await waitForIdle(page)
  await expect.poll(async () => (await modelState()).open, { timeout: 15_000 }).toBe(0)
  await expect.poll(async () => (await busySessions(harness().project)).filter((id) => ids.includes(id))).toEqual([])
}

// The scripted model listens on 127.0.0.1, which the engine treats as a model server someone hosts and gives one request
// at a time (ModelSlots DEFAULT_PERMITS), so a helper's request would wait behind the main turn's open reply. These
// tests run on an engine whose provider says the server takes four at once (the provider's `concurrency` option), as a
// user configures for a server that serves several requests.
test.describe("helpers", () => {
  test.beforeAll(async () => {
    await restartEngine({ config: { provider: { scripted: { options: { concurrency: 4 } } } } })
  })
  test.afterAll(async () => {
    await restartEngine()
  })

  test("the Stop menu's 'Stop including helpers' stops the main turn and its background helper", async ({
    page,
    model,
  }) => {
    const run = await startHelper(page, model)
    await expect(page.locator('[data-action="prompt-stop-menu"]')).toBeVisible()
    await page.locator('[data-action="prompt-stop-menu"]').click()
    await page.getByRole("menuitem", { name: "Stop including helpers (1)" }).click()

    await expectAllStopped(page, [run.id, run.helper])
    const helper = (await tasks(run.id)).find((task) => task.sessionID === run.helper)
    expect(helper?.status, JSON.stringify(await tasks(run.id))).not.toBe("running")
    await expect.poll(async () => lastError(run.helper)).toBe("MessageAbortedError")
    // Only the three scripted requests reached the model: nothing resumed the parent after the stop.
    expect((await model.hits()).filter((hit) => hit.kind === "chat")).toHaveLength(3)
  })

  test("'Stop the main turn' leaves the helper working, and the toast's 'Stop them too' stops it", async ({
    page,
    model,
  }) => {
    const run = await startHelper(page, model)
    await page.locator('[data-action="prompt-stop-menu"]').click()
    await page.getByRole("menuitem", { name: "Stop the main turn" }).click()

    const toast = page.getByText("Main turn stopped. 1 helper is still working.")
    await expect(toast).toBeVisible()
    await waitForIdle(page)
    await expect.poll(async () => (await modelState()).open).toBe(1)
    expect(await busySessions(harness().project)).toContain(run.helper)
    expect(await busySessions(harness().project)).not.toContain(run.id)

    await page.getByRole("button", { name: "Stop them too" }).click()
    await expectAllStopped(page, [run.id, run.helper])
    await expect.poll(async () => lastError(run.helper)).toBe("MessageAbortedError")
  })

  test("with Settings' Stop button set to stop helpers too, plain Stop stops the main turn and the helper", async ({
    page,
    model,
  }) => {
    // bug: a select row in the Settings dialog cannot be changed. Clicking the row's list button opens the list and
    // closes it at once (the dialog's focus trap pulls focus back to the tab button); from the keyboard (focus, Enter)
    // the list opens but its options sit under the dialog, aria-hidden, and a click on one lands on the row behind it.
    // Repro: Settings > General > Follow-up behavior (or Stop button), click the list: no option can be picked.
    // Suspect: SelectRow in app/src/components/settings-v2/parts/page.tsx renders SelectV2 without a mount inside the
    // dialog or an overlay z-index (SelectV2 portals to body by default); computer.tsx passes
    // mount=closest('[data-slot="dialog-content"]') and vectorscope.tsx passes portalMount and overlayZIndex.
    await openProject(page)
    test.fail(!(await signature(page)), "bug: Settings select lists close at once or open under the Settings dialog")
    const settings = await openSettings(page, "General")
    await pickOption(settings, "Stop button", "Stop the main turn and its helpers")
    await page.keyboard.press("Escape")
    await expect(settings).toBeHidden()

    const run = await startHelper(page, model)
    await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
    await submitButton(page).click()
    await expectAllStopped(page, [run.id, run.helper])
    await expect(page.getByText("Main turn stopped. 1 helper is still working.")).toHaveCount(0)
  })
})
