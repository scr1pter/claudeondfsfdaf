// An agent's own workspace on screen, with the desktop's list of them behind it: what a page opened over it is about.
import type { Page } from "@playwright/test"
import { projects, WARN_ID } from "../tools/signature-scenarios/base"

export const repository = projects[0]!.directory
export const isolated = `${repository}/isolated`

/** A repository with one agent workspace. What its list does can be changed later (`setWorkspaces`). */
export async function agentWorkspace(page: Page, start: "answer" | "hold" | "fail", parent = WARN_ID) {
  await page.addInitScript(
    ({ workspace, start }) => {
      const read = async () => {
        const mode = () => (window as { workspaces?: string }).workspaces ?? start
        while (mode() === "hold") await new Promise((resolve) => setTimeout(resolve, 50))
        if (mode() === "fail") throw new Error("The workspaces could not be read")
        return structuredClone(workspace)
      }
      const api = {
        list: async () => {
          const counted = window as { workspaceLists?: number }
          counted.workspaceLists = (counted.workspaceLists ?? 0) + 1
          return [await read()]
        },
        // The workspace's own view reads it by itself too.
        refresh: read,
        stop: async () => structuredClone(workspace),
      }
      Object.defineProperty(window, "api", { configurable: true, value: { parallelWorkspaces: api } })
    },
    {
      start,
      workspace: {
        id: "workspace-one",
        name: "Fix the search types",
        taskPrompt: "Fix the search types",
        runtime: "claude-code",
        provider: "External agent",
        model: "Runtime default",
        sourcePath: repository,
        parentSessionId: parent,
        isolatedPath: isolated,
        isolation: "git-worktree",
        gitBranch: "vector-parallel/one",
        status: "needs review",
        progress: 100,
        lastAction: "",
        createdAt: "2026-10-23T10:00:00.000Z",
        lastActivityAt: "2026-10-23T10:01:00.000Z",
        changedFilesCount: 0,
        riskLevel: "low",
        estimatedCost: "",
        mergeState: "none",
        logs: [],
        terminalOutput: [],
        browserResults: [],
        changedFiles: [],
        diff: "",
        turns: [],
      },
    },
  )
}
export const setWorkspaces = (page: Page, mode: "answer" | "fail") =>
  page.evaluate((value) => void ((window as { workspaces?: string }).workspaces = value), mode)
export const workspaceRoute = `/parallel-workspaces/workspace-one?${new URLSearchParams({ project: repository, parentSession: WARN_ID })}`
