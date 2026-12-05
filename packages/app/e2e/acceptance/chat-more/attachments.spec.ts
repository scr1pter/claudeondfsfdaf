import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  harness,
  lastUserText,
  newProject,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { engineJSON, openSessionID, png, sessionMessages } from "./support"

// Feature 12: what a user attaches to a prompt. Files picked with "Add files" (images shown as thumbnails, removable),
// files mentioned with "@", a document too large to send that the composer offers to remember instead, and a long
// pasted text it offers to keep in memory.

const RED = png(4, 4, [220, 30, 30])
const BLUE = png(4, 4, [30, 30, 220])

// The scripted model, with image input: the app only sends pictures to a model that reads them.
const VISION = {
  provider: {
    scripted: {
      models: {
        "test-model": { attachment: true, modalities: { input: ["text", "image"], output: ["text"] } },
      },
    },
  },
}

type MemoryDocument = { name: string; title: string; status: string; origin?: unknown }

/** Writes files where a user would pick them from, outside any project. */
async function pickable(files: Record<string, string | Buffer>) {
  const dir = path.join(harness().root, "tmp", `chat-more-${randomUUID().slice(0, 8)}`)
  await mkdir(dir, { recursive: true })
  await Promise.all(Object.entries(files).map(([name, content]) => writeFile(path.join(dir, name), content)))
  return Object.keys(files).map((name) => path.join(dir, name))
}

async function addFiles(page: Page, files: string[]) {
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("button", { name: "Add files" }).first().click()
  await (await chooser).setFiles(files)
}

/** The project's memory documents, one "name | title" line each. */
function memoryDocuments(project: string) {
  return engineJSON<{ documents: MemoryDocument[] }>("/memory/documents", project).then((list) =>
    list.documents.map((document) => `${document.name} | ${document.title}`).join("\n"),
  )
}

test.describe("with a model that reads images", () => {
  test.beforeAll(async () => {
    await restartEngine({ config: VISION })
  })
  test.afterAll(async () => {
    await restartEngine()
  })

  test("pictures picked with Add files reach the model, and a removed one does not", async ({ page, model }) => {
    const project = await newProject("attach-images")
    await model.text("The picture is red.")
    await openProject(page, project)
    await newSession(page)
    await addFiles(page, await pickable({ "red.png": RED, "blue.png": BLUE }))
    await expect(page.getByRole("img", { name: "red.png" })).toBeVisible()
    await expect(page.getByRole("img", { name: "blue.png" })).toBeVisible()
    await page
      .getByRole("img", { name: "blue.png" })
      .locator("..")
      .getByRole("button", { name: "Remove attachment" })
      .click()
    await expect(page.getByRole("img", { name: "blue.png" })).toHaveCount(0)

    await sendPrompt(page, "What colour is the attached picture?")
    await waitForReply(page, "The picture is red.")

    // The message shows the picture it carried.
    await expect(transcript(page).locator('[data-slot="user-message-attachment-image"][alt="red.png"]')).toBeVisible()
    await expect(transcript(page).locator('[data-slot="user-message-attachment-image"]')).toHaveCount(1)
    // The model got the red picture's bytes as an image, and not the blue one.
    const chats = await model.chats()
    expect(chats).toHaveLength(1)
    const body = JSON.stringify(chats[0].body)
    expect(body).toContain(`data:image/png;base64,${RED.toString("base64")}`)
    expect(body).not.toContain(BLUE.toString("base64"))
    // The engine keeps it as a file part of the user's message.
    const parts = (await sessionMessages(await openSessionID(page))).flatMap((message) => message.parts)
    expect(parts.filter((part) => part.type === "file").map((part) => [part.filename, part.mime])).toEqual([
      ["red.png", "image/png"],
    ])
  })
})

test("a picture for a model that reads only text is held back with a message", async ({ page, model }) => {
  const project = await newProject("attach-text-only")
  await openProject(page, project)
  await newSession(page)
  await addFiles(page, await pickable({ "red.png": RED }))
  await expect(page.getByRole("img", { name: "red.png" })).toBeVisible()
  await composer(page).click()
  await page.keyboard.type("What colour is the attached picture?")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Connect an image-capable model", { exact: true })).toBeVisible()
  await expect(
    page.getByText("The connected models only accept text. Choose or connect a model with image input, then send again."),
  ).toBeVisible()
  // Nothing was sent; the prompt and the picture wait in the composer.
  await expect(page.getByRole("img", { name: "red.png" })).toBeVisible()
  await expect(composer(page)).toContainText("What colour is the attached picture?")
  expect(await model.hits()).toEqual([])
})

test("a file mentioned with @ is read into the prompt", async ({ page, model }) => {
  const project = await newProject("attach-mention")
  await model.text("The README describes the acceptance project.")
  await openProject(page, project)
  await newSession(page)
  await composer(page).click()
  await page.keyboard.type("Summarize @READ")
  await page.getByRole("button", { name: /README\.md/ }).first().click()
  await expect(composer(page)).toContainText("@README.md")
  // The mention ends with a space of its own.
  await page.keyboard.type("in one line")
  await page.keyboard.press("Enter")
  await waitForReply(page, "The README describes the acceptance project.")

  const prompt = lastUserText((await model.chats())[0].body)
  expect(prompt).toContain("Summarize @README.md in one line")
  // The file's text went with it.
  expect(prompt).toContain("The scripted model reads this file in the acceptance suite.")
  const parts = (await sessionMessages(await openSessionID(page))).flatMap((message) => message.parts)
  expect(parts.some((part) => part.type === "file" && part.filename === "README.md")).toBe(true)
})

test("a document too large to send is remembered instead, and its text is not sent", async ({ page, model }) => {
  const project = await newProject("attach-remember")
  const line = "The survey team walked the northern ridge and logged every marker they passed along the way.\n"
  const notes = `# Field notes\n\n${line.repeat(Math.ceil((1.2 * 1024 * 1024) / line.length))}`
  await model.text("I will use the field notes from memory.")
  await openProject(page, project)
  await newSession(page)
  await addFiles(page, await pickable({ "field-notes.md": notes }))

  const suggest = page.locator('[data-slot="prompt-remember-suggest"]')
  await expect(suggest).toContainText("field-notes.md is 1.2 MB")
  await expect(suggest).toContainText("Remember it instead")
  await suggest.getByRole("button", { name: "Remember instead" }).click()
  await expect(page.locator('[data-slot="prompt-remember-instead"]')).toContainText(
    "Remembered instead of sent: field-notes.md",
  )
  await sendPrompt(page, "Use the attached field notes to plan the next survey")
  await waitForReply(page, "I will use the field notes from memory.")

  // The model got a card for the document and recalled passages of it, never the document itself: the whole request
  // is a small part of the 1.2 MB file, and of its 13,000-odd lines only a few recalled ones are there.
  const chats = await model.chats()
  expect(chats).toHaveLength(1)
  const body = JSON.stringify(chats[0].body)
  expect(lastUserText(chats[0].body)).toContain('Vector keeps the attached document "Field notes"')
  expect(body.length).toBeLessThan(notes.length / 4)
  expect(body.split("The survey team walked the northern ridge").length - 1).toBeLessThan(100)
  // Vector keeps it as a document of the project.
  await expect
    .poll(() => memoryDocuments(project))
    .toContain("field-notes.md")
})

test("a long pasted text can be kept in memory and is still sent", async ({ page, model }) => {
  const project = await newProject("attach-paste")
  const marker = `paste-marker-${randomUUID().slice(0, 8)}`
  const steps = Array.from(
    { length: 60 },
    (_, index) => `Step ${index + 1}: confirm that the staging rollout keeps every service healthy before moving on.`,
  )
  const text = [
    "# Deployment checklist for the staging rollout",
    "",
    `This checklist is filed under ${marker} for the release team.`,
    ...steps,
  ].join("\n")
  await model.text("I have the checklist.")
  await openProject(page, project)
  await newSession(page)
  // A paste as the browser delivers it; nothing touches the computer's own clipboard.
  await composer(page).click()
  await composer(page).evaluate((element, value) => {
    const data = new DataTransfer()
    data.setData("text/plain", value)
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
  await expect(composer(page)).toContainText(marker)

  const chip = page.locator('[data-slot="prompt-remember-paste"]')
  await expect(chip).toContainText("Remember this text: Deployment checklist for the staging rollout")
  await chip.getByRole("button", { name: /Remember this text/ }).click()
  await expect(
    page.getByText('Vector is reading "Deployment checklist for the staging rollout" as a private document.'),
  ).toBeVisible()
  await expect(chip).toHaveCount(0)
  await expect
    .poll(() => memoryDocuments(project))
    .toContain("Deployment checklist for the staging rollout")

  // The text stays in the composer and goes with the message.
  await composer(page).click()
  await page.keyboard.press("Enter")
  await waitForReply(page, "I have the checklist.")
  expect(lastUserText((await model.chats())[0].body)).toContain(marker)
})
