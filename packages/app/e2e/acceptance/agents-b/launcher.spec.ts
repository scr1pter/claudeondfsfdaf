import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { expect, lastUserText, newProject, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { bridgeDesktop, desktopTest, engineJSON, openSessionID, shareScriptedProvider, token } from "./support"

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

test("in the browser, the launcher offers Vector on your keys, says Host locally needs the desktop app, and checks its mission", async ({
  page,
  model,
}) => {
  const project = await newProject("launcher-web")
  const hello = token("hello")
  await model.queue({ match: hello, text: "Ready to launch." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready to launch.")

  await page.getByRole("button", { name: "New workspace", exact: true }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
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
        tools: [{ name: "bash", input: { command: "echo isolated > isolated.txt", description: "Write isolated.txt" } }],
      },
      { match: mission, text: "The isolated agent added isolated.txt." },
    )
    shareScriptedProvider()
    const stand = await desktop.start()
    await bridgeDesktop(page, stand, ["/src/pages/layout-new.tsx", "/src/features/agents/"])
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, `Get ready ${hello}`)
    await waitForReply(page, "Ready to launch.")

    await page.getByRole("button", { name: "New workspace", exact: true }).click()
    const launcher = page.getByRole("dialog", { name: "New isolated agent" })
    // The fake Claude Code and Codex are installed and signed in; nothing else is.
    await expect(launcher.getByRole("button", { name: /^Host locally: 2 of \d+ ready to start$/ })).toBeVisible()
    await expect(launcher).not.toContainText("Host locally works in Vector's desktop app")
    const compare = launcher.getByRole("button", { name: /^Compare ready runtimes/ })
    await expect(compare).toContainText("Run the same mission in 3 isolated workspaces")
    await compare.click()
    await expect(compare).toHaveAttribute("aria-pressed", "true")
    await expect(launcher).toContainText("Runs Vector, Claude Code and Codex, each in its own isolated workspace")
    await expect(launcher.getByRole("button", { name: "Launch 3 comparisons", exact: true })).toBeVisible()
    await compare.click()
    await expect(compare).toHaveAttribute("aria-pressed", "false")

    await launcher.getByRole("textbox", { name: "Workspace name" }).fill("Notes agent")
    await launcher.getByRole("textbox", { name: "Agent instructions" }).fill(`Add isolated.txt ${mission}`)
    await launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
    await expect(launcher).toBeHidden()

    // The desktop made a worktree of the repository and ran a Vector agent there, on the engine, with the mission.
    await expect
      .poll(async () => (await stand.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 90_000 })
      .toMatch(/^(complete|needs review)$/)
    const [workspace] = await stand.call<Workspace[]>("/parallel/list", { args: [] })
    expect(workspace).toMatchObject({ name: "Notes agent", runtime: "vector", sourcePath: project, isolation: "git-worktree" })
    expect(workspace.isolatedPath).not.toBe(project)
    expect(existsSync(path.join(workspace.isolatedPath, "isolated.txt"))).toBe(true)
    expect(existsSync(path.join(project, "isolated.txt"))).toBe(false)
    expect(workspace.changedFiles).toContain("isolated.txt")
    expect(
      execFileSync("git", ["worktree", "list", "--porcelain"], { cwd: project, encoding: "utf8" }),
    ).toContain(`worktree ${workspace.isolatedPath}`)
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

desktopTest("a launched Vector agent's session shows its work in Vector's chat", async ({ page, model, desktop }) => {
  desktopTest.fail(true, "bug: a launched Vector agent's session opens empty; its answer never shows in Vector's chat")
  // Repro: from a session in the desktop app, New workspace, Launch agent with instructions; the page opens the agent's
  // session. The agent runs on the V2 session engine (desktop parallel-workspaces.ts prompts /api/session/<id>/prompt)
  // and finishes, and GET /api/session/<id>/message holds its answer, but the session view reads the classic
  // /session/<id>/message, which has no part with it: the view keeps "What can I do for you?", before and after a
  // reload, while the workspace card says "needs review · 1 files".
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
  await bridgeDesktop(page, stand, ["/src/pages/layout-new.tsx", "/src/features/agents/"])
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Get ready ${hello}`)
  await waitForReply(page, "Ready to launch.")
  await page.getByRole("button", { name: "New workspace", exact: true }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill(`Write note.txt ${mission}`)
  await launcher.getByRole("button", { name: "Launch agent", exact: true }).click()
  await expect
    .poll(async () => (await stand.call<Workspace[]>("/parallel/list", { args: [] }))[0]?.status, { timeout: 90_000 })
    .toMatch(/^(complete|needs review)$/)
  const [workspace] = await stand.call<Workspace[]>("/parallel/list", { args: [] })
  expect(JSON.stringify(await engineJSON(`/api/session/${workspace.agentSessionId}/message?limit=20`))).toContain(answer)
  await page.reload()
  await expect(page.getByRole("button", { name: /^Branch vector-parallel\// })).toBeVisible()
  await expect(page.getByText(answer)).toBeVisible()
})

desktopTest(
  "a launched Vector agent whose model cannot run is reported failed, not complete",
  async ({ page, model, desktop }) => {
    desktopTest.fail(true, "bug: a launched Vector agent whose model cannot run is reported complete with no changes")
    // Repro: from a session, launch a Vector agent (window.api.parallelWorkspaces.create, then run, as Launch agent does)
    // on a model the engine cannot run, here scripted/retired-model. The engine logs "Failed to drain Session ...
    // Model unavailable" and records no assistant message, so engineTurnFailure finds nothing to report and the
    // workspace ends "complete", "Agent completed with no file changes": a green result for a run that never started.
    // Expected: status "failed", with the engine's reason. The launcher always sends the session's own model, so the
    // create call is made here directly: a model the picker no longer lists cannot be picked in the page.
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
