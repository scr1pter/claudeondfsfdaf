import { base64Encode } from "@vectordevai/core/util/encode"
import { readPermission } from "../utils/app"
import { expect, test, type Locator, type Page } from "../utils/test"
import { mockVectorServer } from "../utils/mock-server"
import { expectSessionTitle } from "../utils/waits"

const directory = "C:/Vector/RequestDocks"
const projectID = "proj_request_docks"
const sessionID = "ses_request_docks"
const title = "Request dock regression"

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("shows a pending question dock", async ({ page }) => {
    await openQuestion(page)

    const question = page.locator('[data-component="dock-prompt"][data-kind="question"]')
    await expect(question).toBeVisible()
    await expect(question.getByText("Which implementation should be used?")).toBeVisible()
    await expect(question.getByRole("radio", { name: /Minimal/ })).toBeVisible()
    await expect(question.getByRole("radio", { name: /Extended/ })).toBeVisible()
    await expect(page.locator('[data-component="session-composer"]')).toHaveCount(0)

    const rejectRequests: string[] = []
    page.on("request", (request) => {
      if (request.method() !== "POST") return
      if (new URL(request.url()).pathname === "/question/question-request/reject") rejectRequests.push(request.url())
    })

    await question.locator('[data-component="icon-button"][data-icon="chevron-down"]').click()
    await expect(question).toBeVisible()
    await expect(question.getByText("Which implementation should be used?")).toBeVisible()
    await expect(question.getByText("Select one answer")).toBeHidden()
    await expect(question.getByRole("radio", { name: /Minimal/ })).toBeHidden()
    await expect(question.getByRole("radio", { name: /Extended/ })).toBeHidden()
    await expect(question.getByRole("button", { name: "Dismiss" })).toBeVisible()
    await expect(question.getByRole("button", { name: "Submit" })).toBeVisible()
    await expect(page.locator('[data-component="question-minimized-dock"]')).toHaveCount(0)
    expect(rejectRequests).toEqual([])

    await question.locator('[data-component="icon-button"][data-icon="chevron-down"]').click()
    await expect(question).toBeVisible()
    await expect(question.getByText("Which implementation should be used?")).toBeVisible()
    await expect(question.getByRole("radio", { name: /Minimal/ })).toBeVisible()
    expect(rejectRequests).toEqual([])

    await question.getByRole("radio", { name: /Minimal/ }).click()
    const reply = page.waitForRequest(
      (request) =>
        request.method() === "POST" && new URL(request.url()).pathname === "/question/question-request/reply",
    )
    await question.getByRole("button", { name: "Submit" }).click()
    expect((await reply).postDataJSON()).toEqual({ answers: [["Minimal"]] })
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("shows a pending question dock", async ({ page }) => {
    await openQuestion(page)

    const question = page.getByRole("region", { name: "Question from Vector" })
    await expect(question.getByText("Which implementation should be used?")).toBeVisible()
    await expect(question.getByText("Select one answer")).toBeVisible()
    await expect(question.getByRole("radio", { name: /Minimal/ })).toBeVisible()
    await expect(question.getByRole("radio", { name: /Extended/ })).toBeVisible()
    // The box stays under the question.
    await expect(page.locator('[data-component="session-composer"]')).toHaveCount(1)

    const answers: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/question\//.test(request.url()))
        answers.push(new URL(request.url()).pathname)
    })

    await question.getByRole("button", { name: "Minimize question" }).click()
    await expect(question.getByText("Which implementation should be used?")).toBeVisible()
    await expect(question.getByText("Select one answer")).toBeHidden()
    await expect(question.getByRole("radio")).toHaveCount(0)
    await expect(question.getByRole("button", { name: "Dismiss" })).toBeVisible()
    await expect(question.getByRole("button", { name: "Submit" })).toBeVisible()

    await question.getByRole("button", { name: "Restore question" }).click()
    // A press counts once the question has stood still, so none is given by accident.
    await expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
    await question.getByRole("radio", { name: /Minimal/ }).click()
    expect(answers).toEqual([])
    const reply = page.waitForRequest(
      (request) =>
        request.method() === "POST" && new URL(request.url()).pathname === "/question/question-request/reply",
    )
    await question.getByRole("button", { name: "Submit" }).click()
    expect((await reply).postDataJSON()).toEqual({ answers: [["Minimal"]] })
    expect(answers).toEqual(["/question/question-request/reply"])
  })
})

for (const always of [[], ["git status", "git diff"]]) {
  const name = `shows a pending permission dock ${always.length ? "with" : "without"} persistent approval`

  test.describe("the old design", () => {
    test.use({ design: "old" })

    test(name, async ({ page }) => {
      await openPermission(page, always)

      const permission = page.locator('[data-component="dock-prompt"][data-kind="permission"]')
      await expect(permission).toBeVisible()
      await expect(permission.getByText("git status", { exact: true })).toBeVisible()
      await expect(permission.getByText("git diff", { exact: true })).toBeVisible()
      await expect(permission.locator('[data-slot="permission-footer-actions"] button')).toHaveCount(
        always.length ? 3 : 2,
      )
      await expect(page.locator('[data-component="session-composer"]')).toHaveCount(0)
      await allowOnce(page, permission)
    })
  })

  test.describe("the new design", () => {
    test.use({ design: "new" })

    test(name, async ({ page }) => {
      await openPermission(page, always)

      const permission = page.getByRole("region", { name: "Permission required" })
      await expect(permission).toBeVisible()
      await expect(permission.getByText("git status", { exact: true })).toBeVisible()
      await expect(permission.getByText("git diff", { exact: true })).toBeVisible()
      await expect(permission.getByRole("button")).toHaveText(
        always.length ? ["Deny", "Allow always", "Allow once"] : ["Deny", "Allow once"],
      )

      // The box stays under the dock, but a message cannot get past the ask: it waits in the queue.
      const prompts: string[] = []
      page.on("request", (request) => {
        if (request.method() === "POST" && /\/(prompt_async|message|command)$/.test(new URL(request.url()).pathname))
          prompts.push(request.url())
      })
      const composer = page.locator('[data-component="session-composer"]')
      await composer.getByRole("textbox", { name: "Message Vector" }).fill("Then check the labels")
      await page.keyboard.press("Enter")
      const queue = page.getByRole("region", { name: "Follow-up queue" })
      await expect(queue.getByText("Then check the labels", { exact: true })).toBeVisible()
      await expect(permission).toBeVisible()
      expect(prompts).toEqual([])
      // The queue pushed the ask down. A press counts again once it has stood still, so none is given by accident.
      await expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
      await allowOnce(page, permission)
    })
  })
}

async function openQuestion(page: Page) {
  await mockServer(page, {
    questions: [
      {
        id: "question-request",
        sessionID,
        questions: [
          {
            header: "Implementation",
            question: "Which implementation should be used?",
            options: [
              { label: "Minimal", description: "Use the smallest correct change" },
              { label: "Extended", description: "Include additional behavior" },
            ],
          },
        ],
      },
    ],
  })

  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
}

async function openPermission(page: Page, always: string[]) {
  await mockServer(page, {
    permissions: [
      {
        id: "permission-request",
        sessionID,
        permission: "bash",
        patterns: ["git status", "git diff"],
        metadata: {},
        always,
      },
    ],
  })
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await expectSessionTitle(page, title)
}

async function allowOnce(page: Page, permission: Locator) {
  const reply = page.waitForRequest((request) => request.method() === "POST")
  await readPermission(page)
  await permission.getByRole("button", { name: "Allow once" }).click()
  const request = await reply
  expect(new URL(request.url()).pathname).toBe(`/session/${sessionID}/permissions/permission-request`)
  expect(request.postDataJSON()).toEqual({ response: "once" })
}

async function mockServer(
  page: Page,
  requests: {
    permissions?: unknown[] | (() => unknown[])
    questions?: unknown[] | (() => unknown[])
  },
) {
  await mockVectorServer(page, {
    directory,
    project: {
      id: projectID,
      worktree: directory,
      vcs: "git",
      name: "request-docks",
      time: { created: 1700000000000, updated: 1700000000000 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: "anthropic",
          name: "Anthropic",
          models: {
            "claude-opus-4-6": {
              id: "claude-opus-4-6",
              name: "Claude Opus 4.6",
              limit: { context: 200_000 },
            },
          },
        },
      ],
      connected: ["anthropic"],
      default: { providerID: "anthropic", modelID: "claude-opus-4-6" },
    },
    sessions: [
      {
        id: sessionID,
        slug: "request-docks",
        projectID,
        directory,
        title,
        version: "dev",
        time: { created: 1700000000000, updated: 1700000000000 },
      },
    ],
    pageMessages: () => ({ items: [] }),
    permissions: requests.permissions,
    questions: requests.questions,
  })
  await page.addInitScript(() => {
    localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
  })
}
