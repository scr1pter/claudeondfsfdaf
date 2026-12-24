import path from "node:path"
import type { Locator } from "@playwright/test"
import {
  expect,
  newProject,
  openProject,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import {
  enterSession,
  allText,
  closeDialog,
  credentialText,
  fakeNpx,
  flip,
  integrationStore,
  integrationText,
  mcpRow,
  mcpStatus,
  openMcpDialog,
  openPluginsDialog,
  readLog,
  toast,
  token,
  toolNames,
} from "./support"

// Feature 50, the Plugins catalog: one-click integrations that install as repository-scoped MCP servers. A plugin
// without auth connects at once; a token plugin asks for its key in a form, keeps it in the engine's credential store
// and puts a {vault:...} reference in the config; an OAuth plugin signs in at its service. The local ones run through
// npx, here a fake npx first on the engine's PATH that starts the stdio fixture and records the package and key it was
// given (support.ts fakeNpx). Remote plugins name fixed https services (GitHub, Vercel), which the run cannot reach:
// their specs show how a failure reads, not a working connection.

const npx = { bin: "", log: "" }

test.beforeAll(async () => {
  const fake = fakeNpx()
  npx.bin = fake.bin
  npx.log = fake.log
  await restartEngine({ env: { PATH: `${fake.bin}${path.delimiter}${process.env.PATH ?? ""}` } })
})

test.afterAll(async () => {
  await restartEngine()
})

const card = (dialog: Locator, id: string) => dialog.locator(`[data-plugin="${id}"]`)

/** The fake npx's starts for one package. */
const launches = (pkg: string) =>
  readLog(npx.log).filter((entry) => entry.event === "start" && entry.argv?.includes(pkg))

test("the catalog shows how each plugin connects, and marks community and coming-soon ones", async ({ page }) => {
  const project = await newProject("plugins-catalog")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openPluginsDialog(page)
  await expect(dialog).toContainText(/0 connected · \d+ available/)

  await expect(card(dialog, "memory").getByRole("button", { name: "Connect", exact: true })).toBeVisible()
  await expect(card(dialog, "vercel").getByRole("button", { name: "Connect", exact: true })).toBeVisible()
  await expect(card(dialog, "firecrawl").getByRole("button", { name: "Connect…", exact: true })).toBeVisible()
  await expect(card(dialog, "github").getByRole("button", { name: "Connect…", exact: true })).toBeVisible()
  await expect(card(dialog, "postgres")).toContainText("Soon")
  await expect(card(dialog, "postgres").getByRole("button", { name: /^Connect/ })).toHaveCount(0)
  await expect(card(dialog, "datadog")).toContainText("Community")

  // A token plugin's Connect… opens its form, with the key field and a link to where the key is made; Install waits for
  // the key.
  await card(dialog, "firecrawl").getByRole("button", { name: "Connect…", exact: true }).click()
  const form = card(dialog, "firecrawl").locator("form")
  await expect(form.getByLabel("API key")).toBeVisible()
  await expect(form.getByRole("link", { name: /Create a key on firecrawl\.dev/ })).toBeVisible()
  await expect(form.getByRole("button", { name: "Install", exact: true })).toBeDisabled()
  await card(dialog, "firecrawl").getByRole("button", { name: "Connect…", exact: true }).click()
  await expect(form).toHaveCount(0)
  // Nothing was installed by looking.
  expect(await mcpStatus(project)).toEqual({})
})

test("a plugin without auth installs as a repository MCP server through npx, its tool runs, and it turns off and is removed", async ({
  page,
  model,
}) => {
  const project = await newProject("plugins-memory")
  const word = token("memory")
  const before = launches("@modelcontextprotocol/server-memory@2.0.0").length
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openPluginsDialog(page)
  await card(dialog, "memory").getByRole("button", { name: "Connect", exact: true }).click()
  await expect(toast(page, "MCP connected")).toBeVisible()
  await expect(card(dialog, "memory")).toContainText("Connected")
  await expect(dialog).toContainText(/1 connected · \d+ available/)
  await expect.poll(async () => (await mcpStatus(project)).memory?.status).toBe("connected")
  expect(integrationStore(project)?.mcp?.memory).toMatchObject({
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-memory@2.0.0"],
  })
  expect(launches("@modelcontextprotocol/server-memory@2.0.0")).toHaveLength(before + 1)

  await closeDialog(dialog)
  await model.tool("memory_echo", { text: word }, "The memory plugin answered.")
  await pickMode(page, "Full access")
  await sendPrompt(page, `Use the memory plugin with ${word}`)
  await waitForReply(page, "The memory plugin answered.")
  const [ask, after] = await model.chats()
  expect(toolNames(ask)).toContain("memory_echo")
  expect(allText(after)).toContain(`npx echoed: ${word}`)

  // Its card's switch turns it off, and the MCP dialog shows the same server.
  const again = await openPluginsDialog(page)
  await flip(card(again, "memory"))
  await expect(card(again, "memory")).toContainText("Off")
  await expect.poll(async () => (await mcpStatus(project)).memory?.status).toBe("disabled")
  await closeDialog(again)
  const mcp = await openMcpDialog(page)
  await expect(mcpRow(mcp, "memory")).toContainText("disabled")
  await closeDialog(mcp)

  const last = await openPluginsDialog(page)
  await card(last, "memory").getByRole("button", { name: "Remove", exact: true }).click()
  await card(last, "memory").getByRole("button", { name: "Remove integration?", exact: true }).click()
  await expect(toast(page, "Integration removed")).toBeVisible()
  await expect(card(last, "memory").getByRole("button", { name: "Connect", exact: true })).toBeVisible()
  expect(integrationStore(project)?.mcp?.memory).toBeUndefined()
  expect(Object.keys(await mcpStatus(project))).not.toContain("memory")
})

test("a token plugin keeps its key out of the config and gives it only to the server process", async ({ page }) => {
  const project = await newProject("plugins-firecrawl")
  const key = `fc-${token("acceptance")}`
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openPluginsDialog(page)
  await card(dialog, "firecrawl").getByRole("button", { name: "Connect…", exact: true }).click()
  const form = card(dialog, "firecrawl").locator("form")
  await form.getByLabel("API key").fill(key)
  await expect(form.getByLabel("API key")).toHaveAttribute("type", "password")
  await form.getByRole("button", { name: "Install", exact: true }).click()
  await expect(toast(page, "MCP connected")).toBeVisible()
  await expect(card(dialog, "firecrawl")).toContainText("Connected")
  await expect(form).toHaveCount(0)

  // The config names a vault credential; the key itself reached only the process the engine started.
  await expect.poll(async () => (await mcpStatus(project)).firecrawl?.status).toBe("connected")
  expect(integrationStore(project)?.mcp?.firecrawl).toMatchObject({
    type: "local",
    command: ["npx", "-y", "firecrawl-mcp@3.34.1"],
    environment: { FIRECRAWL_API_KEY: "{vault:FIRECRAWL_API_KEY}" },
  })
  expect(integrationText(project)).not.toContain(key)
  expect(launches("firecrawl-mcp@3.34.1").at(-1)?.env).toEqual({ FIRECRAWL_API_KEY: key })

  // Remove drops the key with the integration.
  await card(dialog, "firecrawl").getByRole("button", { name: "Remove", exact: true }).click()
  await card(dialog, "firecrawl").getByRole("button", { name: "Remove integration?", exact: true }).click()
  await expect(card(dialog, "firecrawl").getByRole("button", { name: "Connect…", exact: true })).toBeVisible()
  expect(integrationStore(project)?.mcp?.firecrawl).toBeUndefined()
  expect(credentialText()).not.toContain(key)
})

test("a remote token plugin whose service cannot be reached shows Failed, keeps its token in the vault, and offers Fix token…", async ({
  page,
}) => {
  const project = await newProject("plugins-github")
  const secret = `github_pat_${token("acceptance")}`
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openPluginsDialog(page)
  await card(dialog, "github").getByRole("button", { name: "Connect…", exact: true }).click()
  const form = card(dialog, "github").locator("form")
  await form.getByLabel("Personal access token").fill(secret)
  await form.getByRole("button", { name: "Install", exact: true }).click()
  // The run reaches no real service: the engine's request to GitHub fails, and the card says so.
  await expect(toast(page, "MCP not connected")).toBeVisible()
  await expect(card(dialog, "github")).toContainText("Failed")
  await expect.poll(async () => (await mcpStatus(project)).github?.status).toBe("failed")
  expect(integrationStore(project)?.mcp?.github).toMatchObject({
    type: "remote",
    url: "https://api.githubcopilot.com/mcp/",
    headers: { Authorization: "Bearer {vault:token}" },
  })
  expect(integrationText(project)).not.toContain(secret)

  // The form stays for a corrected token; Fix token… closes and reopens it empty.
  await expect(form.getByLabel("Personal access token")).toHaveValue(secret)
  const fix = card(dialog, "github").getByRole("button", { name: "Fix token…", exact: true })
  await fix.click()
  await expect(form).toHaveCount(0)
  await fix.click()
  await expect(card(dialog, "github").locator("form").getByLabel("Personal access token")).toHaveValue("")

  await card(dialog, "github").getByRole("button", { name: "Remove", exact: true }).click()
  await card(dialog, "github").getByRole("button", { name: "Remove integration?", exact: true }).click()
  await expect(card(dialog, "github").getByRole("button", { name: "Connect…", exact: true })).toBeVisible()
  expect(integrationStore(project)?.mcp?.github).toBeUndefined()
  expect(credentialText()).not.toContain(secret)
})

test("an OAuth plugin's Connect needs its real service: unreachable, it fails instead of asking to sign in", async ({
  page,
}) => {
  const project = await newProject("plugins-vercel")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openPluginsDialog(page)
  await card(dialog, "vercel").getByRole("button", { name: "Connect", exact: true }).click()
  await expect(toast(page, "MCP not connected")).toBeVisible()
  await expect(card(dialog, "vercel")).toContainText("Failed")
  await expect(card(dialog, "vercel").getByRole("button", { name: "Authorize", exact: true })).toHaveCount(0)
  // The engine keeps the URL as it parses it, with the root path.
  expect(integrationStore(project)?.mcp?.vercel).toMatchObject({ type: "remote", url: "https://mcp.vercel.com/" })

  await card(dialog, "vercel").getByRole("button", { name: "Remove", exact: true }).click()
  await card(dialog, "vercel").getByRole("button", { name: "Remove integration?", exact: true }).click()
  await expect(card(dialog, "vercel").getByRole("button", { name: "Connect", exact: true })).toBeVisible()
})
