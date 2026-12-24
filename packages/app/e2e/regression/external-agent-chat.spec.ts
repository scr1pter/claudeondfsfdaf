import { expect, test, type Page } from "../utils/test"
import { mockVectorServer } from "../utils/mock-server"

const directory = "/tmp/vector-external-chat"
const parentSessionId = "ses_external_chat_parent"
const runtimes = [
  { id: "codex", label: "Codex" },
  { id: "claude-code", label: "Claude Code" },
  { id: "cursor", label: "Cursor CLI" },
]

/** Opens the page of an agent that has finished one turn, and tells what is sent to the desktop and to the engine. */
async function openWorkspace(page: Page, runtime: (typeof runtimes)[number]) {
  const workspaceId = `workspace-${runtime.id}`
  const nativePrompts: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/session\/[^/]+\/(message|prompt_async)(?:\?|$)/.test(request.url())) {
      nativePrompts.push(request.url())
    }
  })
  await mockVectorServer(page, {
    directory,
    project: { id: "project-external-chat", worktree: directory, vcs: "git", name: "External Chat" },
    provider: { all: [], connected: [], default: {} },
    sessions: [
      {
        id: parentSessionId,
        title: "External chat parent",
        directory,
        projectID: "project-external-chat",
        time: { created: 1, updated: 1 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    fileList: (path) =>
      path
        ? []
        : [
            {
              name: "search.ts",
              path: "search.ts",
              absolute: `${directory}/${runtime.id}/search.ts`,
              type: "file",
              ignored: false,
            },
          ],
    fileContent: () => ({ type: "text", content: "export const searchKeyboardAccessible = true\n" }),
  })
  await page.route("**/lsp/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "[]",
    }),
  )
  await page.addInitScript(
    ({ directory, parentSessionId, runtime, workspaceId }) => {
      localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
      localStorage.setItem(
        "vector.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
      const calls: { method: string; id: string; runtime: string; text?: string }[] = []
      const workspace = {
        id: workspaceId,
        name: "Improve the search experience",
        taskPrompt: "Make search keyboard accessible.",
        runtime: runtime.id,
        provider: "external",
        model: "fixture-model",
        sourcePath: directory,
        parentSessionId,
        isolatedPath: `${directory}/${runtime.id}`,
        isolation: "git-worktree",
        gitBranch: `test-${runtime.id}`,
        externalSessionId: `external-${runtime.id}`,
        status: "complete",
        progress: 100,
        lastAction: "Completed search updates",
        createdAt: "2026-08-30T10:00:00.000Z",
        lastActivityAt: "2026-08-30T10:01:00.000Z",
        changedFilesCount: 1,
        riskLevel: "low",
        estimatedCost: 0,
        actualCost: 0.02,
        finalSummary: "Legacy summary should not duplicate the response",
        mergeState: "none",
        logs: ['RAW_TRANSPORT_ONLY {"type":"thread.started"}'],
        terminalOutput: ["RAW_TRANSPORT_ONLY process log"],
        browserResults: [],
        changedFiles: ["search.ts"],
        diff: "",
        turns: [
          {
            id: "user-1",
            role: "user",
            text: "Make search keyboard accessible.",
            at: "2026-08-30T10:00:00.000Z",
            state: "done",
            messages: [],
            activity: [],
          },
          {
            id: "agent-1",
            role: "agent",
            text: "Legacy summary should not duplicate the response",
            at: "2026-08-30T10:01:00.000Z",
            state: "done",
            messages: [
              {
                id: "message-1",
                text: "## Search is ready\n\n- Added keyboard navigation\n- Preserved focus after selection\n\n```ts\nconst accessible = true\n```",
              },
            ],
            activity: [
              { id: "tool-1", label: "Read search.ts", kind: "tool", state: "done" },
              { id: "tool-2", label: "Run keyboard navigation tests", kind: "tool", state: "done" },
            ],
            streamTail: ['RAW_TRANSPORT_ONLY {"type":"item.completed"}'],
          },
        ],
      }
      const api = {
        list: async () => [structuredClone(workspace)],
        refresh: async () => structuredClone(workspace),
        followUp: async (id: string, text: string) => {
          calls.push({ method: "followUp", id, runtime: workspace.runtime, text })
          workspace.status = "editing"
          workspace.turns.push({
            id: "user-2",
            role: "user",
            text,
            at: "2026-08-30T10:02:00.000Z",
            state: "done",
            messages: [],
            activity: [],
          })
          workspace.turns.push({
            id: "agent-2",
            role: "agent",
            text: "",
            at: "2026-08-30T10:02:01.000Z",
            state: "running",
            messages: [],
            activity: [{ id: "tool-3", label: "Inspect focus behavior", kind: "tool", state: "running" }],
            streamTail: [],
          })
          return structuredClone(workspace)
        },
        stop: async (id: string) => {
          calls.push({ method: "stop", id, runtime: workspace.runtime })
          workspace.status = "stopped"
          workspace.turns[workspace.turns.length - 1].state = "stopped"
          return structuredClone(workspace)
        },
        recordedCalls: () => calls,
      }
      Object.defineProperty(window, "api", { configurable: true, value: { parallelWorkspaces: api } })
    },
    { directory, parentSessionId, runtime, workspaceId },
  )

  await page.goto(
    `/parallel-workspaces/${workspaceId}?${new URLSearchParams({ project: directory, parentSession: parentSessionId })}`,
  )
  const calls = () =>
    page.evaluate(() => {
      const boundary = window as unknown as { api: { parallelWorkspaces: { recordedCalls: () => unknown } } }
      return boundary.api.parallelWorkspaces.recordedCalls()
    })
  return { workspaceId, nativePrompts, calls }
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  for (const runtime of runtimes)
    test(`${runtime.label} workspace is a conversation with safe running follow-ups`, async ({ page }, testInfo) => {
      const { workspaceId, nativePrompts, calls } = await openWorkspace(page, runtime)
      const workspace = page.locator("[data-vector-external-agent-workspace]")
      await expect(workspace).toHaveAttribute("data-workspace-id", workspaceId)
      const conversation = workspace.locator("[data-vector-agent-conversation]")
      await expect(conversation.locator('[data-agent-turn="user"]')).toContainText("Make search keyboard accessible.")
      await expect(conversation.locator('[data-agent-turn="agent"] .vector-agent-reply ul li')).toHaveText([
        "Added keyboard navigation",
        "Preserved focus after selection",
      ])
      await expect(conversation.locator("pre code")).toContainText("const accessible = true")
      await expect(conversation).not.toContainText("RAW_TRANSPORT_ONLY")
      await expect(conversation).not.toContainText("Legacy summary should not duplicate")

      const typography = await workspace.evaluate((root) => {
        const style = (selector: string) => getComputedStyle(root.querySelector(selector)!)
        return {
          family: getComputedStyle(root).fontFamily,
          titleSize: style(".vector-agent-workspace-title").fontSize,
          replySize: style(".vector-agent-reply").fontSize,
          replyColor: style(".vector-agent-reply").color,
          composerSize: style(".vector-agent-composer textarea").fontSize,
        }
      })
      expect(typography.family).toContain("-apple-system")
      expect(typography).toMatchObject({
        titleSize: "14px",
        replySize: "14px",
        replyColor: "rgb(232, 232, 232)",
        composerSize: "15px",
      })
      await expect(workspace.getByText("Agent summary", { exact: true })).toHaveCount(0)
      for (const label of ["Added", "Removed", "Risk", "Spend"]) {
        await expect(workspace.getByText(label, { exact: true })).toHaveCount(0)
      }
      await expect(page.locator('[data-slot="titlebar-tabs"]')).toHaveCount(0)
      await expect(workspace.getByRole("tablist")).toHaveCount(0)
      const activity = conversation.locator("[data-agent-tool-activity]").first()
      await expect(activity).not.toHaveAttribute("open", "")
      await activity.locator("summary").click()
      await expect(activity).toHaveAttribute("open", "")
      await expect(activity.getByText("Read search.ts", { exact: true })).toBeVisible()
      await expect(activity.getByText("Run keyboard navigation tests", { exact: true })).toBeVisible()
      await activity.locator("summary").click()
      await workspace.screenshot({ path: testInfo.outputPath(`${runtime.id}-workspace-chat.png`) })

      const composer = workspace.locator("[data-agent-chat-composer]")
      const prompt = composer.getByRole("textbox", { name: `Follow up with ${runtime.label}`, exact: true })
      await prompt.fill("Also test Escape to dismiss search.")
      await workspace.getByRole("button", { name: "Files", exact: true }).click()
      const editor = workspace.locator("[data-vector-codespace]")
      await expect(editor).toBeVisible()
      await editor
        .getByRole("button", { name: /search\.ts/ })
        .first()
        .click()
      await expect(editor.locator(".monaco-editor")).toBeVisible()
      await expect
        .poll(async () => (await editor.locator(".monaco-editor").boundingBox())?.width ?? 0)
        .toBeGreaterThan(320)
      await expect(editor.locator(".monaco-editor")).toContainText("searchKeyboardAccessible")
      await expect(editor.getByText("Vector Agent", { exact: true })).toHaveCount(0)
      await expect(editor.locator("[data-vector-agent-conversation] .vector-agent-reply pre code")).toContainText(
        "const accessible = true",
      )
      await expect(prompt).toHaveValue("Also test Escape to dismiss search.")
      await workspace.screenshot({ path: testInfo.outputPath(`${runtime.id}-editor-companion.png`) })
      await workspace.getByRole("button", { name: "Back to conversation", exact: true }).click()
      await expect(prompt).toHaveValue("Also test Escape to dismiss search.")
      await workspace.getByRole("button", { name: "Files", exact: true }).click()
      await expect(editor).toBeVisible()
      await expect(prompt).toHaveValue("Also test Escape to dismiss search.")
      await composer.getByRole("button", { name: /send/i }).click()
      await expect(conversation.locator('[data-agent-turn="user"]').last()).toContainText(
        "Also test Escape to dismiss search.",
      )
      await expect(prompt).toBeEditable()
      await prompt.fill("Keep this draft while the agent works.")
      await expect(composer.getByRole("button", { name: /send/i }).and(composer.locator(":enabled"))).toHaveCount(0)
      await prompt.press("Enter")
      await expect(prompt).toHaveValue("Keep this draft while the agent works.")
      await composer.getByRole("button", { name: `Stop ${runtime.label}`, exact: true }).click()
      await expect(prompt).toHaveValue("Keep this draft while the agent works.")
      await expect(composer.getByRole("button", { name: /send/i })).toBeEnabled()
      expect(await calls()).toEqual([
        { method: "followUp", id: workspaceId, runtime: runtime.id, text: "Also test Escape to dismiss search." },
        { method: "stop", id: workspaceId, runtime: runtime.id },
      ])
      expect(nativePrompts).toEqual([])
      await workspace.getByRole("button", { name: "Back to conversation", exact: true }).click()
      await expect(prompt).toHaveValue("Keep this draft while the agent works.")
      await expect(workspace).toHaveAttribute("data-workspace-id", workspaceId)
    })
})

// The new design's page of an agent; e2e/signature/agent-session.spec.ts has the rest of it.
test.describe("the new design", () => {
  test.use({ design: "new" })

  for (const runtime of runtimes)
    test(`${runtime.label} has a conversation of its own with safe running follow-ups`, async ({ page }) => {
      const { workspaceId, nativePrompts, calls } = await openWorkspace(page, runtime)
      const chat = page.getByRole("log", { name: `${runtime.label} conversation`, exact: true })
      await expect(chat).toContainText("Make search keyboard accessible.")
      await expect(chat.getByRole("listitem")).toHaveText([
        "Added keyboard navigation",
        "Preserved focus after selection",
      ])
      await expect(chat.locator("pre code")).toContainText("const accessible = true")
      await expect(page.getByText(/RAW_TRANSPORT_ONLY|Legacy summary should not duplicate/)).toHaveCount(0)
      const activity = chat.getByRole("group").filter({ hasText: "2 tool calls" })
      await expect(activity.getByText("Read search.ts", { exact: true })).toBeHidden()
      await activity.getByText("2 tool calls", { exact: true }).click()
      await expect(activity.getByText("Read search.ts", { exact: true })).toBeVisible()
      await expect(activity.getByText("Run keyboard navigation tests", { exact: true })).toBeVisible()

      // What is typed stays while a pane is opened beside the chat, and while the agent works.
      const prompt = page.getByRole("textbox", { name: `Follow up with ${runtime.label}`, exact: true })
      const send = page.getByRole("button", { name: `Send follow-up to ${runtime.label}`, exact: true })
      await prompt.fill("Also test Escape to dismiss search.")
      const review = page.getByRole("button", { name: "Toggle review", exact: true })
      await review.click()
      await expect(review).toHaveAttribute("aria-expanded", "true")
      await expect(prompt).toHaveValue("Also test Escape to dismiss search.")
      await review.click()
      await expect(prompt).toHaveValue("Also test Escape to dismiss search.")
      await send.click()
      await expect(chat).toContainText("Also test Escape to dismiss search.")
      await expect(prompt).toHaveValue("")
      await prompt.fill("Keep this draft while the agent works.")
      await expect(send.and(page.locator(":enabled"))).toHaveCount(0)
      await prompt.press("Enter")
      await expect(prompt).toHaveValue("Keep this draft while the agent works.")
      await page.getByRole("button", { name: `Stop ${runtime.label}`, exact: true }).click()
      await expect(send).toBeEnabled()
      await expect(prompt).toHaveValue("Keep this draft while the agent works.")
      expect(await calls()).toEqual([
        { method: "followUp", id: workspaceId, runtime: runtime.id, text: "Also test Escape to dismiss search." },
        { method: "stop", id: workspaceId, runtime: runtime.id },
      ])
      expect(nativePrompts).toEqual([])
    })
})
