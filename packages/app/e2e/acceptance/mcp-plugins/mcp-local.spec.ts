import path from "node:path"
import {
  composer,
  expect,
  lastUserText,
  newProject,
  openProject,
  pickMode,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { MARKER } from "./mcp-protocol"
import {
  enterSession,
  addLocal,
  allText,
  closeDialog,
  engineJSON,
  alive,
  flip,
  integrationStore,
  mcpRow,
  mcpStatus,
  openMcpDialog,
  readLog,
  removeServer,
  starts,
  stdioServer,
  toast,
  token,
  toolNames,
} from "./support"

// Feature 49, MCP (local servers): a user adds a stdio server from the sidebar's MCP dialog by name and command; the
// engine starts it in the project's scope, its tool reaches the model, its prompts become slash commands and its
// resources @ mentions; the dialog's switch turns it off and on, the choice survives an engine restart, and Remove
// takes it out of the project's integration store. The server is mcp-stdio.ts, copied into the run's temporary folder;
// its log shows every start, call and exit.

test("a local server added from the MCP dialog connects, its tool reaches the model, and it turns off, on and is removed", async ({
  page,
  model,
}) => {
  const project = await newProject("mcp-local")
  const server = stdioServer()
  const log = server.log("echo")
  const word = token("echo")
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openMcpDialog(page)
  await expect(dialog).toContainText("0 of 0 connected")
  await expect(dialog).toContainText("No MCPs configured")
  await addLocal(dialog, "echo", server.command("echo", log))
  await expect(toast(page, "MCP connected")).toBeVisible()
  const row = mcpRow(dialog, "echo")
  await expect(row).toContainText("connected")
  await expect(dialog).toContainText("1 of 1 connected")
  // The form clears once the server connected.
  await expect(dialog.getByPlaceholder("Name, e.g. filesystem")).toHaveValue("")

  // Behind it: the engine runs it for this project, and keeps it in the project's integration store (outside the
  // repository), as the command the user typed.
  await expect.poll(async () => (await mcpStatus(project)).echo?.status).toBe("connected")
  expect(integrationStore(project)?.mcp?.echo).toMatchObject({
    type: "local",
    command: ["bun", server.script, "--log", log, "--label", "echo"],
    enabled: true,
  })
  await expect.poll(() => starts(log).length).toBe(1)
  const first = starts(log)[0]

  // The model gets the server's tool and its answer.
  await closeDialog(dialog)
  await model.tool("echo_echo", { text: word }, "The echo server answered.")
  await pickMode(page, "Full access")
  await sendPrompt(page, `Echo ${word} through the MCP server`)
  await waitForReply(page, "The echo server answered.")
  const [ask, after] = await model.chats()
  expect(toolNames(ask)).toContain("echo_echo")
  expect(allText(after)).toContain(`echo echoed: ${word}`)
  expect(
    readLog(log).filter((entry) => entry.method === "tools/call").map((entry) => entry.params?.arguments),
  ).toEqual([{ text: word }])
  // One add started one process, and the turn did not start another.
  expect(starts(log)).toHaveLength(1)

  // Off: the process stops, the store keeps the choice, and the next turn offers no echo tool.
  const off = await openMcpDialog(page)
  await flip(mcpRow(off, "echo"))
  await expect(mcpRow(off, "echo")).toContainText("disabled")
  await expect(off).toContainText("0 of 1 connected")
  await expect.poll(async () => (await mcpStatus(project)).echo?.status).toBe("disabled")
  expect(integrationStore(project)?.mcp?.echo?.enabled).toBe(false)
  await expect.poll(() => alive(first.pid)).toBe(false)
  await closeDialog(off)
  await model.text("No echo tool this time.")
  await sendPrompt(page, `Anything else ${word}?`)
  await waitForReply(page, "No echo tool this time.")
  expect(toolNames((await model.chats()).at(-1)!)).not.toContain("echo_echo")

  // An engine restart keeps it off and does not start it.
  await restartEngine()
  await page.reload()
  await expect(composer(page)).toBeVisible()
  const restarted = await openMcpDialog(page)
  await expect(mcpRow(restarted, "echo")).toContainText("disabled")
  expect((await mcpStatus(project)).echo?.status).toBe("disabled")
  expect(starts(log)).toHaveLength(1)

  // On again: a new process.
  await flip(mcpRow(restarted, "echo"))
  await expect(mcpRow(restarted, "echo")).toContainText("connected")
  await expect.poll(() => starts(log).length).toBe(2)
  expect(integrationStore(project)?.mcp?.echo?.enabled).toBe(true)
  const second = starts(log)[1]

  // Remove asks once more, then takes it out of the engine and the store, and stops it.
  await mcpRow(restarted, "echo").getByRole("button", { name: "Remove", exact: true }).click()
  await mcpRow(restarted, "echo").getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(toast(page, "Integration removed")).toBeVisible()
  await expect(mcpRow(restarted, "echo")).toHaveCount(0)
  await expect(restarted).toContainText("No MCPs configured")
  await expect.poll(async () => Object.keys(await mcpStatus(project))).not.toContain("echo")
  expect(integrationStore(project)?.mcp?.echo).toBeUndefined()
  await expect.poll(() => alive(second.pid)).toBe(false)
})

test("a server whose command cannot start is reported as failed, with the reason, and the form keeps what was typed", async ({
  page,
}) => {
  const project = await newProject("mcp-broken")
  const server = stdioServer()
  const missing = path.join(server.dir, "no-such-server.ts")
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "broken", `bun ${missing}`)
  await expect(toast(page, "MCP not connected")).toBeVisible()
  await expect(toast(page, "MCP connected")).toHaveCount(0)
  const row = mcpRow(dialog, "broken")
  await expect(row).toContainText("failed")
  await expect(dialog).toContainText("0 of 1 connected")
  // So the user can correct it.
  await expect(dialog.getByPlaceholder("Name, e.g. filesystem")).toHaveValue("broken")

  await expect.poll(async () => (await mcpStatus(project)).broken?.status).toBe("failed")
  const error = (await mcpStatus(project)).broken?.error ?? ""
  expect(error.length).toBeGreaterThan(0)
  // The row shows the engine's reason.
  await expect(row).toContainText(error.slice(0, 30))

  await row.getByRole("button", { name: "Remove", exact: true }).click()
  await row.getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(row).toHaveCount(0)
  expect(integrationStore(project)?.mcp?.broken).toBeUndefined()
})

test("a server that dies while connected shows failed in the open dialog, and its switch starts it again", async ({
  page,
}) => {
  const project = await newProject("mcp-dies")
  const server = stdioServer()
  const log = server.log("dies")
  await openProject(page, project)
  await enterSession(page)

  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "echo", server.command("echo", log))
  const row = mcpRow(dialog, "echo")
  await expect(row).toContainText("connected")
  await expect.poll(() => starts(log).length).toBe(1)
  const pid = starts(log)[0].pid

  // The process goes away under the engine; the dialog stays open and is not reloaded.
  process.kill(pid, "SIGKILL")
  await expect.poll(async () => (await mcpStatus(project)).echo?.status).toBe("failed")
  await expect(row).toContainText("failed")
  await expect(dialog).toContainText("0 of 1 connected")

  await flip(row)
  await expect(row).toContainText("connected")
  await expect.poll(() => starts(log).length).toBe(2)
  expect(alive(starts(log)[1].pid)).toBe(true)

  await row.getByRole("button", { name: "Remove", exact: true }).click()
  await row.getByRole("button", { name: "Remove server?", exact: true }).click()
  await expect(row).toHaveCount(0)
})

test("an MCP server's resource is an @ mention at once, and the engine reads it into the message", async ({
  page,
  model,
}) => {
  const project = await newProject("mcp-prompts")
  const server = stdioServer()
  const log = server.log("prompts")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "echo", server.command("echo", log))
  await expect(mcpRow(dialog, "echo")).toContainText("connected")
  await closeDialog(dialog)

  // "@" offers the server's resource; the engine reads it and sends its text with the message.
  await model.text("Friday it is.")
  await composer(page).click()
  await page.keyboard.type("@today")
  const option = page.getByRole("button", { name: /@today-notes/ })
  await expect(option).toBeVisible()
  await option.click()
  await page.keyboard.type(" what is planned?")
  await page.keyboard.press("Enter")
  await waitForReply(page, "Friday it is.")
  expect(allText((await model.chats()).at(-1)!)).toContain(`${MARKER.resource}: ship on Friday.`)
  expect(
    readLog(log)
      .filter((entry) => entry.method === "resources/read")
      .map((entry) => entry.params?.uri),
  ).toEqual(["notes://today"])
  await removeServer(project, "echo")
})

test("a server in the config offers its prompt as a slash command marked mcp, and running it sends the prompt to the model", async ({
  page,
  model,
}) => {
  const project = await newProject("mcp-prompts-config")
  const server = stdioServer()
  const log = server.log("prompts-config")
  // The user's config names the server, so the engine connects it before it first lists the project's commands.
  await restartEngine({
    config: { mcp: { echo: { type: "local", command: ["bun", server.script, "--log", log, "--label", "echo"] } } },
  })
  try {
    await openProject(page, project)
    await enterSession(page)
    await model.text("Summary on its way.")
    await composer(page).click()
    await page.keyboard.type("/echo:sum")
    const item = page.locator('[data-slash-id="custom.echo:summarize"]')
    await expect(item).toContainText("/echo:summarize")
    await expect(item).toContainText("Summarize a topic for the acceptance suite")
    await expect(item).toContainText("mcp")
    await item.click()
    await expect(composer(page)).toContainText("/echo:summarize")
    await page.keyboard.type("release-notes")
    await page.keyboard.press("Enter")
    await waitForReply(page, "Summary on its way.")
    // The engine asked the server for the prompt and sent its text, with the argument in place, to the model.
    expect(lastUserText((await model.chats()).at(-1)!.body)).toContain(
      `${MARKER.prompt} Summarize release-notes in one line.`,
    )
    expect(readLog(log).some((entry) => entry.method === "prompts/get")).toBe(true)
  } finally {
    await restartEngine()
  }
})

// Bug: the engine builds a project's command list once per instance (engine command/index.ts `InstanceState.make`
// around `init`, which reads `MCP.modelCatalog(...).prompts()` only then) and nothing rebuilds it when a server is
// added, connected or toggled; the app also reads `command.list` only once per project (global-sync/bootstrap.ts) and
// refetches only MCP status and resources after mcp.add/toggle (server-sync.tsx `refresh`). So a server added from the
// MCP dialog never offers its prompts as slash commands, not even after a window reload, until the engine restarts.
// Repro: open a session, add a stdio MCP server that has a prompt from the sidebar's MCP dialog, wait for "connected",
// GET /command?directory=<project> (no "<server>:<prompt>"), reload the window and type "/<server>:" in the composer:
// "No matching commands". The same server named in the config before the engine starts does offer it (test above).
test("an MCP server added in the app offers its prompt as a slash command at once", async ({ page }) => {
  test.fail(true, "bug: an MCP server added in the app never offers its prompts as slash commands until the engine restarts")
  const project = await newProject("mcp-prompts-live")
  const server = stdioServer()
  const log = server.log("prompts-live")
  await openProject(page, project)
  await enterSession(page)
  const dialog = await openMcpDialog(page)
  await addLocal(dialog, "echo", server.command("echo", log))
  await expect(mcpRow(dialog, "echo")).toContainText("connected")
  await closeDialog(dialog)
  // The engine already lists it.
  const listed = await engineJSON<{ name: string; source?: string }[]>("/command", project)
  expect(listed.find((command) => command.name === "echo:summarize")?.source).toBe("mcp")
  await composer(page).click()
  await page.keyboard.type("/echo:sum")
  await expect(page.locator('[data-slash-id="custom.echo:summarize"]')).toContainText("/echo:summarize")
  await removeServer(project, "echo")
})
