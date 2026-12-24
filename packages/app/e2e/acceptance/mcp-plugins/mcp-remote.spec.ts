import { rmSync, writeFileSync } from "node:fs"
import { expect, newProject, openProject, pickMode, restartEngine, sendPrompt, test, waitForReply } from "../helpers"
import {
  enterSession,
  addRemote,
  allText,
  closeDialog,
  credentialText,
  fakeBrowser,
  flip,
  integrationStore,
  integrationText,
  mcpRow,
  mcpStatus,
  openMcpDialog,
  remoteMcp,
  removeServer,
  toast,
  token,
  toolNames,
} from "./support"

// Feature 49, MCP (remote servers): a user adds a server by URL from the MCP dialog, optionally naming the environment
// variable that holds its bearer token; the engine refuses a plain-HTTP public URL and the form an invalid variable
// name; a server that needs OAuth shows "needs auth" and its switch signs in through the browser on the engine's
// computer. The servers are loopback fakes (support.ts remoteMcp), the OAuth one its own issuer; the browser is a
// script the engine's xdg-open runs through $BROWSER (support.ts fakeBrowser).

const SECRET = `acceptance-secret-${Date.now().toString(36)}`
const browser = { script: "", off: "" }
// Servers a test leaves behind when it ends early, removed before the engine is restored, and the fakes to close.
const leftovers: { project: string; name: string }[] = []
const fakes: Awaited<ReturnType<typeof remoteMcp>>[] = []
const serve = async (options: Parameters<typeof remoteMcp>[0]) => {
  const remote = await remoteMcp(options)
  fakes.push(remote)
  return remote
}

test.beforeAll(async () => {
  const fake = fakeBrowser()
  browser.script = fake.script
  browser.off = fake.off
  rmSync(browser.off, { force: true })
  await restartEngine({ env: { ACCEPTANCE_MCP_TOKEN: SECRET, BROWSER: fake.script } })
})

test.afterAll(async () => {
  rmSync(browser.off, { force: true })
  await Promise.all(leftovers.map((item) => removeServer(item.project, item.name)))
  await restartEngine()
  await Promise.all(fakes.map((remote) => remote.close()))
})

test("a remote server takes its bearer token from an environment variable of the engine, and its tool runs", async ({
  page,
  model,
}) => {
  const project = await newProject("mcp-remote-bearer")
  const remote = await serve({ label: "remote", bearer: SECRET })
  const word = token("remote")
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openMcpDialog(page)
  await addRemote(dialog, "remote", remote.url, "ACCEPTANCE_MCP_TOKEN")
  await expect(toast(page, "MCP connected")).toBeVisible()
  await expect(mcpRow(dialog, "remote")).toContainText("connected")
  await expect.poll(async () => (await mcpStatus(project)).remote?.status).toBe("connected")
  // The store keeps a reference to the variable, never the token; the server got the token itself.
  expect(integrationStore(project)?.mcp?.remote).toMatchObject({
    type: "remote",
    url: remote.url,
    headers: { Authorization: "Bearer {env:ACCEPTANCE_MCP_TOKEN}" },
  })
  expect(integrationText(project)).not.toContain(SECRET)
  expect(credentialText()).not.toContain(SECRET)
  expect(remote.requests.some((item) => item.rpc === "initialize" && item.authorization === `Bearer ${SECRET}`)).toBe(
    true,
  )

  await closeDialog(dialog)
  await model.tool("remote_echo", { text: word }, "The remote server answered.")
  await pickMode(page, "Full access")
  await sendPrompt(page, `Call the remote echo with ${word}`)
  await waitForReply(page, "The remote server answered.")
  const [ask, after] = await model.chats()
  expect(toolNames(ask)).toContain("remote_echo")
  expect(allText(after)).toContain(`remote echoed: ${word}`)
  expect(remote.calls().map((item) => JSON.parse(item.body ?? "{}").params?.arguments)).toEqual([{ text: word }])

  const again = await openMcpDialog(page)
  await mcpRow(again, "remote").getByRole("button", { name: "Remove", exact: true }).click()
  await mcpRow(again, "remote").getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(mcpRow(again, "remote")).toHaveCount(0)
  expect(integrationStore(project)?.mcp?.remote).toBeUndefined()
})

test("the form refuses an invalid variable name, the engine a plain-HTTP public URL, and nothing is kept", async ({
  page,
}) => {
  const project = await newProject("mcp-remote-refused")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)

  await addRemote(dialog, "refused", "https://mcp.example.invalid/mcp", "not a variable!")
  await expect(toast(page, "Invalid environment variable")).toBeVisible()
  expect(Object.keys(await mcpStatus(project))).not.toContain("refused")

  // Plain HTTP is for this computer or network only; the engine says so and stores nothing.
  await addRemote(dialog, "refused", "http://mcp.example.com/mcp")
  await expect(toast(page, "MCP not connected")).toBeVisible()
  await expect(page.getByText(/MCP remote URLs must use HTTPS/).first()).toBeVisible()
  await expect(mcpRow(dialog, "refused")).toHaveCount(0)
  expect(Object.keys(await mcpStatus(project))).not.toContain("refused")
  expect(integrationStore(project)?.mcp?.refused).toBeUndefined()
  // What was typed stays for the user to correct.
  await expect(dialog.getByPlaceholder("https://your-mcp-server.example/mcp")).toHaveValue("http://mcp.example.com/mcp")
})

test("a server that needs OAuth shows needs auth, and its switch signs in through the browser with PKCE", async ({
  page,
  model,
}) => {
  const project = await newProject("mcp-remote-oauth")
  const remote = await serve({ label: "secure", oauth: true })
  const links = fakeBrowser().links().length
  const word = token("secure")
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openMcpDialog(page)
  await addRemote(dialog, "secure", remote.url)
  await expect(toast(page, "Authorization required")).toBeVisible()
  const row = mcpRow(dialog, "secure")
  await expect(row).toContainText("needs auth")
  expect((await mcpStatus(project)).secure?.status).toBe("needs_auth")
  // The engine found the issuer from the server's 401.
  expect(remote.requests.some((item) => item.path.startsWith("/.well-known/oauth-protected-resource"))).toBe(true)

  // The switch starts sign-in: the engine opens the issuer's authorization page, and the browser comes back to the
  // engine's callback with the code.
  await flip(row)
  await expect(row).toContainText("connected")
  await expect.poll(async () => (await mcpStatus(project)).secure?.status).toBe("connected")
  const opened = fakeBrowser().links().slice(links)
  expect(opened).toHaveLength(1)
  const authorize = new URL(opened[0])
  expect(`${authorize.origin}${authorize.pathname}`).toBe(`${remote.base}/authorize`)
  expect(authorize.searchParams.get("code_challenge_method")).toBe("S256")
  expect(authorize.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:19876/mcp/oauth/callback")
  expect(remote.requests.some((item) => item.path === "/register" && item.method === "POST")).toBe(true)
  expect(remote.requests.some((item) => item.path === "/token" && item.method === "POST")).toBe(true)
  const [access] = [...remote.issued]
  expect(access).toBeTruthy()
  expect(remote.requests.some((item) => item.rpc === "tools/list" && item.authorization === `Bearer ${access}`)).toBe(
    true,
  )
  // The token is the engine's credential, never part of the project's MCP config.
  expect(integrationStore(project)?.mcp?.secure).toMatchObject({ type: "remote", url: remote.url })
  expect(integrationText(project)).not.toContain(access)

  await closeDialog(dialog)
  await model.tool("secure_echo", { text: word }, "The signed-in server answered.")
  await pickMode(page, "Full access")
  await sendPrompt(page, `Call the signed-in echo with ${word}`)
  await waitForReply(page, "The signed-in server answered.")
  expect(allText((await model.chats())[1])).toContain(`secure echoed: ${word}`)

  // Remove drops the credentials with the server: added again, it needs sign-in again.
  const again = await openMcpDialog(page)
  await mcpRow(again, "secure").getByRole("button", { name: "Remove", exact: true }).click()
  await mcpRow(again, "secure").getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(toast(page, "Integration removed")).toBeVisible()
  await expect(mcpRow(again, "secure")).toHaveCount(0)
  expect(credentialText()).not.toContain(access)
  await addRemote(again, "secure", remote.url)
  await expect(mcpRow(again, "secure")).toContainText("needs auth")
  await mcpRow(again, "secure").getByRole("button", { name: "Remove", exact: true }).click()
  await mcpRow(again, "secure").getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(mcpRow(again, "secure")).toHaveCount(0)
})

// Known claim extensibility#App MCP OAuth: the engine opens the sign-in page on its own computer and waits up to five
// minutes for the callback; when it cannot open a browser it publishes mcp.browser.open.failed, which nothing in the app
// subscribes to, so the user never sees the link.
// Repro: add a remote server that needs OAuth on an engine whose computer has no browser (here the fake browser exits
// 3, as xdg-open does with none), click its switch in the MCP dialog: the row stays on "needs auth", no link or
// message appears, and the authenticate request hangs.
test("on an engine that cannot open a browser, the switch shows the sign-in link to open", async ({ page }) => {
  test.fail(true, "bug: the app never shows the MCP sign-in link when the engine cannot open a browser")
  const project = await newProject("mcp-remote-nobrowser")
  const remote = await serve({ label: "secure", oauth: true })
  leftovers.push({ project, name: "secure" })
  writeFileSync(browser.off, "")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)
  await addRemote(dialog, "secure", remote.url)
  await expect(mcpRow(dialog, "secure")).toContainText("needs auth")

  await flip(mcpRow(dialog, "secure"))
  await expect.poll(() => fakeBrowser().links().some((link) => link.startsWith(`${remote.base}/authorize`))).toBe(true)
  // A user without a browser on that computer needs the link itself.
  await expect(page.getByText(`${remote.base}/authorize`).or(page.locator(`a[href^="${remote.base}/authorize"]`)).first()).toBeVisible()
})
