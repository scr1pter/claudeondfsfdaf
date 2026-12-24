import { closeSettings } from "../../utils/app"
import { expect, openProject, restartEngine, test, waitForIdle, waitForReply } from "../helpers"
import {
  about,
  add,
  anotherSession,
  ask,
  brainRows,
  choose,
  engine,
  entries,
  forget,
  forgetAll,
  keptIn,
  LEFT,
  memoryRow,
  memoryRows,
  memorySection,
  openMemory,
  openSession,
  press,
  remember,
  said,
  sent,
  showScope,
  signature,
  word,
  type Entry,
} from "./support-a"
import type { Locator } from "@playwright/test"

// Feature 56, About you: what a person told Vector about how they work, and what it learned of that, grouped by kind.
// It is added in Settings > Memory among what holds for every repository (or by saying it), read and changed under
// About you (in the new design, Your memory), kept in brain.db alone, sent with the person's own requests in every
// repository, and never where a guest is.

test.use({ allowedErrors: LEFT })

/** The kind an item is listed as: the group it is in, or in the new design what its own details say. */
async function kindOf(row: Locator) {
  if (!(await signature(row.page())))
    return row.evaluate((element) => element.closest("[data-facet]")?.querySelector("h3")?.textContent)
  await press(row, "Where it came from")
  const choice = row.getByRole("button", { name: /^What it is about, / })
  const kind = (await choice.getAttribute("aria-label"))?.replace("What it is about, ", "")
  await row.getByRole("button", { name: "Close", exact: true }).click()
  return kind
}

/** Asks to erase what Vector learned about the person, and answers. */
async function eraseMine(memory: Locator, answer: "Cancel" | "Erase") {
  if (!(await signature(memory.page()))) {
    await memory.getByRole("button", { name: "Erase what Vector learned about you", exact: true }).click()
    await expect(memory.getByText("Vector cannot restore it.")).toBeVisible()
    return memory.getByRole("button", { name: answer, exact: true }).click()
  }
  await memory.getByRole("button", { name: "Erase…", exact: true }).click()
  await choose(memory, "What to erase", { value: "personal", label: "What it learned about you" })
  const question = memory.getByRole("group", { name: "What to erase", exact: true })
  await expect(question).toContainText("Vector cannot restore it.")
  await question.getByRole("button", { name: answer, exact: true }).click()
}

test.beforeEach(() => forgetAll())
// The specs that run after this one share its engine.
test.afterAll(() => forgetAll())

test("what a person says about themselves is grouped by kind and used in every repository, a term only when named", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "about-add")
  // The page's box takes a preference; what a phrase of theirs means is said to Vector, or saved by a command.
  const meaning = "When I say ship it, I mean open a pull request and wait for the checks"
  await remember(project, meaning, { kind: "term", scope: "personal" })
  const memory = await openMemory(page)
  await showScope(memory, "personal")
  await add(memory, "I prefer tables for comparisons")
  await memorySection(memory, "About you")
  const tables = memoryRow(memory, "I prefer tables for comparisons")
  expect(await about(tables)).toContain("You added this today")
  expect(await kindOf(tables)).toBe("Formats")
  const term = memoryRow(memory, 'When you say "ship it" you mean: open a pull request and wait for the checks')
  await expect(term).toBeVisible()
  expect(await kindOf(term)).toBe("What you mean")
  await closeSettings(page)

  const other = await openSession(page, "about-add-other")
  const compared = await ask(page, model, "Which comparisons need tables in this report?", "Two of them.")
  expect(compared).toContain("I prefer tables for comparisons")
  expect(compared).not.toContain("open a pull request and wait for the checks")
  await anotherSession(page, other)
  expect(await ask(page, model, "The change is done, ship it.", "Opened it.")).toContain(
    "open a pull request and wait for the checks",
  )
  // What a request was given is not in the saved conversation: ids stand for it.
  const session = page.url().match(/ses_\w+/)![0]
  const saved = await engine("GET", `/session/${session}/message`)
  expect(saved.status).toBe(200)
  expect(saved.text).toContain("vector.memory.recall")
  expect(saved.text).not.toContain("open a pull request and wait for the checks")
  // Nor is it sent with a title or helper request, which does not need it.
  for (const hit of (await model.hits()).filter((hit) => hit.kind !== "chat"))
    expect(sent(hit)).not.toContain("wait for the checks")
})

test("an item is edited, moved to another kind and forgotten, and stays so after a restart", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "about-edit")
  const before = word("walrus")
  const after = word("ocelot")
  const saved = await remember(project, `I like ${before} colours in charts`, { kind: "preference", scope: "personal" })
  const memory = await openMemory(page, "About you")
  const row = memoryRow(memory, saved)
  await press(row, "Edit")
  await row.getByRole("textbox", { name: "Edit memory" }).fill("   ")
  await expect(row.getByRole("button", { name: "Save", exact: true })).toBeDisabled()
  await expect(row.getByRole("textbox", { name: "Edit memory" })).toHaveAttribute("maxlength", "1000")
  await row.getByRole("textbox", { name: "Edit memory" }).fill(`I like ${after} colours in charts`)
  await row.getByRole("button", { name: "Save", exact: true }).click()
  await expect(said(memory, "Saved your edit.")).toBeVisible()
  await expect(memoryRow(memory, after)).toBeVisible()
  expect(await kindOf(memoryRow(memory, after))).toBe("Formats")
  if (await signature(page)) await press(memoryRow(memory, after), "Where it came from")
  await choose(memoryRow(memory, after), "What it is about", { value: "style", label: "Style" })
  await expect(said(memory, "Moved to Style.")).toBeVisible()
  await expect.poll(async () => (await entries(project)).find((entry) => entry.id === saved.id)?.facet).toBe("style")
  await closeSettings(page)
  const carried = await ask(page, model, "Which colours do I like in charts?", "Those.")
  expect(carried).toContain(after)
  expect(carried).not.toContain(before)

  await restartEngine()
  await page.reload()
  // The new design still has the repository open.
  if (!(await signature(page))) await openProject(page, project)
  const again = await openMemory(page, "About you")
  expect(await kindOf(memoryRow(again, after))).toBe("Style")
  await forget(again, after)
  await closeSettings(page)
  for (const name of [before, after]) expect(keptIn(name)).toEqual([])
  await anotherSession(page, project)
  expect(await ask(page, model, "Which colours in charts do I like now?", "I do not know.")).not.toContain(after)
})

test.describe("a conversation that learned an erased item", () => {
  test.use({ allowedErrors: { ...LEFT, "it asks what became of the item": /400\b.*\/memory\/m\w+/ } })

  test("erasing what Vector learned about the person keeps the repository's memory", async ({ page, model }) => {
    const project = await openSession(page, "about-erase")
    const mine = word("heron")
    const theirs = word("marmot")
    await remember(project, `I like ${mine} fonts in reports`, { kind: "preference", scope: "personal" })
    await remember(project, `The ${theirs} service renders reports`)
    await ask(page, model, "Always use tables for comparisons. Then list the reports.", "There are two.")
    expect((await entries(project)).filter((entry) => entry.scope === "personal")).toHaveLength(2)

    const memory = await openMemory(page, "About you")
    await eraseMine(memory, "Cancel")
    await expect(memoryRow(memory, mine)).toBeVisible()
    await eraseMine(memory, "Erase")
    await expect(said(memory, "Erased.")).toBeVisible()
    await expect(memoryRows(memory)).toHaveCount(0)
    await closeSettings(page)
    expect((await entries(project)).map((entry) => entry.text)).toEqual([`The ${theirs} service renders reports`])
    expect(brainRows("SELECT count(*) AS n FROM brain_entry WHERE repository_id = ''")).toEqual([{ n: 0 }])
    expect(keptIn(mine)).toEqual([])
    const carried = await ask(page, model, "Which fonts go in reports, and which service renders them?", "One service.")
    expect(carried).toContain(theirs)
    expect(carried).not.toContain(mine)
  })
})

test("limits: one thought of at most 1000 characters, no secrets, and the kinds are the page's six", async ({
  page,
}) => {
  const project = await openSession(page, "about-limits")
  const post = (body: Record<string, unknown>) =>
    engine<Entry & { data?: { message: string } }>("POST", "/memory", {
      directory: project,
      body: { kind: "preference", scope: "personal", ...body },
    })
  expect((await post({ text: `I like ${"a ".repeat(490)}`.trim() })).status).toBe(200)
  for (const text of ["", " \n ", `I like ${"a ".repeat(500)}`, `sk_live_${"a1B2c3D4".repeat(3)}`])
    expect((await post({ text })).status, text.slice(0, 20)).toBe(400)
  expect((await post({ text: "I like short answers", kind: "nonsense" })).status).toBe(400)
  const kept = await post({ text: "I like short answers" })
  expect(kept.body).toMatchObject({ scope: "personal", origin: "user", status: "active" })
  for (const body of [{ facet: "nonsense" }, { text: "" }, { action: "nonsense" }])
    expect((await engine("PATCH", `/memory/${kept.body.id}`, { directory: project, body })).status).toBe(400)
  expect((await entries(project)).find((entry) => entry.id === kept.body.id)?.text).toBe("I like short answers")
  // The same words twice are one item.
  expect((await post({ text: "I like short answers" })).body.id).toBe(kept.body.id)
  const memory = await openMemory(page, "About you")
  await expect(memoryRow(memory, "I like short answers")).toHaveCount(1)
  // One switch for each kind.
  const kinds = memory
    .getByRole("region", { name: "What Vector may learn about you" })
    .or(memory.locator('[data-component="settings-memory-facet"]'))
  await expect(kinds.getByRole("switch")).toHaveCount(6)
})

test("a session a guest acted in carries none of it from then on", async ({ page, model }) => {
  const project = await openSession(page, "about-guest-session")
  const mine = word("narwhal")
  await remember(project, `I like ${mine} fonts in reports`, { kind: "preference", scope: "personal" })
  expect(await ask(page, model, "Which fonts do I like in reports?", "That one.")).toContain(mine)
  const session = page.url().match(/ses_\w+/)![0]
  await model.queue({ text: "The guest heard this.", match: "Which fonts" })
  const asked = await engine("POST", `/session/${session}/prompt_async`, {
    directory: project,
    headers: { "x-vector-guest-request": "1" },
    body: { parts: [{ type: "text", text: "Which fonts does the owner like in reports?" }] },
  })
  expect(asked.status).toBe(204)
  await waitForReply(page, "The guest heard this.")
  await waitForIdle(page)
  expect(sent((await model.chats()).at(-1)!)).not.toContain(mine)
  // The owner's own next prompt there too: its answer is the guest's to read.
  expect(await ask(page, model, "And which fonts in the reports now?", "None here.")).not.toContain(mine)
  await anotherSession(page, project)
  expect(await ask(page, model, "Which fonts do I like in the reports?", "That one again.")).toContain(mine)
})

test("a guest gets none of it from any route", async ({ page, model }) => {
  const project = await openSession(page, "about-routes")
  const mine = word("pangolin")
  const kept = await remember(project, `I like ${mine} fonts in reports`, { kind: "preference", scope: "personal" })
  expect(await ask(page, model, "Which fonts do I like in reports?", "That one.")).toContain(mine)
  const session = page.url().match(/ses_\w+/)![0]
  // What an engine puts on every request it passes on for a guest, whose own login has no more than this.
  const headers = { "x-vector-guest-request": "1" }
  for (const [method, route, body] of [
    ["GET", "/memory"],
    ["GET", "/memory?filter=all&scope=personal"],
    ["GET", `/memory/${kept.id}`],
    ["GET", "/memory/settings"],
    ["GET", "/memory/export?scope=personal&format=json"],
    ["GET", "/memory/documents"],
    ["POST", "/memory", { kind: "preference", scope: "personal", text: "I like what the guest wrote" }],
    ["PATCH", `/memory/${kept.id}`, { text: "Changed by the guest" }],
    ["PATCH", "/memory/settings", { learning: false }],
    ["DELETE", `/memory/${kept.id}`],
    ["POST", "/memory/erase", { scope: "all" }],
    ["DELETE", `/memory/sessions/${session}`],
  ] as const) {
    const answer = await engine(method, route, { directory: project, headers, body })
    expect(answer.status, `${method} ${route}`).toBe(403)
    expect(answer.text, `${method} ${route}`).not.toContain(mine)
  }
  // The conversation names no more than ids, whoever reads it.
  for (const reader of [headers, {}])
    expect(
      (await engine("GET", `/session/${session}/message`, { directory: project, headers: reader })).text,
    ).not.toContain(mine)
  expect((await entries(project)).map((entry) => entry.text)).toEqual([`I like ${mine} fonts in reports`])
})
