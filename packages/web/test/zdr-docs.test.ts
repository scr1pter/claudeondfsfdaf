import { expect, test } from "bun:test"
import path from "node:path"
import { docsNav } from "../src/data/docs-nav"

// The zero data retention page (/docs/zdr) says what Vector checks, that an agreement is the reader's own statement,
// and what it does not cover, and the pages it touches link to it.
const docs = path.join(import.meta.dir, "../src/pages/docs")
const text = async (name: string) =>
  (await Bun.file(path.join(docs, `${name}.astro`)).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

test("zero data retention has a Features page next to Vector Local", () => {
  const features = docsNav.find((group) => group.label === "Features")?.links ?? []
  const ids = features.map((link) => link.id)
  expect(ids.indexOf("zdr")).toBe(ids.indexOf("local") + 1)
  expect(features.find((link) => link.id === "zdr")?.title).toBe("Zero data retention")
})

test("the zero data retention page says what Vector checks, cannot verify and does not cover", async () => {
  const page = await text("zdr")
  expect(page).toContain("Zero data retention is not in Vector 1.99.120 or earlier.")
  expect(page).toContain("An agreement is your own statement. Vector cannot check your account with the provider")
  expect(page).toContain("A call Vector cannot check is refused, and nothing is sent.")
  for (const uncovered of [
    "Commands the agent runs in the terminal",
    "MCP servers that run on this computer",
    "Web pages and remote MCP servers",
    "Automations, parallel agents and swarms",
    "Dictation in a browser",
    "Servers here that pass prompts on without saying so",
  ])
    expect(page).toContain(uncovered)
  expect(page).toContain("Both are off while zero data retention is on, and in a conversation that started under it.")
  expect(page).toContain(
    "The model's reply stays here. vectordev.ai gets the job's progress, such as started, editing or pushing, and its result: the outcome or why it did not run here, the names of the permissions it stopped at, the number of files changed, the branch name, the commit hash and the pull request link.",
  )
  expect(page).toContain(
    "A conversation that started under zero data retention keeps the web and remote MCP servers off after you turn it off",
  )
  expect(page).toContain(
    "The desktop app and Vector in a terminal keep separate settings, each with its own agreements.",
  )
  expect(page).toContain("are not used. Settings → Zero data retention and vector zdr status say so.")
  expect(page).toContain("sees whether zero data retention is on, but not your agreements.")
  expect(page).toContain("so it is off while zero data retention is on, and until Vector can tell whether it is.")
  expect(page).toContain(
    "If you never turned zero data retention on on this computer, a config file Vector cannot read leaves it off.",
  )
  expect(page).toContain(
    "If one is deleted or changed, Vector keeps the stricter setting, writes the copy again and says so",
  )
  expect(page).toContain("It looks for a copy changed to other settings only when it starts, and only the Vector that wrote")
  expect(page).toContain("because nothing is left that says it was on.")
  expect(page).toContain("folder while Vector is open, restart Vector for a block in it to count.")
  expect(page).not.toMatch(/guarantee|compliant|certified/i)
})

test("the configuration, models, Vectorscope and Vector Local pages link to zero data retention", async () => {
  for (const name of ["configuration", "models", "vectorscope", "local"])
    expect(await Bun.file(path.join(docs, `${name}.astro`)).text()).toContain('href="/docs/zdr"')
})
