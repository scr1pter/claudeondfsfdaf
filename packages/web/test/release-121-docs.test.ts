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
    [local, "while Vector Local is on, the shell commands of a conversation and its subagents run in Vector's sandbox"],
    [local, "in the sandbox, commands cannot read SSH or GPG keys"],
    [local, "Web access None holds the programs the agent starts as the list says."],
    [local, "the same holds for the stdio MCP servers and language servers Vector starts"],
    [local, "local.catalog_path names a model catalog file"],
    [permissions, "a settings change or a reload of the folder keeps what you allowed always until Vector quits."],
    [permissions, "Settings, Permissions lists what you allowed always"],
    [permissions, "to stop trusting a repository, open Settings, Repository trust"],
    [permissions, "Vector says so after the failed command, and Vector Local's sandbox does the same"],
  ] as const)
    expect(page).toContain(`${LABEL} ${claim}`)
})

test("the pages keep what holds up to the version the download page offers", () => {
  expect(local).toContain(
    "Up to desktop 1.99.112, Vector Local puts the agent's shell commands in Vector's sandbox only with Web access None",
  )
  expect(local).toContain("MCP servers and language servers run outside it, and Windows has no such block.")
  expect(local).toContain("Up to desktop 1.99.112, Vector does not read this setting.")
  expect(permissions).toContain("until Vector restarts or reloads that folder; it is not saved to disk.")
})

test("the Vector Local page promises no sandbox to agents whose shell commands run without one", async () => {
  // The V2 session engine runs agent workspaces, Swarms and automations. Its shell tool asks before a command that may
  // reach the network and starts it unwrapped; once it has a sandbox, the page may say so.
  const bash = await Bun.file(path.join(import.meta.dir, "../../core/src/tool/bash.ts")).text()
  expect(bash).toContain("LocalCommand.networked(input.command)")
  expect(bash).not.toMatch(/sandbox/i)
  expect(local).toContain(
    "Agent workspaces , Swarms and automations run their shell commands outside the sandbox, whatever Web access is set to.",
  )
  expect(local).toContain(
    "In every version, the shell commands of agent workspaces, Swarms and automations run outside it.",
  )
})
