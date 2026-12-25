import { randomUUID } from "node:crypto"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  expect,
  harness,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { engineJSON, openSessionID, vectorCli } from "./support"

// Feature 14: export and import. Neither has a place in the app: a user runs `vector export <session>` (JSON on stdout;
// --sanitize redacts the transcript, --public writes the portable archive) and `vector import <file>` (into the project
// of the folder it runs in) in a terminal. Here the real CLI runs against the same data folder as the app's engine, and
// the app shows what it imported.

type Session = { id: string; title: string; directory: string }

/** One exchange in a new session of `project`; returns the session as the engine keeps it. */
async function exchange(
  page: Page,
  model: { text: (text: string) => Promise<unknown> },
  project: string,
  prompt: string,
  reply: string,
) {
  await model.text(reply)
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, prompt)
  await waitForReply(page, reply)
  return engineJSON<Session>(`/session/${await openSessionID(page)}`)
}

test("vector export prints the whole session, or a sanitized copy without its text", async ({ page, model }) => {
  const project = await newProject("export-source")
  const secret = `token-${randomUUID().slice(0, 8)}`
  const reply = `The deploy script lives in scripts/deploy.sh and reads ${secret}.`
  const sessionID = (await exchange(page, model, project, "Find where the deploy script lives", reply)).id

  const full = await vectorCli(["export", sessionID], project)
  expect(full.code, full.stderr).toBe(0)
  expect(full.stderr).toContain(`Exporting session: ${sessionID}`)
  const archive = JSON.stringify(JSON.parse(full.stdout))
  expect(archive).toContain(sessionID)
  expect(archive).toContain("Find where the deploy script lives")
  expect(archive).toContain(secret)

  // Sanitized: the same session, its prompt and reply replaced by markers.
  const sanitized = await vectorCli(["export", sessionID, "--sanitize"], project)
  expect(sanitized.code, sanitized.stderr).toBe(0)
  expect(() => JSON.parse(sanitized.stdout)).not.toThrow()
  expect(sanitized.stdout).not.toContain(secret)
  expect(sanitized.stdout).not.toContain("Find where the deploy script lives")
  expect(sanitized.stdout).toMatch(/\[redacted:text:[^\]]+\]/)
})

test("vector export --public writes the portable archive of the visible history", async ({ page, model }) => {
  const project = await newProject("export-public")
  const reply = "The deploy script lives in scripts/deploy.sh."
  const session = await exchange(page, model, project, "Find where the deploy script lives", reply)

  const portable = await vectorCli(["export", session.id, "--public"], project)
  expect(portable.code, portable.stderr).toBe(0)
  const archive = JSON.parse(portable.stdout) as { title: string; messages: unknown[] }
  expect(archive.title).toBe(session.title)
  expect(archive.messages.length).toBeGreaterThanOrEqual(2)
  expect(JSON.stringify(archive.messages)).toContain("Find where the deploy script lives")
  expect(JSON.stringify(archive.messages)).toContain(reply)
})

test("vector import brings an exported session into another project, where the app opens it", async ({
  page,
  model,
}) => {
  const source = await newProject("import-source")
  // A prompt of its own, so the session it names is told apart from every other in the run.
  const prompt = `Find where the deploy script lives, case ${randomUUID().slice(0, 6)}`
  const reply = "The deploy script lives in scripts/deploy.sh."
  const sessionID = (await exchange(page, model, source, prompt, reply)).id
  const exported = await vectorCli(["export", sessionID], source)
  expect(exported.code, exported.stderr).toBe(0)
  const dir = path.join(harness().root, "tmp", `chat-more-${randomUUID().slice(0, 8)}`)
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, "session.json")
  await writeFile(file, exported.stdout)

  const target = await newProject("import-target")
  const imported = await vectorCli(["import", file], target)
  expect(imported.code, imported.stderr).toBe(0)
  const id = imported.stdout.match(/Imported session: (ses_[A-Za-z0-9]+)/)?.[1]
  expect(id, imported.stdout).toBeTruthy()
  expect(id).not.toBe(sessionID)
  // A new session of the target project; its history was copied, not run again.
  const info = await engineJSON<Session>(`/session/${id}`)
  expect(info.directory).toBe(target)
  expect(await model.chats()).toHaveLength(1)

  // The app lists it in the target project and opens it with its transcript.
  await openProject(page, target)
  // Home's recent sessions, or the project's own rows in the new design's sidebar, by the session's id.
  const listed = page
    .getByRole("region", { name: "Recent sessions" })
    .getByText(info.title, { exact: true })
    .or(page.locator(`[data-vxs-sidebar] [data-vxs-key="${id}"]`).getByText(info.title, { exact: true }))
    .first()
  await expect(listed).toBeVisible()
  await listed.click()
  await expect(page).toHaveURL(new RegExp(`/session/${id}`))
  await expect(transcript(page)).toContainText(prompt)
  await expect(transcript(page)).toContainText(reply)
  expect(await model.chats()).toHaveLength(1)
})
