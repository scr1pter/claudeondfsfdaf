import { expect, test, type Page } from "../utils/test"
import { composer, rootID, setup, toast, type Status } from "../utils/multiagent"

// A file is read and made ready before it is in the message box. A message sent before that waits for it.

const NOTES = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Keep the old tests green") }

/** A conversation whose message box reads its files only at `ready`. `sent`: the parts of every message. */
async function open(page: Page) {
  const status: Status = {}
  const app = await setup(page, { status: () => status, messages: { [rootID]: [] } })
  const sent: { type: string; text?: string; filename?: string }[][] = []
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().includes(`/session/${rootID}/prompt_async`)) return
    sent.push(request.postDataJSON().parts)
  })
  await page.addInitScript(() => {
    const read = FileReader.prototype.readAsDataURL
    const ready = new Promise<void>((resolve) => Object.assign(window, { ready: resolve }))
    FileReader.prototype.readAsDataURL = function (blob) {
      void ready.then(() => read.call(this, blob))
    }
  })
  await app.open()
  await page.locator('input[type="file"]').first().setInputFiles(NOTES)
  await composer(page).click()
  await page.keyboard.type("read this")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  expect(sent).toEqual([])
  await expect(composer(page)).toHaveText("read this")
  return { sent, ready: () => page.evaluate(() => (window as unknown as { ready: () => void }).ready()) }
}

for (const design of ["old", "new"] as const)
  test.describe(`${design} design`, () => {
    test.use({ design })

    test("a message goes out once, with the file that was still being added", async ({ page }) => {
      const { sent, ready } = await open(page)
      await ready()
      await expect.poll(() => sent.length).toBe(1)
      expect(sent[0]!.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))).toContain("read this")
      expect(sent[0]!.flatMap((part) => (part.filename ? [part.filename] : []))).toEqual(["notes.txt"])
      await expect(composer(page)).toHaveText("")
    })

    test("a message that changed meanwhile stays with its file, and says so", async ({ page }) => {
      const { sent, ready } = await open(page)
      await page.keyboard.type(" first")
      await expect(toast(page, "Your message was not sent")).toBeVisible()
      await ready()
      await expect(page.getByText("notes.txt").first()).toBeVisible()
      await page.waitForTimeout(500)
      expect(sent).toEqual([])
      await expect(composer(page)).toHaveText("read this first")
    })
  })
