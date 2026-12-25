import { expect, test } from "../utils/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/ContextUnmeasured"
const project = { id: "project-context-unmeasured", worktree: directory, vcs: "git", name: "Context unmeasured" }
const sessionID = "ses_context_unmeasured"
const model = { providerID: "openai", modelID: "own-coding" }

test("a chat without a reply has no usage to break down", async ({ page }) => {
  await mockVectorServer(page, {
    directory,
    project,
    provider: {
      all: [
        {
          id: "openai",
          name: "OpenAI",
          models: { "own-coding": { id: "own-coding", name: "Own coding", limit: { context: 200_000 } } },
        },
      ],
      connected: ["openai"],
      default: model,
    },
    sessions: [
      {
        id: sessionID,
        title: "Nothing answered yet",
        directory,
        projectID: project.id,
        time: { created: 1, updated: 2 },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        tokensOwnOnly: true,
      },
    ],
    pageMessages: () => ({
      items: [
        {
          info: { id: "msg_001_user", role: "user", sessionID, agent: "build", model, time: { created: 1 } },
          parts: [{ id: "prt_001", messageID: "msg_001_user", sessionID, type: "text", text: "Fix the total" }],
        },
      ],
    }),
  })
  await page.addInitScript((projectDirectory) => {
    localStorage.setItem("vector.onboarding.v1", JSON.stringify({ tour: true, dismissed: true }))
    localStorage.setItem(
      "vector.global.dat:server",
      JSON.stringify({
        projects: { local: [{ worktree: projectDirectory, expanded: true }] },
        lastProject: { local: projectDirectory },
      }),
    )
  }, directory)
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, "Nothing answered yet")

  await page.getByRole("button", { name: "View context usage", exact: true }).first().click()
  await page
    .getByRole("dialog", { name: "Context", exact: true })
    .getByRole("button", { name: "Session details" })
    .click()
  const ledger = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Live task ledger", exact: true }) })
    .or(page.locator("[data-vxs-context]"))
  await expect(ledger).toBeVisible()
  // The new design's pane keeps this list folded.
  const folded = ledger.getByRole("button", { name: "Session details", expanded: false })
  if (await folded.isVisible()) await folded.click()
  await expect(ledger).toContainText("No model selected")
  await expect(ledger.getByText("Chat usage breakdown")).toHaveCount(0)
  await expect(ledger).not.toContainText("0.0%")
})
