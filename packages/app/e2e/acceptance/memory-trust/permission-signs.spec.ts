import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { readPermission, signature } from "../../utils/app"
import {
  answerPermission,
  expect,
  newProject,
  newSession,
  openProject,
  restartEngine,
  test,
  waitForReply,
} from "../helpers"
import { answer, answerElsewhere, ask, asked, bash, dock, toasts, waiting } from "./support-c"

// Feature 61, how a waiting permission question calls for someone who looks elsewhere: the toast over another
// conversation in both designs, the sidebar's row in the new one, and the system notification while the app is in the
// background (today's design has that in git-settings/notifications.spec.ts). The question itself is
// permission-question.spec.ts.

test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
test.afterAll(() => restartEngine())

// Runs until the test writes the file: the question after it comes up when the test says so.
const hold = bash("until test -e go.txt; do sleep 0.1; done")
const release = (project: string) => writeFile(path.join(project, "go.txt"), "")

const alert = (page: Page) =>
  toasts(page).filter({ hasText: "Permission required" }).filter({ hasText: "needs permission" })

/** The sidebar's row of a session in the new design, which has its second line while the session waits. */
const row = (page: Page, sessionID: string) =>
  page.locator(`[data-vxs-part="tree-row"][data-vxs-key="${sessionID}"] [data-component="vxs-tree-row"]`)

/** Sends a prompt whose turn starts with `hold`, and goes on to a new session's page while that runs. */
async function askAndLeave(page: Page, project: string, prompt: string) {
  const id = await ask(page, project, prompt)
  await answer(page, "Allow once")
  await expect(dock(page)).toHaveCount(0)
  await openProject(page, project)
  await newSession(page)
  return id
}

test("a question of another conversation calls with a toast, and Go to session shows it", async ({ page, model }) => {
  const project = await newProject("signs-toast")
  await model.queue({ tools: [hold] }, { tools: [bash("touch one.txt")] }, { text: "Made one." })
  const id = await askAndLeave(page, project, "Make one")
  await expect(alert(page)).toHaveCount(0)
  await release(project)
  await expect(alert(page)).toHaveCount(1)
  await expect(dock(page)).toHaveCount(0)
  if (await signature(page)) {
    await expect(row(page, id)).toHaveAttribute("data-state", "needs")
    await expect(row(page, id)).toContainText("Wants to run touch one.txt")
  }
  await alert(page).getByRole("button", { name: "Go to session" }).click()
  await expect(asked(page)).toHaveText(["touch one.txt"])
  await expect(page).toHaveURL(new RegExp(`/session/${id}$`))
  await expect(alert(page)).toHaveCount(0)
  expect(existsSync(path.join(project, "one.txt"))).toBe(false)
  await answerPermission(page, "once")
  await waitForReply(page, "Made one.")
  if (await signature(page)) await expect(row(page, id)).not.toContainText("Wants to run")
})

test("answered elsewhere, the toast and the sidebar's words go", async ({ page, model }) => {
  const project = await newProject("signs-elsewhere")
  await model.queue({ tools: [hold] }, { tools: [bash("echo 'a\u202Egnp'")] }, { text: "Never said." })
  const id = await askAndLeave(page, project, "Echo")
  await release(project)
  await expect(alert(page)).toHaveCount(1)
  if (await signature(page)) await expect(row(page, id)).toContainText("Wants to run echo 'a\\u{202e}gnp'")
  const [request] = await waiting(project)
  expect((await answerElsewhere(project, request!.id, { reply: "reject" })).ok).toBe(true)
  await expect(alert(page)).toHaveCount(0)
  if (await signature(page)) await expect(row(page, id)).not.toHaveAttribute("data-state", "needs")
})

test("in the background it sends one system notification, which names no command", async ({ page, model }) => {
  await page.addInitScript(() => {
    const target = window as unknown as { __notes: string[] }
    target.__notes = []
    class RecordedNotification {
      static permission = "granted"
      onclick: unknown = null
      constructor(title: string, options?: { body?: string }) {
        target.__notes.push(`${title}: ${options?.body ?? ""}`)
      }
      close() {}
    }
    Object.defineProperty(window, "Notification", { value: RecordedNotification, configurable: true })
    Document.prototype.hasFocus = () => false
  })
  const project = await newProject("signs-away")
  await model.queue({ tools: [bash("touch one.txt"), bash("touch two.txt")] }, { text: "Never said." })
  await ask(page, project, "Make two files")
  await readPermission(page)
  const notes = () => page.evaluate(() => (window as unknown as { __notes: string[] }).__notes)
  await expect
    .poll(notes)
    .toEqual([expect.stringMatching(/^Permission required: .+ in signs-away\S* needs permission$/)])
  await answerPermission(page, "deny")
  expect((await notes()).join()).not.toContain("touch")
})
