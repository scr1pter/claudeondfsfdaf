import { expect, test } from "bun:test"
import path from "node:path"
import { publishedDesktopVersion, release121, release121Copy, release121Version } from "../src/data/vector-releases"

// The website deploys from main before the app release that has these changes is out, so each page says they are coming
// until the download page offers it, and keeps what holds in the version it offers now.
const docs = path.join(import.meta.dir, "../src/pages/docs")
const read = async (name: string) =>
  (await Bun.file(path.join(docs, `${name}.astro`)).text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
const local = await read("local")
const permissions = await read("permissions")
const LABEL = "{release121.since}"

test("the release label follows the version the download page offers", () => {
  expect(release121Version).toBe("1.99.121")
  expect(release121Copy("1.99.112")).toEqual({ since: "Coming in a later desktop release:", shipped: false })
  // /docs/zdr says the same of zero data retention, which ships with it: not in 1.99.120 or earlier.
  expect(release121Copy("1.99.120").shipped).toBe(false)
  expect(release121Copy("1.99.121")).toEqual({ since: "From desktop 1.99.121:", shipped: true })
  expect(release121Copy("1.100.0").shipped).toBe(true)
  expect(release121Copy("2.0.0").shipped).toBe(true)
  expect(release121.shipped).toBe(Bun.semver.order(publishedDesktopVersion, release121Version) >= 0)
})

test("each change waiting for that release starts with its label", () => {
  for (const [page, claim] of [
    [local, "while Vector Local is on, the agent's shell commands run in Vector's sandbox on macOS"],
    [local, "in the sandbox, commands cannot read SSH or GPG keys"],
    [local, "Web access None holds the programs the agent starts as the list says."],
    [local, "only the hook itself is kept as it is."],
    [local, "two kinds of repository inside yours are not covered"],
    [local, "when a command makes a repository in the very folder you opened"],
    [local, "the same holds for the shell commands of agent workspaces, Swarms and automations and for the stdio MCP"],
    [local, "local.catalog_path names a model catalog file"],
    [permissions, "a settings change or a reload of the folder keeps what you allowed always until Vector quits."],
    [permissions, "Settings, Permissions lists what you allowed always"],
    [permissions, "to stop trusting a repository, open Settings, Repository trust"],
    [permissions, "Vector says so after the failed command, and Vector Local's sandbox does the same"],
    [permissions, "the mode a new conversation starts in. Vector asks before every change to a file and every command"],
    [permissions, "a change of mode counts from the next edit or command"],
    [permissions, "two things run without a question in Manual"],
    [permissions, "only your message box sets the mode"],
    [permissions, "in a conversation in Manual , a question for each edit and command"],
    [permissions, "both sandboxes also keep the Git config and hooks of the repository you opened"],
  ] as const)
    expect(page).toContain(`${LABEL} ${claim}`)
})

test("the pages keep what holds up to the version the download page offers", () => {
  expect(local).toContain(
    "Up to desktop 1.99.112, Vector Local puts the agent's shell commands in Vector's sandbox only with Web access None",
  )
  expect(local).toContain(
    "those of agent workspaces, Swarms and automations run outside it, whatever Web access is set to, MCP servers and language servers run outside it, and Windows has no such block.",
  )
  expect(local).toContain("Up to desktop 1.99.112, Vector does not read this setting.")
  expect(permissions).toContain("until Vector restarts or reloads that folder; it is not saved to disk.")
  expect(permissions).toContain(
    "Up to desktop 1.99.112, Manual asks only where the rules below ask, and Vector's defaults allow most edits and commands.",
  )
})

test("the Vector Local page promises the sandbox to every agent whose shell commands run in one", async () => {
  // The V2 session engine runs agent workspaces, Swarms and automations. Its shell tool starts a command in the sandbox
  // the engine gives it, or not at all.
  const bash = await Bun.file(path.join(import.meta.dir, "../../core/src/tool/bash.ts")).text()
  expect(bash).toContain("local.decide({ shell, command: input.command, cwd: target.canonical, workspaceRoot })")
  expect(bash).toContain('if (sandbox?.type === "refused") return yield* new ToolFailure({ message: sandbox.message })')
  expect(local).toContain("That holds for a conversation, its subagents, agent workspaces , Swarms and automations.")
})
