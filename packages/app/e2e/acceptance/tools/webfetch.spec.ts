import type { Page } from "@playwright/test"
import {
  answerPermission,
  expect,
  newProject,
  newSession,
  openProject,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { readPermission } from "../../utils/app"
import { loopbackSite, openSessionID, toolParts, toolResults } from "./support"

// Feature 24: web fetch with approval. The scripted model fetches a page served on loopback. Fetching asks first
// ("Fetch content from a URL", naming the address), and since the page is on this computer it asks a second time for
// the private network (naming the origin). Only after both does a request reach the site; the model gets the page as
// Markdown. Denying either ask keeps the request from being sent; "Allow always" covers the whole site.

const DOC = {
  type: "text/html; charset=utf-8",
  body: "<html><head><title>Loopback notes</title></head><body><h1>Release notes</h1><p>Version <strong>7.3</strong> fixes the frobnicator.</p><ul><li>First change</li><li>Second change</li></ul></body></html>",
}
const OTHER = { type: "text/plain; charset=utf-8", body: "plain text from the second page\n" }

const dock = (page: Page) => page.locator('[data-component="dock-prompt"][data-kind="permission"]')

/**
 * Answers the fetch ask, after which the private-network ask takes the dock at once, so the dock never empties between
 * them (answerPermission waits for it to). Waits until the dock names the origin instead.
 */
async function answerFetch(page: Page, label: "Allow once" | "Allow always", origin: string) {
  await readPermission(page)
  await dock(page).getByRole("button", { name: label, exact: true }).click()
  await expect(dock(page).locator("code")).toHaveText([origin])
}

// Each test's site closes after it, passed or not.
const sites: Awaited<ReturnType<typeof loopbackSite>>[] = []
const serve = async (pages: Parameters<typeof loopbackSite>[0]) => {
  const site = await loopbackSite(pages)
  sites.push(site)
  return site
}
test.afterEach(() => Promise.all(sites.splice(0).map((site) => site.close())))

test("allowing the fetch and the private network once brings the page to the model as Markdown", async ({
  page,
  model,
}) => {
  const site = await serve({ "/doc": DOC })
  const url = `${site.origin}/doc`
  const project = await newProject("webfetch-once")
  await model.queue(
    { tools: [{ name: "webfetch", input: { url, format: "markdown" } }] },
    { text: "The page says version 7.3." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Read ${url}`)

  // The first ask names the address, the second the origin; nothing has reached the site until both are answered.
  await expect(dock(page)).toContainText("Fetch content from a URL")
  await expect(dock(page).locator("code")).toHaveText([url])
  expect(site.requests).toEqual([])
  await answerFetch(page, "Allow once", site.origin)
  expect(site.requests).toEqual([])
  await answerPermission(page, "once")
  await waitForReply(page, "The page says version 7.3.")

  expect(site.requests).toEqual(["/doc"])
  const result = toolResults((await model.chats())[1]).at(-1) ?? ""
  expect(result).toContain("# Release notes")
  expect(result).toContain("**7.3**")
  expect(result).toContain("First change")
  expect(result).not.toContain("<strong>")
  // The transcript shows the fetch with its address, and the engine kept it as completed.
  const card = transcript(page).locator('[data-slot="basic-tool-tool-info-main"]', { hasText: "Webfetch" })
  await expect(card.locator('a[data-slot="basic-tool-tool-subtitle"]')).toHaveText(url)
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([["webfetch", "completed"]])
})

test("denying the fetch sends nothing to the site and ends the turn", async ({ page, model }) => {
  const site = await serve({ "/doc": DOC })
  const url = `${site.origin}/doc`
  const project = await newProject("webfetch-deny")
  await model.queue({ tools: [{ name: "webfetch", input: { url, format: "markdown" } }] }, { text: "Never sent." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Read ${url}`)
  await answerPermission(page, "deny")
  await waitForIdle(page)
  expect(site.requests).toEqual([])
  // A denial ends the turn: the model is not asked again, so its follow-up reply stays queued.
  expect(await model.chats()).toHaveLength(1)
  expect(await model.pending()).toBe(1)
  const parts = await toolParts(await openSessionID(page))
  expect(parts.map((part) => [part.tool, part.state.status])).toEqual([["webfetch", "error"]])
})

test("allowing the fetch but denying the private network sends nothing", async ({ page, model }) => {
  const site = await serve({ "/doc": DOC })
  const url = `${site.origin}/doc`
  const project = await newProject("webfetch-private-deny")
  await model.queue({ tools: [{ name: "webfetch", input: { url, format: "markdown" } }] }, { text: "Never sent." })
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Read ${url}`)
  await answerFetch(page, "Allow once", site.origin)
  await answerPermission(page, "deny")
  await waitForIdle(page)
  expect(site.requests).toEqual([])
  expect(await model.chats()).toHaveLength(1)
  expect(await model.pending()).toBe(1)
})

test("allowing always covers the next page of the same site without asking", async ({ page, model }) => {
  const site = await serve({ "/doc": DOC, "/other.txt": OTHER })
  const project = await newProject("webfetch-always")
  await model.queue(
    { tools: [{ name: "webfetch", input: { url: `${site.origin}/doc`, format: "markdown" } }] },
    { text: "Fetched the first page." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, `Read ${site.origin}/doc`)
  await answerFetch(page, "Allow always", site.origin)
  await answerPermission(page, "always")
  await waitForReply(page, "Fetched the first page.")

  // The second page is on the same site: no ask, so the turn finishes with no answer from the page.
  await model.queue(
    { tools: [{ name: "webfetch", input: { url: `${site.origin}/other.txt`, format: "text" } }] },
    { text: "Fetched the second page too." },
  )
  await sendPrompt(page, `Now read ${site.origin}/other.txt`)
  await waitForReply(page, "Fetched the second page too.")
  await expect(dock(page)).toHaveCount(0)
  expect(site.requests).toEqual(["/doc", "/other.txt"])
  const chats = await model.chats()
  expect(toolResults(chats[3]).at(-1)).toContain("plain text from the second page")
})
