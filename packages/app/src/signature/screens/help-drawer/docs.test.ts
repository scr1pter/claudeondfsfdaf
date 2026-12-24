// What the Help drawer lists and answers from: today's entries, with the places as the redesign draws them.
import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { helpDocs } from "@/features/help/help-retrieval"
import { provideDoors } from "../../frame/doors"
import { signature, type VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import type { OwnKeys } from "../getting-started/own-keys"
import { SPOTS, spotPlace, spotThere, spotTitle } from "../getting-started/where"
import { contextFor, drawerDocs, ENTRIES } from "./docs"

const t = (key: VxsKey, params: Record<string, string | number> = {}) =>
  signature[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
const context = { t, platform: { desktop: true } } as unknown as FrameContext
/** As settings and context/command.tsx name them; the command itself stands for its keys here. */
const ownKeys = (command: string) => `<${command}>`

const roots: (() => void)[] = []
/** The Automations place, as its unit will register it. */
const provideAutomations = () =>
  createRoot((dispose) => {
    roots.push(dispose)
    provideDoors({
      on: () => true,
      hasPlace: (id) => id === "automations",
      hasOverlay: () => false,
      hasSettingsPage: () => false,
      openPlace: () => undefined,
      openOverlay: () => undefined,
      closeOverlay: () => undefined,
      place: () => undefined,
      overlayOpen: () => false,
    })
  })
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

test("every entry is one of today's, and says where its control is", () => {
  provideAutomations()
  const docs = drawerDocs(context, ownKeys)
  expect(docs.map((doc) => doc.id)).toEqual(ENTRIES.map((entry) => entry.id))
  expect(docs.filter((doc) => !doc.where || !doc.body || !doc.title)).toEqual([])
  expect(docs.filter((doc) => /\{\{|undefined/.test(`${doc.where} ${doc.body}`))).toEqual([])
})

test("nothing names a page the redesign does not have, and nothing says project", () => {
  const text = drawerDocs(context, ownKeys)
    .flatMap((doc) => [doc.title, doc.kicker, doc.where, doc.body, doc.tip ?? ""])
    .join("\n")
  expect(text).not.toMatch(/deploy|vector cloud|\bprojects?\b|\bteam\b/i)
})

test("a question gets the entries that match it, and an unknown one gets none", () => {
  const docs = drawerDocs(context, ownKeys)
  expect(contextFor("Where is the code editor?", docs)).toContain("The Agent | Editor switch at the top of the sidebar")
  expect(contextFor("How do I run agents in parallel?", docs)).toContain(
    "Repository … › New workspace, or <workspace.new>",
  )
  expect(contextFor("How do I connect a model provider?", docs)).toContain("## Settings")
  expect(contextFor("What does Manual do?", docs)).toContain("asks before every edit and every command")
  expect(contextFor("How do I turn on full access?", docs)).toContain("## Manual, Plan and Full access")
  expect(contextFor("What is the weather in Paris?", docs)).toBe("")
})

test("the assistant is never told about an entry the drawer leaves out", () => {
  const shown = new Set(ENTRIES.map((entry) => entry.id))
  const hidden = helpDocs.filter((doc) => !shown.has(doc.id))
  expect(hidden.length).toBeGreaterThan(0)
  const docs = drawerDocs(context, ownKeys)
  const leaks = hidden.filter((doc) => contextFor(doc.title, docs).includes(doc.body))
  expect(leaks.map((doc) => doc.id)).toEqual([])
})

test("a place names the person's own keys, and none when they freed them", () => {
  expect(spotPlace(context, "changes", ownKeys)).toBe("Changes in the header, or <review.toggle>")
  expect(spotPlace(context, "changes", () => "")).toBe("Changes in the header")
  const settings = (keys: OwnKeys) =>
    drawerDocs(context, keys).find((doc) => doc.id === "Everyday flow::Settings")?.where
  expect(settings(ownKeys)).toBe("The gear at the foot of the sidebar, or <settings.open>")
  expect(settings(() => "")).toBe("The gear at the foot of the sidebar")
})

test("scheduled runs are named nowhere until the Automations place is there", () => {
  const schedule = () => contextFor("How do I schedule a run for later?", drawerDocs(context, ownKeys))
  expect(SPOTS.filter(spotThere)).not.toContain("automations")
  expect(drawerDocs(context, ownKeys).map((doc) => doc.title)).not.toContain("Scheduled runs")
  expect(schedule()).not.toContain("Scheduled runs")
  provideAutomations()
  expect(SPOTS.filter(spotThere)).toEqual([...SPOTS])
  expect(schedule()).toContain("Sidebar › Automations")
})

test("the Panels line names the plan pane once that is there", () => {
  expect(spotTitle(context, "panels", false)).toBe("Browser, artifacts and context")
  expect(spotTitle(context, "panels", true)).toBe("Browser, plan and artifacts")
})

test("pushing to GitHub has an answer", () => {
  expect(contextFor("How do I push to GitHub?", drawerDocs(context, ownKeys))).toContain("Session … › Push to GitHub…")
})

test("no entry promises a risk rating, which the Changes panel does not show", () => {
  const review = drawerDocs(context, ownKeys).find((doc) => doc.id === "Repository tools::Review changes")
  expect(review?.body).toContain("Each file shows its additions and deletions")
  expect(review?.body).not.toMatch(/\brisk\b/i)
})
