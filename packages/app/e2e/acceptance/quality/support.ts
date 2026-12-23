import { execFileSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { expect, type Locator, type Page } from "@playwright/test"
import { harness, lastUserText, newProject, openSettings, type Hit, type ModelServer } from "../helpers"

// Shared steps of the quality group's specs (LLM-as-a-judge, Second opinion, VectorScope, Pull requests).

/** The marker every judge brief carries (engine session/prompt.ts judgeBrief). */
export const JUDGE_BRIEF = "Vector asks you to judge finished work"
/** The synthetic message a FAIL sends back to the build agent (engine judgeGate). */
export const JUDGE_REPAIR = "vector_judge_verdict"
/** The code reviewer's instruction (core review/prompt.ts). */
export const REVIEWER = "You are Vector's code reviewer"

/** A Settings row by its exact title. */
export function settingsRow(settings: Locator, title: string) {
  return settings
    .locator(".settings-v2-row-modern")
    .filter({ has: settings.page().locator(".settings-v2-row-title", { hasText: new RegExp(`^${escape(title)}$`) }) })
}

/** Turns a Settings switch row on or off, the way a user clicks its switch. */
export async function setSwitch(settings: Locator, title: string, on: boolean) {
  const row = settingsRow(settings, title)
  await expect(row).toBeVisible()
  const input = row.getByRole("switch")
  if ((await input.isChecked()) !== on) await row.locator('[data-slot="switch-control"]').click()
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
}

/** Picks an option in a Settings select row: open its list, wait for the option, click it. */
export async function pickOption(settings: Locator, title: string, option: string) {
  const row = settingsRow(settings, title)
  await row.getByRole("button").click()
  const item = settings.page().getByRole("option", { name: option, exact: true })
  await expect(item, `the "${title}" list shows "${option}"`).toBeVisible()
  await item.click()
  await expect(row.getByRole("button")).toContainText(option)
}

/** Opens Settings > General, sets LLM-as-a-judge and its scope, and closes Settings with Escape. */
export async function setJudge(page: Page, input: { on: boolean; scope?: "Large tasks" | "Every task that changes files" }) {
  const settings = await openSettings(page, "General")
  await setSwitch(settings, "LLM-as-a-judge", input.on)
  if (input.on && input.scope) await pickOption(settings, "Tasks the judge checks", input.scope)
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()
}

/** Requests of the judge subagent, oldest first. */
export async function judgeHits(model: ModelServer) {
  return (await model.hits()).filter((hit) => hit.kind === "chat" && lastUserText(hit.body).includes(JUDGE_BRIEF))
}

/** Requests of VectorScope's code reviewer, oldest first. */
export async function reviewerHits(model: ModelServer) {
  return (await model.hits()).filter((hit) => hit.kind === "chat" && lastUserText(hit.body).includes(REVIEWER))
}

/** The engine's own record of a session's messages. */
export async function sessionMessages(sessionID: string) {
  const response = await fetch(`${harness().engine}/session/${sessionID}/message`)
  expect(response.ok, `GET /session/${sessionID}/message`).toBe(true)
  return (await response.json()) as {
    info: { id: string; role: string; [key: string]: unknown }
    parts: { type: string; tool?: string; text?: string; synthetic?: boolean; metadata?: Record<string, unknown>; state?: Record<string, unknown> }[]
  }[]
}

/** The judge task parts the engine recorded in a session, oldest first, with their round and verdict. */
export async function judgeParts(sessionID: string) {
  const messages = await sessionMessages(sessionID)
  return messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "tool" && part.tool === "task" && part.metadata?.judge !== undefined)
    .map((part) => part.metadata!.judge as { round: number; size: string; verdict?: string })
}

/** The root session the test drove: the first chat turn's session. */
export async function rootSession(model: ModelServer) {
  const chats = await model.chats()
  const session = chats[0]?.session
  expect(session, "a chat turn named its session").toBeTruthy()
  return session!
}

/** The judge cards in the transcript: the Judge subagent's task card with its description. */
export function judgeCards(page: Page) {
  return page.getByRole("button", { name: /, Specialist · Judge, .*Show in Background tasks$/ })
}

/** PATCHes the engine's global config, as a person editing their global vector.json would, and returns it. */
export async function patchGlobalConfig(patch: Record<string, unknown>) {
  const response = await fetch(`${harness().engine}/global/config`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  })
  expect(response.ok, `PATCH /global/config: ${response.status} ${response.ok ? "" : await response.text()}`).toBe(true)
  return response.json()
}

export function promptOf(hit: Hit) {
  return lastUserText(hit.body)
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Runs git in a test project with the run's own HOME, so no git config from the computer applies. */
export function git(project: string, ...args: string[]) {
  const env = { PATH: process.env.PATH ?? "", HOME: `${harness().root}/home`, GIT_CONFIG_NOSYSTEM: "1" }
  return execFileSync("git", ["-c", "user.name=Acceptance", "-c", "user.email=acceptance@example.invalid", ...args], {
    cwd: project,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim()
}

/** A model finding as VectorScope's reviewers report it (core review/schema.ts REVIEW_REPORT_JSON_SCHEMA). */
export type Finding = {
  path: string
  line: number
  severity: "blocking" | "concern" | "nit"
  category: "bug" | "security" | "reliability" | "performance" | "tests" | "maintainability" | "style" | "docs"
  title: string
  body: string
  confidence: number
  suggestion?: string
}

/** The reviewer's answer: one StructuredOutput call with the report. */
export function reviewerReply(input: { summary: string; files: string[]; findings: Finding[]; hold?: number }) {
  return {
    match: REVIEWER,
    ...(input.hold ? { hold: input.hold } : {}),
    tools: [
      {
        name: "StructuredOutput",
        input: {
          summary: input.summary,
          risk: "medium",
          files: input.files.map((path) => ({ path, note: "changed" })),
          findings: input.findings,
        },
      },
    ],
  }
}

/** Opens the sidebar's Vectorscope panel. The sidebar shows inside a conversation, not on the project's home. */
export async function openVectorscope(page: Page) {
  const item = page.locator("[data-vector-nav-item]").filter({ hasText: /^Vectorscope$/ })
  // The run's clicks have no timeout of their own, so a hidden sidebar fails here and not at the test's limit.
  await expect(item, "the sidebar shows Vectorscope").toBeVisible()
  await item.click()
  const panel = page.getByRole("dialog", { name: "Vectorscope" })
  await expect(panel).toBeVisible()
  return panel
}

/** src/list.ts as committed, and with the off-by-one the reviews below are scripted to find on its line 3. */
export const BASE = "export function last(items: number[]) {\n  return items[items.length - 1]\n}\n"
export const CHANGED = "export function last(items: number[]) {\n  const index = items.length\n  return items[index]\n}\n"

/** A project with src/list.ts committed, so a change to it has a base. Its review settings ask for nits too. */
export async function reviewProject(name: string) {
  const project = await newProject(name)
  await mkdir(path.join(project, "src"), { recursive: true })
  await mkdir(path.join(project, ".vector"), { recursive: true })
  await writeFile(path.join(project, ".vector/review.json"), JSON.stringify({ nits: true }) + "\n")
  await writeFile(path.join(project, "src/list.ts"), BASE)
  await writeFile(path.join(project, "src/other.ts"), "export const other = 1\n")
  git(project, "add", ".")
  git(project, "commit", "-qm", "Add list helpers")
  return project
}

/**
 * Answers the trust prompt that a repository with its own .vector folder (reviewProject's review settings) raises when
 * it opens, as its owner would: Trust this repository. Registered before the page opens the project.
 */
export async function trustWhenAsked(page: Page) {
  const prompt = page.getByRole("dialog", { name: "Trust this repository?" })
  await page.addLocatorHandler(prompt, () =>
    prompt.getByRole("button", { name: "Trust this repository", exact: true }).click(),
  )
}
