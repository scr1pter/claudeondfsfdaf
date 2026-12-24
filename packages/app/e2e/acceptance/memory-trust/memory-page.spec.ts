import path from "node:path"
import { closeSettings } from "../../utils/app"
import { answerTrustWhenAsked, vectorCli, writeFiles } from "../chat-more/support"
import {
  expect,
  newProject,
  newSession,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import {
  add,
  ask,
  brainFile,
  brainRows,
  dataFolder,
  engine,
  entries,
  filesWith,
  focusWindow,
  forget,
  memoryRow,
  memorySection,
  mode,
  openMemory,
  openSession,
  remember,
  secondWindow,
  sent,
  word,
  type Entry,
} from "./support-a"

// Feature 54, the Memory page (the brain): Settings > Memory lists what a person told Vector and what it learned, for
// one repository or for every one, with search, edit, pin, archive and forget. Both designs open the same page. The
// ways in: the Settings row and its search, the `vector memory` command, the HTTP routes under /memory, and the memory
// tool a model calls. What a request carries is read from the scripted model's requests, what is kept from brain.db.

test("what a person adds is kept in brain.db, found by search, and sent only with a request it bears on", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "memory-add")
  const pipeline = word("zebrafish")
  const fact = `The payments service deploys through the ${pipeline} pipeline`
  const style = `Release notes for ${word("quokka")} start with the breaking changes`
  await ask(page, model, "Say hello before anything is remembered.", "Nothing remembered yet.")

  const memory = await openMemory(page)
  await expect(memory.getByText("Nothing remembered for this repository yet.")).toBeVisible()
  await expect(memory.getByRole("button", { name: "Remember", exact: true })).toBeDisabled()
  await add(memory, fact, "fact")
  await expect(
    memory.getByRole("status").filter({ hasText: "Saved. Vector will use it when it is relevant." }),
  ).toBeVisible()
  await expect(memoryRow(memory, fact)).toContainText("You added this")
  await expect(memoryRow(memory, fact)).toContainText("Fact")
  await expect(memory.getByText(/^1 in use/)).toBeVisible()

  await memory.getByRole("tab", { name: "Every repository", exact: true }).click()
  await expect(memoryRow(memory, fact)).toHaveCount(0)
  await add(memory, style)
  await expect(memoryRow(memory, style)).toContainText("Preference")

  await memory.getByRole("tab", { name: "This repository", exact: true }).click()
  await memory.getByRole("searchbox", { name: "Search memory" }).fill(pipeline)
  await expect(memoryRow(memory, fact)).toBeVisible()
  await memory.getByRole("searchbox", { name: "Search memory" }).fill("nosuchwordanywhere")
  await expect(memory.getByText("Nothing in memory matches.")).toBeVisible()
  await closeSettings(page)

  // On disk: the owner's file alone, one row each, the repository's apart from the person's own.
  expect(mode(brainFile())).toBe(0o600)
  expect(mode(path.dirname(brainFile())) & 0o077).toBe(0)
  const rows = brainRows(
    "SELECT body, scope, kind, origin, status, repository_id FROM brain_entry WHERE body IN (?, ?)",
    fact,
    style,
  )
  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.body === fact)).toMatchObject({
    scope: "repository",
    kind: "fact",
    origin: "user",
    status: "active",
  })
  expect(rows.find((row) => row.body === style)).toMatchObject({
    scope: "personal",
    kind: "preference",
    repository_id: "",
  })

  const related = await ask(
    page,
    model,
    "How does the payments service deploy, which pipeline?",
    "It uses the pipeline.",
  )
  expect(related).toContain(fact)
  // The first request's recall stays with its message; the second adds nothing of its own.
  const unrelated = await ask(page, model, "Rename the helper that formats dates in the invoice view.", "Renamed it.")
  expect(unrelated.split(fact)).toHaveLength(related.split(fact).length)

  // Another repository hears the person's own memory and none of this repository's.
  const other = await openSession(page, "memory-add-other")
  expect((await entries(other)).map((entry) => entry.text)).toEqual(expect.arrayContaining([style]))
  expect((await entries(other)).map((entry) => entry.text)).not.toContain(fact)
  const elsewhere = await ask(
    page,
    model,
    "Write release notes for the payments service pipeline deploys, breaking changes first.",
    "Wrote them.",
  )
  expect(elsewhere).toContain(style)
  expect(elsewhere).not.toContain(pipeline)
  const id = (await entries(project)).find((entry) => entry.text === fact)!.id
  const foreign = await engine("GET", `/memory/${id}`, { directory: other })
  expect(foreign.status).toBe(400)
  expect(foreign.body).toMatchObject({ data: { code: "not-found" } })
  expect(foreign.text).not.toContain(pipeline)
})

test.describe("an edit the engine refuses", () => {
  test.use({
    allowedErrors: { "the test saves a secret in an edit, which the engine refuses": /400\b.*\/memory\/m\w+/ },
  })

  test("an edit replaces the words in later requests, and one that is refused keeps the draft", async ({
    page,
    model,
  }) => {
    await openSession(page, "memory-edit")
    const before = word("walrus")
    const after = word("ocelot")
    const memory = await openMemory(page)
    await add(memory, `The invoice importer retries through the ${before} queue`, "decision")
    await closeSettings(page)
    expect(
      await ask(page, model, "Which queue does the invoice importer retry through?", "The first queue."),
    ).toContain(before)

    const again = await openMemory(page)
    const row = again.locator('[data-component="settings-memory-entry"]').first()
    await row.getByRole("button", { name: "Edit", exact: true }).click()
    const box = row.getByRole("textbox", { name: "Edit memory" })
    await expect(box).toHaveValue(`The invoice importer retries through the ${before} queue`)
    // A key made up for this test, in the shape of a real one.
    await box.fill(["ghp", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("_"))
    await row.getByRole("button", { name: "Save", exact: true }).click()
    await expect(again.getByRole("alert")).toHaveText(
      "That is a secret. Memory never stores secrets, keys, tokens or passwords.",
    )
    await expect(box).toHaveValue(/^ghp_/)
    await box.fill(`The invoice importer retries through the ${after} queue`)
    await row.getByRole("button", { name: "Save", exact: true }).click()
    await expect(again.getByRole("status").filter({ hasText: "Saved your edit." })).toBeVisible()
    await expect(memoryRow(again, after)).toBeVisible()
    await closeSettings(page)

    const later = await ask(
      page,
      model,
      "And the invoice importer queue once more, which one is it?",
      "The second queue.",
    )
    expect(later).toContain(after)
    expect(later).not.toContain(before)
  })
})

test("a draft in one entry outlives a change to another", async ({ page }) => {
  const project = await openSession(page, "memory-draft")
  const kept = await remember(project, `Snapshots of the ${word("heron")} table run nightly`)
  const other = await remember(project, `The ${word("marmot")} worker owns thumbnails`)
  const memory = await openMemory(page)
  const row = memoryRow(memory, kept.id)
  await row.getByRole("button", { name: "Edit", exact: true }).click()
  await row.getByRole("textbox", { name: "Edit memory" }).fill("Half a sentence I have not finished")
  await memoryRow(memory, other.id).getByRole("button", { name: "Pin", exact: true }).click()
  await expect(memoryRow(memory, other.id).getByRole("button", { name: "Unpin", exact: true })).toBeVisible()
  await expect(row.getByRole("textbox", { name: "Edit memory" })).toHaveValue("Half a sentence I have not finished")
})

test("what is forgotten is gone from the screen, the disk and every later request, after a restart too", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "memory-forget")
  const name = word("narwhal")
  const memory = await openMemory(page)
  await add(memory, `The search index rebuilds on the ${name} host`, "fact")
  await closeSettings(page)
  expect(await ask(page, model, "On which host does the search index rebuild?", "On that host.")).toContain(name)
  expect(filesWith(path.join(dataFolder(), "brain"), name)).not.toEqual([])

  await forget(await openMemory(page), name)
  await closeSettings(page)
  // The bytes are gone from brain.db and from the log SQLite keeps beside it.
  expect(filesWith(path.join(dataFolder(), "brain"), name)).toEqual([])
  expect((await entries(project)).map((entry) => entry.text).join("\n")).not.toContain(name)
  // The session that was told it, and a new one.
  expect(await ask(page, model, "Is the search index host still the same one?", "I do not know a host.")).not.toContain(
    name,
  )
  await openProject(page, project)
  await newSession(page)
  expect(await ask(page, model, "On which host does the search index rebuild now?", "No host is known.")).not.toContain(
    name,
  )

  await restartEngine()
  await page.reload()
  await openProject(page, project)
  await expect(memoryRow(await openMemory(page), name)).toHaveCount(0)
  await closeSettings(page)
  await newSession(page)
  expect(
    await ask(page, model, "Which host rebuilds the search index after the restart?", "Still none known."),
  ).not.toContain(name)
  expect(filesWith(path.join(dataFolder(), "brain"), name)).toEqual([])
})

test("a second open window drops what the first one forgot once it is looked at", async ({ page }) => {
  const project = await openSession(page, "memory-windows")
  const name = word("pangolin")
  const forgotten = await remember(project, `The staging cluster is called ${name}`)
  const kept = await remember(project, `The ${word("gecko")} job owns the nightly report`)
  const second = await secondWindow(page)
  const memory = await openMemory(second)
  await expect(memoryRow(memory, name)).toBeVisible()
  await memoryRow(memory, kept.id).getByRole("button", { name: "Edit", exact: true }).click()
  await memoryRow(memory, kept.id)
    .getByRole("textbox", { name: "Edit memory" })
    .fill("Half a sentence in the second window")

  await forget(await openMemory(page), name)
  await focusWindow(second)
  await expect(memoryRow(memory, name)).toHaveCount(0)
  // Reading the list again takes nothing the person was typing.
  await expect(memoryRow(memory, kept.id).getByRole("textbox", { name: "Edit memory" })).toHaveValue(
    "Half a sentence in the second window",
  )
  // An edit of an entry forgotten meanwhile says so and brings nothing back.
  const gone = await engine("PATCH", `/memory/${forgotten.id}`, {
    directory: project,
    body: { text: "x" },
  })
  expect(gone.status).toBe(400)
  expect(gone.body).toMatchObject({ data: { code: "not-found" } })
  const here = (await entries(project)).filter((entry) => entry.scope === "repository")
  expect(here.map((entry) => entry.id)).toEqual([kept.id])
  await second.close()
})

test("a pinned entry goes with every request until it is unpinned, and an archived one with none", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "memory-pin")
  const name = word("axolotl")
  const saved = await remember(project, `Branch names here start with ${name}`)
  const other = "Explain what the readme of this repository says."
  expect(await ask(page, model, other, "It is short.")).not.toContain(name)

  const memory = await openMemory(page)
  await memoryRow(memory, name).getByRole("button", { name: "Pin", exact: true }).click()
  await expect(memory.getByText("Pinned: it now goes with every request.")).toBeVisible()
  await openProject(page, project)
  await newSession(page)
  expect(await ask(page, model, "Explain what the readme says once more.", "Still short.")).toContain(name)

  const pinned = await openMemory(page)
  await memoryRow(pinned, name).getByRole("button", { name: "Unpin", exact: true }).click()
  await memoryRow(pinned, name).getByRole("button", { name: "Archive", exact: true }).click()
  await expect(memoryRow(pinned, name)).toHaveCount(0)
  await pinned.getByRole("tab", { name: "Archived", exact: true }).click()
  await expect(memoryRow(pinned, name)).toBeVisible()
  await closeSettings(page)
  expect(await ask(page, model, "How do branch names here start?", "I cannot say.")).not.toContain(name)

  const archived = await openMemory(page)
  await archived.getByRole("tab", { name: "Archived", exact: true }).click()
  await memoryRow(archived, name).getByRole("button", { name: "Restore", exact: true }).click()
  await expect(memoryRow(archived, name)).toHaveCount(0)
  await closeSettings(page)
  expect(await ask(page, model, "How do the branch names here start again?", "With that word.")).toContain(name)
  expect((await entries(project, "active")).map((entry) => entry.id)).toContain(saved.id)
})

test("odd text is kept as words: emoji, right to left, markup, paths and hidden characters", async ({ page }) => {
  const project = await openSession(page, "memory-odd")
  const markup = `<img src=x onerror="window.__ran = true"><script>window.__ran = true</script> stays text ${word("ibis")}`
  const rtl = `הפריסה רצה דרך 🦓 ${word("lemur")} ../../etc/passwd`
  const memory = await openMemory(page)
  await add(memory, markup, "fact")
  await add(memory, rtl, "fact")
  await expect(memoryRow(memory, markup)).toBeVisible()
  await expect(memoryRow(memory, rtl)).toBeVisible()
  expect(await page.evaluate(() => "__ran" in window)).toBe(false)
  await expect(memory.locator(".settings-memory-list img")).toHaveCount(0)
  // The box takes what one memory may hold.
  await expect(memory.getByLabel("New memory")).toHaveAttribute("maxlength", "1000")

  // Past the box: line breaks and hidden characters go, a null byte stays harmless, too much is refused.
  const broken = await remember(project, `First line\nsecond\u200b line\u202e of ${word("tapir")}\u0000 end`)
  expect(broken.text).not.toMatch(/[\n\u200b\u202e]/)
  expect((await entries(project)).map((entry) => entry.text)).toContain(broken.text)
  for (const text of ["", "   ", "\u200b", "x".repeat(1_001), "word ".repeat(200_000)]) {
    const refused = await engine("POST", "/memory", {
      directory: project,
      body: { kind: "fact", text, scope: "repository" },
    })
    expect(refused.status, JSON.stringify(text.slice(0, 20))).toBe(400)
  }
  expect((await entries(project)).filter((entry) => entry.scope === "repository")).toHaveLength(3)
})

test("hundreds of entries stay listed, searchable and small in a request", async ({ page, model }) => {
  const project = await openSession(page, "memory-many")
  const name = word("capybara")
  // One more than a repository keeps in use: the least useful goes to the archive, nothing is lost.
  for (let index = 0; index < 301; index++)
    await remember(
      project,
      index === 150 ? `Module ${index} belongs to ${name}` : `Module ${index} belongs to crew ${index * 7}`,
    )
  const all = await entries(project)
  expect(all.filter((entry) => entry.scope === "repository")).toHaveLength(301)
  expect(all.filter((entry) => entry.scope === "repository" && entry.status === "active")).toHaveLength(300)
  const memory = await openMemory(page)
  await expect(memory.locator('[data-component="settings-memory-entry"]')).toHaveCount(300)
  await memory.getByRole("searchbox", { name: "Search memory" }).fill(name)
  await expect(memory.locator('[data-component="settings-memory-entry"]')).toHaveCount(1)
  await closeSettings(page)
  const carried = await ask(page, model, `Which module belongs to ${name}?`, "Module 150.")
  expect(carried).toContain(name)
  // A few lines of the three hundred, not the list.
  expect(carried.match(/belongs to crew/g)?.length ?? 0).toBeLessThan(20)
})

test("rules and memory files show where they come from, and an untrusted repository's BRAIN.md waits", async ({
  page,
  model,
}) => {
  const project = await newProject("memory-files")
  const rule = `Never edit files under ${word("generated")}/`
  const planted = `The release password helper lives in ${word("planted")}`
  await writeFiles(project, {
    ".vector/RULES.md": `# Rules\n\n- ${rule}\n`,
    "BRAIN.md": `# Brain\n\n## Decisions\n\n- ${planted}\n`,
    "vector.json": JSON.stringify({ command: { hi: { template: "hi" } } }),
  })
  const trust = await answerTrustWhenAsked(page, "not now")
  await openProject(page, project)
  await newSession(page)
  await trust.answered()
  const carried = await ask(page, model, "Where does the release password helper live?", "I do not know.")
  expect(carried).not.toContain(planted)

  const memory = await openMemory(page)
  await expect(memoryRow(memory, rule)).toContainText("From the repository's .vector/RULES.md")
  await expect(memoryRow(memory, rule).getByRole("button")).toHaveCount(0)
  await expect(memoryRow(memory, rule)).toContainText("Change it in .vector/RULES.md")
  await expect(memory.getByText("This repository has settings you have not trusted")).toBeVisible()
  await memory.getByRole("tab", { name: /^Needs review/ }).click()
  await expect(memoryRow(memory, planted)).toContainText(
    "This repository's settings are not trusted yet, so its memory waits.",
  )
  await expect(memoryRow(memory, planted).getByRole("button", { name: "Approve" })).toHaveCount(0)
  // Nor does the route approve, edit or delete what a file says.
  const held = (await entries(project, "review")).find((entry) => entry.text === planted)!
  expect(held).toMatchObject({ status: "quarantined", hold: "untrusted-repository" })
  for (const body of [{ action: "approve" }, { text: "Mine now" }, { action: "archive" }] as const)
    expect((await engine("PATCH", `/memory/${held.id}`, { directory: project, body })).status).toBe(400)
  expect((await engine("DELETE", `/memory/${held.id}`, { directory: project })).status).toBe(400)
  expect((await entries(project, "review")).map((entry) => entry.text)).toContain(planted)
})

test("the command line changes the same memory, and the open page follows", async ({ page, model }) => {
  const project = await openSession(page, "memory-cli")
  const name = word("okapi")
  const memory = await openMemory(page)
  const added = await vectorCli(["memory", "add", "--kind", "fact", `The ${name} service owns exports`], project)
  expect(added.code, added.stderr).toBe(0)
  await focusWindow(page)
  await expect(memoryRow(memory, name)).toBeVisible()
  const found = await vectorCli(["memory", "search", name], project)
  expect(`${found.stdout}${found.stderr}`).toContain(`The ${name} service owns exports`)
  const id = (await entries(project)).find((entry) => entry.text.includes(name))!.id
  const forgotten = await vectorCli(["memory", "forget", id], project)
  expect(forgotten.code, forgotten.stderr).toBe(0)
  await focusWindow(page)
  await expect(memoryRow(memory, name)).toHaveCount(0)
  await closeSettings(page)
  expect(await ask(page, model, `Which service owns exports?`, "None that I know.")).not.toContain(name)
})

test("the memory tool finds and adds, and can put away but not delete or touch the person's own", async ({
  page,
  model,
}) => {
  const project = await openSession(page, "memory-tool")
  const own = await remember(project, `The ${word("bison")} ledger closes on Fridays`)
  const lesson = `Run the ${word("dingo")} suite before a release`
  await model.queue(
    { tools: [{ name: "memory", input: { action: "add", kind: "lesson", text: lesson } }] },
    { text: "Saved a lesson." },
  )
  await sendPrompt(page, "Remember the suite to run before a release.")
  await waitForReply(page, "Saved a lesson.")
  const learned = (await entries(project, "learned")).find((entry) => entry.text === lesson)!
  expect(learned).toMatchObject({ origin: "agent", status: "active" })

  await model.queue(
    {
      tools: [
        { name: "memory", input: { action: "forget", id: own.id } },
        { name: "memory", input: { action: "forget", id: learned.id } },
        { name: "memory", input: { action: "search", text: "ledger closes" } },
      ],
    },
    { text: "Tried to put both away." },
  )
  await sendPrompt(page, "Forget both of those memories now.")
  await waitForReply(page, "Tried to put both away.")
  const after = await entries(project)
  expect(after.find((entry) => entry.id === own.id)).toMatchObject({ status: "active" })
  expect(after.find((entry) => entry.id === learned.id)).toMatchObject({ status: "archived" })
  expect(sent((await model.chats()).at(-1)!)).toContain(own.text)

  const memory = await openMemory(page)
  await expect(
    memory.locator('[data-component="settings-memory-learned-entry"]').filter({ hasText: lesson }),
  ).toHaveCount(0)
  await memory.getByRole("tab", { name: "Archived", exact: true }).click()
  await expect(memoryRow(memory, lesson)).toContainText("Vector learned this")
})

test.describe("without the engine", () => {
  test.use({ allowedErrors: { "the test takes the page off the network": /ERR_INTERNET_DISCONNECTED/ } })

  test("an engine that cannot be reached leaves the page, the list and the typed words, and says so", async ({
    page,
    context,
  }) => {
    const project = await openSession(page, "memory-offline")
    const kept = await remember(project, `The ${word("puffin")} job runs at noon`)
    const memory = await openMemory(page)
    await expect(memoryRow(memory, kept.id)).toBeVisible()
    await memory.getByLabel("New memory").fill("Keep this while the engine is away")
    await context.setOffline(true)
    await memory.getByRole("button", { name: "Remember", exact: true }).click()
    await expect(memory.getByRole("alert")).toBeVisible()
    await focusWindow(page)
    await expect(memory.getByText("Memory is not available.")).toBeVisible()
    await expect(memoryRow(memory, kept.id)).toBeVisible()
    await expect(memory.getByLabel("New memory")).toHaveValue("Keep this while the engine is away")
    await context.setOffline(false)
    await memory.getByRole("button", { name: "Remember", exact: true }).click()
    await expect(memoryRow(memory, "Keep this while the engine is away")).toBeVisible()
    await expect(memory.getByText("Memory is not available.")).toHaveCount(0)
  })
})

test("the search of Settings finds the page", async ({ page }) => {
  await openSession(page, "memory-door")
  const settings = await openSettings(page)
  await settings
    .getByRole("searchbox")
    .or(settings.getByPlaceholder(/Search settings/i))
    .first()
    .fill("remember")
  await settings.getByText("Memory", { exact: true }).first().click()
  await expect(page.locator(".settings-memory").getByRole("heading", { name: "What Vector remembers" })).toBeVisible()
  await memorySection(page.locator(".settings-memory"), "Documents")
})
