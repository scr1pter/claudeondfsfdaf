import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { expect, harness, lastUserText, newProject, type ModelServer } from "../helpers"

// What the ZDR spec needs to run a Vectorscope review from the app (feature 21 applies to those reviews only). The
// Vectorscope panel is the desktop app's and reads GitHub through window.api.pullRequests, which the web build has
// not got; the page gets a stand-in that answers "not signed in to GitHub", so the panel offers Review my changes on
// the open project's uncommitted changes. The review itself runs on the real engine and the scripted model.

/** The code reviewer's instruction (core review/prompt.ts), which marks its requests to the model. */
export const REVIEWER = "You are Vector's code reviewer"

export async function signedOutBridge(page: Page) {
  await page.addInitScript(() => {
    const state = { on: false }
    const pullRequests = {
      status: async () => ({ authenticated: false, configured: false, detail: "Not signed in to GitHub." }),
      list: async () => [],
    }
    Object.defineProperty(window, "__modelsBridge", { value: state })
    // Undefined until the spec turns it on: the app checks window.api at start and must load as the web build.
    Object.defineProperty(window, "api", { configurable: true, get: () => (state.on ? { pullRequests } : undefined) })
  })
  return {
    enable: () =>
      page.evaluate(() => {
        ;(window as unknown as { __modelsBridge: { on: boolean } }).__modelsBridge.on = true
      }),
  }
}

/** Answers the trust prompt a repository with its own .vector folder raises, as its owner would. */
export async function trustWhenAsked(page: Page) {
  const prompt = page.getByRole("dialog", { name: "Trust this repository?" })
  await page.addLocatorHandler(prompt, () =>
    prompt.getByRole("button", { name: "Trust this repository", exact: true }).click(),
  )
}

/** Opens the sidebar's Vectorscope panel; the sidebar shows inside a conversation. */
export async function openVectorscope(page: Page) {
  const item = page.locator("[data-vector-nav-item]").filter({ hasText: /^Vectorscope$/ })
  await expect(item, "the sidebar shows Vectorscope").toBeVisible()
  await item.click()
  const panel = page.getByRole("dialog", { name: "Vectorscope" })
  await expect(panel).toBeVisible()
  return panel
}

function git(project: string, ...args: string[]) {
  const env = { PATH: process.env.PATH ?? "", HOME: `${harness().root}/home`, GIT_CONFIG_NOSYSTEM: "1" }
  return execFileSync("git", ["-c", "user.name=Acceptance", "-c", "user.email=acceptance@example.invalid", ...args], {
    cwd: project,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

const BASE = "export function last(items: number[]) {\n  return items[items.length - 1]\n}\n"
const CHANGED = "export function last(items: number[]) {\n  const index = items.length\n  return items[index]\n}\n"

/**
 * A project with src/list.ts committed and then changed, so Review my changes has one uncommitted file. Its
 * .vector/review.json names the review model when `model` is given (an explicit model in review.json wins).
 */
export async function changedProject(name: string, model?: string) {
  const project = await newProject(name)
  await mkdir(path.join(project, "src"), { recursive: true })
  await mkdir(path.join(project, ".vector"), { recursive: true })
  await writeFile(path.join(project, ".vector/review.json"), JSON.stringify({ nits: true, ...(model ? { model } : {}) }) + "\n")
  await writeFile(path.join(project, "src/list.ts"), BASE)
  git(project, "add", ".")
  git(project, "commit", "-qm", "Add list helpers")
  await writeFile(path.join(project, "src/list.ts"), CHANGED)
  return project
}

/** The reviewer's answer: one StructuredOutput call with a report of one finding. */
export function reviewerReply(summary: string) {
  return {
    match: REVIEWER,
    tools: [
      {
        name: "StructuredOutput",
        input: {
          summary,
          risk: "medium",
          files: [{ path: "src/list.ts", note: "changed" }],
          findings: [
            {
              path: "src/list.ts",
              line: 3,
              severity: "concern",
              category: "bug",
              title: "Off by one in last()",
              body: "items[index] reads one past the end, so last() returns undefined for every array.",
              confidence: 0.9,
            },
          ],
        },
      },
    ],
  }
}

/** Requests of VectorScope's code reviewer that reached the scripted model, oldest first. */
export async function reviewerHits(model: ModelServer) {
  return (await model.hits()).filter((hit) => lastUserText(hit.body).includes(REVIEWER))
}

/** PATCHes the engine's global config, as a person editing their global vector.json would. */
export async function patchGlobalConfig(patch: Record<string, unknown>) {
  const response = await fetch(`${harness().engine}/global/config`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  })
  expect(response.ok, `PATCH /global/config: ${response.status} ${response.ok ? "" : await response.text()}`).toBe(true)
}
