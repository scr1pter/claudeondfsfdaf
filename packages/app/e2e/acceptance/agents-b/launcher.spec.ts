import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { openLauncher, signature } from "../../utils/app"
import {
  chosen,
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  test,
  waitForReply,
  type ModelServer,
} from "../helpers"
import {
  bridgeDesktop,
  desktopTest,
  engineJSON,
  hostTile,
  LAUNCHER,
  openSessionID,
  shareScriptedProvider,
  token,
} from "./support"

// Feature 34, the agent launcher (New workspace). In the browser it shows what this build can run and starts nothing;
// agents-a/parallel.spec.ts covers its "desktop only" refusal. From the desktop app, whose parallel-workspace and
// coding-agent modules this group's desktop stand-in runs unchanged, Launch agent creates a git worktree and runs a
// Vector agent there on the run's engine, and the runtime tiles count the coding agents found on this computer (the
// fake claude and codex in desktop/bin). The launched Vector agent runs on the V2 session engine, which reads its
// provider from the config file (shareScriptedProvider).

type Workspace = {
  id: string
  name: string
  status: string
  runtime: string
  sourcePath: string
  isolatedPath: string
  isolation: string
  agentSessionId?: string
  changedFiles: string[]
}

/** The launcher, opened from a session with an answer in it, in a new repository. */
async function launcherInBrowser(page: Page, model: ModelServer) {
  const project = await newProject("launcher-web")
  const hello = token("hello")
  await model.queue({ match: hello, text: "Ready to launch." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready to launch.")
  return openLauncher(page)
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("in the browser, the launcher offers Vector on your keys, says Host locally needs the desktop app, and checks its mission", async ({
    page,
    model,
  }) => {
    const launcher = await launcherInBrowser(page, model)
    await expect(launcher.getByRole("button", { name: "Work alone" })).toHaveAttribute("aria-pressed", "true")
    // Teamwork needs the desktop's team service.
    await expect(launcher.getByRole("button", { name: /^Work together/ })).toBeDisabled()
    await expect(launcher).toContainText("Teamwork activates once Vector connects to this workspace.")
    // The engine has a provider, so Vector runs on the user's keys; the browser cannot see coding agents installed here.
    await expect(launcher.getByRole("button", { name: "Vector Ready on your keys" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await expect(launcher.getByRole("button", { name: "Host locally: Desktop app only" })).toBeVisible()
    await expect(launcher).toContainText("Host locally works in Vector's desktop app")
    const compare = launcher.getByRole("button", { name: /^Compare ready runtimes/ })
    await expect(compare).toBeDisabled()
    await expect(compare).toContainText("Needs two detected runtimes; 1 found")
    // Nothing launches without a mission.
    const launch = launcher.getByRole("button", { name: "Launch agent", exact: true })
    await expect(launch).toBeDisabled()
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Tidy the README.")
    await expect(launch).toBeEnabled()
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("   ")
    await expect(launch).toBeDisabled()
    // A coordinated run asks for a run name instead of a workspace name; Escape closes the launcher.
    await expect(launcher.getByRole("textbox", { name: "Workspace name" })).toBeVisible()
    await launcher.getByRole("button", { name: "Coordinated run", exact: true }).click()
    const swarm = page.getByRole("dialog", { name: "Coordinate agents" })
    await expect(swarm.getByRole("textbox", { name: "Run name" })).toBeVisible()
    await expect(swarm.getByRole("button", { name: "Start coordinated run", exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(swarm).toBeHidden()
    expect(await model.chats()).toHaveLength(1)
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  const DESKTOP =
    "Host locally works in Vector’s desktop app: the browser build can’t see the coding agents installed on your computer."

  test("in the browser, the launcher offers Vector on your keys, says Host locally needs the desktop app, and starts nothing", async ({
    page,
    model,
  }) => {
    const launcher = await launcherInBrowser(page, model)
    await expect(launcher.getByRole("radio", { name: /^Alone\b/ })).toBeChecked()
    // Working together needs the desktop's team service.
    await expect(launcher.getByRole("radio", { name: /^Together\b/ })).toBeDisabled()
    await expect(launcher).toContainText("Working together starts once Vector connects to this workspace.")
    // The engine has a provider, so Vector is ready; the browser cannot see coding agents installed here.
    const vector = launcher.getByRole("radio", { name: /^Vector\s*Ready$/ })
    await expect(vector).toBeChecked()
    const compare = launcher.getByRole("switch", { name: "Compare ready runtimes", exact: true })
    await expect(compare).toBeDisabled()
    await expect(launcher).toContainText("Needs two detected runtimes; 1 found")
    // Host locally says why there is nothing to choose, and choosing nothing leaves nothing to launch.
    const launch = launcher.getByRole("button", { name: "Launch agent", exact: true })
    await launcher
      .getByRole("radio", { name: /^Host locally/ })
      .and(launcher.getByTitle(DESKTOP, { exact: true }))
      .click()
    await expect(launcher.getByText(DESKTOP, { exact: true })).toBeVisible()
    await expect(launcher.getByRole("radio", { checked: true })).toHaveCount(0)
    await expect(launch).toBeDisabled()
    await launcher.getByRole("button", { name: "Back to the agent launcher", exact: true }).click()
    await expect(vector).toBeChecked()
    await expect(launch).toBeEnabled()
    // Without a mission a launch goes nowhere: the launcher stays, with the keyboard on the instructions.
    const instructions = launcher.getByRole("textbox", { name: "Agent instructions" })
    await instructions.fill("   ")
    await launch.click()
    await expect(launcher.getByRole("alert")).toBeVisible()
    await expect(instructions).toBeFocused()
    // A coordinated run asks for a run name instead of a workspace name; Escape closes the launcher.
    await expect(launcher.getByRole("textbox", { name: "Workspace name" })).toBeVisible()
    await launcher.getByRole("radio", { name: "Coordinated run", exact: true }).click()
    const swarm = page.getByRole("dialog", { name: "Coordinate agents" })
    await expect(swarm.getByRole("textbox", { name: "Run name" })).toBeVisible()
    await expect(swarm.getByRole("button", { name: "Start coordinated run", exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(swarm).toBeHidden()
    expect(await model.chats()).toHaveLength(1)
  })
})

/** Compare ready runtimes, on or off: a pressed button in the old design, a switch in the new one. */
function compared(launcher: Locator, on: boolean) {
  return launcher
    .getByRole("button", { name: /^Compare ready runtimes/, pressed: on })
    .or(launcher.getByRole("switch", { name: "Compare ready runtimes", exact: true, checked: on }))
}

/** Nothing launches without a mission: the old launcher keeps its button off, the new one says what is missing. */
async function expectMissionNeeded(launcher: Locator) {
  const launch = launcher.getByRole("button", { name: "Launch agent", exact: true })
  if (!(await signature(launcher.page()))) return expect(launch).toBeDisabled()
  await launch.click()
  await expect(launcher.getByRole("alert")).toHaveText("Describe the work this isolated agent should handle.")
  await expect(launcher.getByRole("textbox", { name: "Agent instructions" })).toBeFocused()
}

desktopTest(
  "from the desktop app, Launch agent runs Vector in its own worktree, and the runtimes count the coding agents on this computer",
  async ({ page, model, desktop }) => {
    const project = await newProject("launcher-desktop")
    const hello = token("hello")
    const mission = token("mission")
    await model.queue(
      { match: hello, text: "Ready to launch." },
      {
        match: mission,
        tools: [
          { name: "bash", input: { command: "echo isolated > isolated.txt", description: "Write isolated.txt" } },
        ],
      },
      { match: mission, text: "The isolated agent added isolated.txt." },
    )
    shareScriptedProvider()
    const stand = await desktop.start()
    await bridgeDesktop(page, stand, LAUNCHER)
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `Get ready ${hello}`)
    await waitForReply(page, "Ready to launch.")

    const launcher = await openLauncher(page)
    await expect(chosen(launcher, "One agent")).toBeVisible()
    // The fake Claude Code and Codex are installed and signed in; nothing else is.
    await expect(hostTile(launcher)).toBeVisible()
    await expect(launcher).not.toContainText(/Host locally works in Vector['’]s desktop app/)
    await expect(launcher).toContainText("Run the same mission in 3 isolated workspaces")
    await compared(launcher, false).click()
    await expect(compared(launcher, true)).toBeVisible()
    await expect(launcher).toContainText("Runs Vector, Claude Code and Codex, each in its own isolated workspace")
    await expect(launcher.getByRole("button", { name: "Launch 3 comparisons", exact: true })).toBeVisible()
    await compared(launcher, true).click()
    await expect(compared(launcher, false)).toBeVisible()

    await expectMissionNeeded(launcher)
    expect(await stand.call<Workspace[]>("/parallel/list", { args: [] })).toEqual([])
    await launcher.getByRole("textbox", { name: "Workspace name" }).fill("Notes agent")
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill(`Add isolated.txt ${mission}`)
    await launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
    await expect(launcher).toBeHidden()

    // The desktop made a worktree of the repository and ran a Vector agent there, on the engine, with the mission.
    await expect
      .poll(async () => (await stand.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 90_000 })
      .toMatch(/^(complete|needs review)$/)
    const [workspace] = await stand.call<Workspace[]>("/parallel/list", { args: [] })
    expect(workspace).toMatchObject({
      name: "Notes agent",
      runtime: "vector",
      sourcePath: project,
      isolation: "git-worktree",
    })
    expect(workspace.isolatedPath).not.toBe(project)
    expect(existsSync(path.join(workspace.isolatedPath, "isolated.txt"))).toBe(true)
    expect(existsSync(path.join(project, "isolated.txt"))).toBe(false)
    expect(workspace.changedFiles).toContain("isolated.txt")
    expect(execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: project, encoding: "utf8" })).toContain(
      `worktree ${workspace.isolatedPath}`,
    )
    const session = await engineJSON<{ directory: string }>(`/session/${workspace.agentSessionId}`)
    expect(session.directory).toBe(workspace.isolatedPath)
    const brief = (await model.hits()).find((hit) => lastUserText(hit.body).includes(mission))
    expect(lastUserText(brief!.body)).toContain(`Task: Add isolated.txt ${mission}`)
    expect(lastUserText(brief!.body)).toContain(`isolated workspace: ${workspace.isolatedPath}`)
    // The agent's turns ran on the V2 session engine, which keeps their transcript under /api/session.
    expect(JSON.stringify(await engineJSON(`/api/session/${workspace.agentSessionId}/message?limit=20`))).toContain(
      "The isolated agent added isolated.txt.",
    )
    // The page opened the agent's session: the workspace's branch heads the view.
    await expect(page.getByRole("button", { name: /^Branch vector-parallel\/notes-agent-/ })).toBeVisible()
  },
)

desktopTest(
  "a launched Vector agent's session shows its work in Vector's chat",
  async ({ page, model, desktop, pageErrors }) => {
    const project = await newProject("launcher-transcript")
    const hello = token("hello")
    const mission = token("transcript")
    const answer = "The launched agent wrote its note."
    await model.queue(
      { match: hello, text: "Ready to launch." },
      {
        match: mission,
        tools: [{ name: "bash", input: { command: "echo note > note.txt", description: "Write note.txt" } }],
      },
      { match: mission, text: answer },
    )
    shareScriptedProvider()
    const stand = await desktop.start()
    await bridgeDesktop(page, stand, LAUNCHER)
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `Get ready ${hello}`)
    await waitForReply(page, "Ready to launch.")
    const launcher = await openLauncher(page)
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill(`Write note.txt ${mission}`)
    await launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
    await expect
      .poll(async () => (await stand.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 90_000 })
      .toMatch(/^(complete|needs review)$/)
    const [workspace] = await stand.call<Workspace[]>("/parallel/list", { args: [] })
    expect(JSON.stringify(await engineJSON(`/api/session/${workspace.agentSessionId}/message?limit=20`))).toContain(
      answer,
    )
    // The agent can finish before the page has opened its session. A reload then comes back to the session it was launched
    // from.
    await expect(page.getByRole("button", { name: /^Branch vector-parallel\// })).toBeVisible()
    await page.reload()
    await expect(page.getByRole("button", { name: /^Branch vector-parallel\// })).toBeVisible()
    await expect(page.getByText(answer)).toBeVisible()
    // Its requests are not measured: the ring reads the messages, and the pop-up says there is no breakdown.
    const ring = page.getByRole("button", { name: "View context usage", exact: true }).filter({ visible: true }).first()
    await ring.hover()
    const tooltip = page
      .locator('[data-component="tooltip-v2"], [data-vxs-part="ring-tip"]')
      .filter({ hasText: /Usage|Context/ })
    await expect(tooltip).toContainText(/Tokens\s*[1-9]/)
    await ring.click()
    const popup = page.getByRole("dialog", { name: "Context", exact: true })
    await expect(popup).toContainText(/\d+% used/)
    await expect(popup).toContainText("No breakdown for this session.")
    await expect(popup.getByRole("button")).toHaveText(["Session details"])

    // The engine cannot continue this history yet. The new design has no message box there: one line says how the agent
    // stands, and what can be done.
    if (await signature(page)) {
      const notice = page.getByRole("note").filter({ hasText: "This agent is done." })
      await expect(notice).toContainText("its changes wait for your review")
      await expect(notice.getByRole("button", { name: /^Review & merge/ })).toBeVisible()
      await expect(composer(page)).toHaveCount(0)
      return
    }
    // Today's says so once a message is sent, sends nothing, and the page keeps the message.
    const followUp = `And one more line ${token("follow-up")}`
    await composer(page).click()
    await page.keyboard.type(followUp)
    await page.keyboard.press("Enter")
    await expect(page.getByText(/cannot continue it with its history yet\. Start a new chat/).first()).toBeVisible()
    await expect(composer(page)).toHaveText(followUp)
    expect((await model.hits()).filter((hit) => lastUserText(hit.body).includes(followUp))).toHaveLength(0)
    const refusal = new RegExp(` 400\\b.*/session/${workspace.agentSessionId}/prompt_async\\b`)
    await expect.poll(() => pageErrors.filter((error) => refusal.test(error)).length).toBeGreaterThan(0)
    pageErrors.splice(0, pageErrors.length, ...pageErrors.filter((error) => !refusal.test(error)))
  },
)

desktopTest(
  "a launched Vector agent whose model cannot run is reported failed, not complete",
  async ({ page, model, desktop }) => {
    // The launcher always sends the session's own model, so the create call is made here directly: a model the picker no
    // longer lists cannot be picked in the page.
    const project = await newProject("launcher-retired")
    const hello = token("hello")
    const mission = token("retired")
    await model.queue({ match: hello, text: "Ready to launch." })
    shareScriptedProvider()
    const stand = await desktop.start()
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `Get ready ${hello}`)
    await waitForReply(page, "Ready to launch.")

    const created = await stand.call<Workspace>("/parallel/create", {
      args: [
        {
          sourcePath: project,
          parentSessionId: await openSessionID(page),
          name: "Retired model agent",
          taskPrompt: `Add retired.txt ${mission}`,
          runtime: "vector",
          provider: "scripted",
          model: "retired-model",
        },
      ],
    })
    await stand.call("/parallel/run", { args: [created.id, Number.POSITIVE_INFINITY] })
    await expect
      .poll(async () => (await stand.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 90_000 })
      .toMatch(/^(complete|needs review|failed|stopped)$/)
    expect((await model.hits()).filter((hit) => lastUserText(hit.body).includes(mission))).toHaveLength(0)
    const [workspace] = await stand.call<(Workspace & { error?: string })[]>("/parallel/list", { args: [] })
    expect(workspace).toMatchObject({ status: "failed", error: expect.stringContaining("retired-model") })
  },
)
