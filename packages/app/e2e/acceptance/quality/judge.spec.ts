import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Page, Request } from "@playwright/test"
import {
  answers,
  expect,
  harness,
  lastUserText,
  newProject,
  newSession,
  openProject,
  pickMode,
  openSettings,
  sendPrompt,
  test,
  transcript,
  waitForReply,
  type ModelServer,
} from "../helpers"
import {
  JUDGE_BRIEF,
  JUDGE_REPAIR,
  judgeCards,
  judgeHits,
  judgeParts,
  rootSession,
  setJudge,
  setSwitch,
  settingsRow,
} from "./support"

// LLM-as-a-judge (feature 40). Settings > General turns it on and picks which tasks it checks; the composer sends the
// choice with each prompt as `judge`, and the engine runs the Judge subagent itself once a run that changed files ends.
// A FAIL sends its findings back to the build agent, which repairs, and the judge looks again, up to three rounds. The
// judge shows in the transcript as a "Specialist · Judge" task card, which shows it under Background tasks; its verdict
// is in its own session, which Ctrl-click on the card opens.
//
// "Tasks the judge checks" cannot be changed in this build (its list closes as it opens; see the last test), so the
// judged runs below use its default, "Large tasks", and ask for thorough work, which that scope judges.

const helper = (version: string) => `export function double(value: number) {\n  return value * 2 // ${version}\n}\n`

/** Follows the composer's prompt requests to the engine, for the `judge` field it sends. */
function promptBodies(page: Page) {
  const bodies: Record<string, unknown>[] = []
  page.on("request", (request: Request) => {
    if (request.method() !== "POST" || !request.url().startsWith(harness().engine)) return
    if (!/\/session\/[^/]+\/prompt_async/.test(request.url())) return
    bodies.push(request.postDataJSON())
  })
  return bodies
}

/** One main turn that writes util.ts, then its closing text; both answer the prompt `match`. */
async function writeTurn(model: ModelServer, match: string, file: string, version: string, then: string) {
  await model.queue(
    { match, tools: [{ name: "write", input: { filePath: file, content: helper(version) } }] },
    { match, text: then },
  )
}

test("a FAIL sends the work back to the agent, and the repair passes", async ({ page, model }) => {
  const project = await newProject("judge-repair")
  const file = path.join(project, "util.ts")
  const ask = "Be thorough: add a helper to util.ts that doubles a number"
  await writeTurn(model, ask, file, "first", "Added the helper.")
  await model.queue({
    match: JUDGE_BRIEF,
    text: "The helper is not covered by a check.\nVERDICT: FAIL\nSCORES: requirement 2/4, correctness 2/4",
  })
  await writeTurn(model, JUDGE_REPAIR, file, "repaired", "Repaired the helper after the judge's findings.")
  await model.queue({ match: JUDGE_BRIEF, text: "Everything asked for is there.\nVERDICT: PASS\nSCORES: requirement 4/4" })

  await openProject(page, project)
  await setJudge(page, { on: true })
  const prompts = promptBodies(page)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Repaired the helper after the judge's findings.")

  // The composer sent the scope with the prompt.
  expect(prompts.map((body) => body.judge)).toEqual(["thorough"])

  // Two judge cards in the transcript, the second one checking the repairs.
  const cards = judgeCards(page)
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0)).toContainText("Check the finished work")
  await expect(cards.nth(1)).toContainText("Check the repairs (round 2)")

  // The engine recorded both rounds with their verdicts.
  const session = await rootSession(model)
  expect(await judgeParts(session)).toEqual([
    expect.objectContaining({ round: 1, verdict: "FAIL", size: "thorough" }),
    expect.objectContaining({ round: 2, verdict: "PASS" }),
  ])

  // The judge read the request verbatim and the file that changed; the repair turn got Vector's FAIL notice.
  const judges = await judgeHits(model)
  expect(judges).toHaveLength(2)
  expect(lastUserText(judges[0].body)).toContain(ask)
  expect(lastUserText(judges[0].body)).toContain("util.ts")
  expect(lastUserText(judges[0].body)).toContain("Added the helper.")
  const repairs = (await model.chats()).filter((hit) => lastUserText(hit.body).includes(JUDGE_REPAIR))
  expect(repairs.length).toBeGreaterThan(0)
  expect(await readFile(file, "utf8")).toBe(helper("repaired"))
  expect(await model.pending()).toBe(0)

  // Clicking the first card shows the judge under Background tasks; Ctrl-click opens the judge's own session, where its
  // FAIL verdict reads.
  await cards.nth(0).click()
  const pane = page.locator("#vector-bg-tasks")
  await expect(pane).toBeVisible()
  await expect(pane).toContainText("Check the finished work")
  await cards.nth(0).click({ modifiers: ["ControlOrMeta"] })
  await expect(answers(page).getByText(/VERDICT: FAIL/).first()).toBeVisible()
})

test("thorough work that changes no file is not judged", async ({ page, model }) => {
  const ask = "Be thorough: explain what README.md is for"
  await model.queue({ match: ask, text: "README.md introduces the project." })
  await model.queue({ match: JUDGE_BRIEF, text: "VERDICT: PASS" })
  await openProject(page)
  await setJudge(page, { on: true })
  const prompts = promptBodies(page)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "README.md introduces the project.")
  expect(prompts.map((body) => body.judge)).toEqual(["thorough"])
  await expect(judgeCards(page)).toHaveCount(0)
  expect(await judgeHits(model)).toEqual([])
  // The judge's reply was never taken.
  expect(await model.pending()).toBe(1)
})

test("with the judge off a file change is not judged", async ({ page, model }) => {
  const project = await newProject("judge-off")
  const file = path.join(project, "util.ts")
  const ask = "Add a helper to util.ts that doubles a number"
  await writeTurn(model, ask, file, "unjudged", "Added the helper without a judge.")
  await model.queue({ match: JUDGE_BRIEF, text: "VERDICT: PASS" })
  await openProject(page, project)
  // Off is the default; the switch says so.
  await setJudge(page, { on: false })
  const prompts = promptBodies(page)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Added the helper without a judge.")
  expect(await readFile(file, "utf8")).toBe(helper("unjudged"))
  expect(prompts.map((body) => body.judge)).toEqual([undefined])
  await expect(judgeCards(page)).toHaveCount(0)
  expect(await judgeHits(model)).toEqual([])
  // The judge's reply was never taken.
  expect(await model.pending()).toBe(1)
})

test("Large tasks leaves ordinary work unjudged and judges work asked to be thorough", async ({ page, model }) => {
  const project = await newProject("judge-large")
  const small = path.join(project, "small.ts")
  const large = path.join(project, "large.ts")
  const ordinary = "Add a helper to small.ts that doubles a number"
  const thorough = "Be thorough: add a helper to large.ts that doubles a number"
  await writeTurn(model, ordinary, small, "ordinary", "Added the small helper.")
  await writeTurn(model, "large.ts", large, "thorough", "Added the large helper.")
  await model.queue({ match: JUDGE_BRIEF, text: "Checked the thorough work.\nVERDICT: PASS" })
  await openProject(page, project)
  // Large tasks is what the judge checks until you choose otherwise.
  const settings = await openSettings(page, "General")
  await setSwitch(settings, "LLM-as-a-judge", true)
  await expect(settingsRow(settings, "Tasks the judge checks").getByRole("button")).toContainText("Large tasks")
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
  const prompts = promptBodies(page)
  await newSession(page)
  await pickMode(page, "Full access")

  await sendPrompt(page, ordinary)
  await waitForReply(page, "Added the small helper.")
  await expect(judgeCards(page)).toHaveCount(0)
  expect(await judgeHits(model)).toEqual([])

  await sendPrompt(page, thorough)
  await waitForReply(page, "Added the large helper.")
  await expect(judgeCards(page)).toHaveCount(1)
  await expect(judgeCards(page).first()).toContainText("Check the finished work")
  expect(prompts.map((body) => body.judge)).toEqual(["thorough", "thorough"])
  const judges = await judgeHits(model)
  expect(judges).toHaveLength(1)
  expect(lastUserText(judges[0].body)).toContain("large.ts")
  const session = await rootSession(model)
  expect(await judgeParts(session)).toEqual([expect.objectContaining({ round: 1, verdict: "PASS", size: "thorough" })])
})

test("three FAILs end the run after the third verdict", async ({ page, model }) => {
  const project = await newProject("judge-three")
  const file = path.join(project, "util.ts")
  const ask = "Be thorough: add a helper to util.ts that doubles a number"
  await writeTurn(model, ask, file, "first", "Added the helper.")
  await model.queue({ match: JUDGE_BRIEF, text: "Still wrong.\nVERDICT: FAIL" })
  await writeTurn(model, JUDGE_REPAIR, file, "second", "Repair one done.")
  await model.queue({ match: JUDGE_BRIEF, text: "Still wrong.\nVERDICT: FAIL" })
  await writeTurn(model, JUDGE_REPAIR, file, "third", "Repair two done.")
  await model.queue({ match: JUDGE_BRIEF, text: "Still wrong after two repairs.\nVERDICT: FAIL" })
  // Anything after the third verdict would take this.
  await model.queue({ match: JUDGE_REPAIR, text: "A third repair that must not run." })

  await openProject(page, project)
  await setJudge(page, { on: true })
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Repair two done.")
  const cards = judgeCards(page)
  await expect(cards).toHaveCount(3)
  await expect(cards.nth(2)).toContainText("Check the repairs (round 3)")
  const session = await rootSession(model)
  expect((await judgeParts(session)).map((part) => part.verdict)).toEqual(["FAIL", "FAIL", "FAIL"])
  expect(await judgeHits(model)).toHaveLength(3)
  expect(await model.pending()).toBe(1)
  await expect(transcript(page).getByText("A third repair that must not run.")).toHaveCount(0)
  expect(await readFile(file, "utf8")).toBe(helper("third"))
})

test("Every task that changes files judges ordinary work", async ({ page, model }) => {
  // Repro: Settings > General > LLM-as-a-judge on, then click the "Tasks the judge checks" select. Its list mounts and
  // closes at once (the trace's snapshot after the click shows the listbox with data-closed), so neither option can be
  // picked and the scope stays "Large tasks". SelectRow (settings-v2/parts/page.tsx) portals the SelectV2 list to the
  // body, outside the modal Settings dialog's focus and hide-outside scope. The Hands retention row passes `mount` for
  // exactly this reason ("a list portalled to the body sits under the dialog's layer and is marked aria-hidden",
  // settings-v2/computer.tsx), as the VectorScope page passes portalMount (settings-v2/vectorscope.tsx); SelectRow
  // passes neither.
  test.fail(true, "bug: Settings select lists close as they open, so 'Tasks the judge checks' cannot be changed")
  const project = await newProject("judge-changes")
  const file = path.join(project, "util.ts")
  const ask = "Add a helper to util.ts that doubles a number"
  await writeTurn(model, ask, file, "ordinary", "Added the helper.")
  await model.queue({ match: JUDGE_BRIEF, text: "VERDICT: PASS" })
  await openProject(page, project)
  await setJudge(page, { on: true, scope: "Every task that changes files" })
  const prompts = promptBodies(page)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, ask)
  await waitForReply(page, "Added the helper.")
  expect(prompts.map((body) => body.judge)).toEqual(["changes"])
  await expect(judgeCards(page)).toHaveCount(1)
  const session = await rootSession(model)
  expect(await judgeParts(session)).toEqual([expect.objectContaining({ round: 1, verdict: "PASS" })])
})
