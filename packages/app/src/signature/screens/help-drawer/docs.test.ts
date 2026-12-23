// What the Help drawer lists and answers from: today's entries, with the places as the redesign draws them.
import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { detectParallelIntent } from "@/features/delegation/delegation"
import { helpDocs } from "@/features/help/help-retrieval"
import { provideDoors } from "../../frame/doors"
import { signature, type VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import { SPOTS, spotPlace, spotThere, spotTitle } from "../getting-started/where"
import { contextFor, drawerDocs, ENTRIES } from "./docs"

const t = (key: VxsKey, params: Record<string, string | number> = {}) =>
  signature[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
const ctx = (os: "macos" | "windows" = "macos") => ({ t, platform: { desktop: true, os } }) as unknown as FrameContext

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
  const docs = drawerDocs(ctx())
  expect(docs.map((doc) => doc.id)).toEqual(ENTRIES.map((entry) => entry.id))
  expect(docs.filter((doc) => !doc.where || !doc.body || !doc.title)).toEqual([])
  expect(docs.filter((doc) => /\{\{|undefined/.test(`${doc.where} ${doc.body}`))).toEqual([])
})

test("nothing names a page the redesign does not have, and nothing says project", () => {
  const text = drawerDocs(ctx())
    .flatMap((doc) => [doc.title, doc.kicker, doc.where, doc.body, doc.tip ?? ""])
    .join("\n")
  expect(text).not.toMatch(/deploy|vector cloud|\bprojects?\b|\bteam\b/i)
})

test("a question gets the entries that match it, and an unknown one gets none", () => {
  const docs = drawerDocs(ctx())
  expect(contextFor("Where is the code editor?", docs)).toContain("The Agent | Editor switch at the top of the sidebar")
  expect(contextFor("How do I run agents in parallel?", docs)).toContain("then choose Delegate")
  expect(contextFor("How do I connect a model provider?", docs)).toContain("## Settings")
  expect(contextFor("What is the weather in Paris?", docs)).toBe("")
})

test("the assistant is never told about an entry the drawer leaves out", () => {
  const shown = new Set(ENTRIES.map((entry) => entry.id))
  const hidden = helpDocs.filter((doc) => !shown.has(doc.id))
  expect(hidden.length).toBeGreaterThan(0)
  const docs = drawerDocs(ctx())
  const leaks = hidden.filter((doc) => contextFor(doc.title, docs).includes(doc.body))
  expect(leaks.map((doc) => doc.id)).toEqual([])
})

test("keys are the ones of the computer", () => {
  expect(spotPlace(ctx("macos"), "changes")).toBe("Changes in the header, or ⇧⌘R")
  expect(spotPlace(ctx("windows"), "changes")).toBe("Changes in the header, or Ctrl+Shift+R")
  expect(SPOTS.map((spot) => spotPlace(ctx("windows"), spot)).join("")).not.toMatch(/[⌘⇧⌃]/)
})

test("scheduled runs are named nowhere until the Automations place is there", () => {
  const schedule = () => contextFor("How do I schedule a run for later?", drawerDocs(ctx()))
  expect(SPOTS.filter(spotThere)).not.toContain("automations")
  expect(drawerDocs(ctx()).map((doc) => doc.title)).not.toContain("Scheduled runs")
  expect(schedule()).not.toContain("Scheduled runs")
  provideAutomations()
  expect(SPOTS.filter(spotThere)).toEqual([...SPOTS])
  expect(schedule()).toContain("Sidebar › Automations")
})

test("the Panels line names the plan pane once that is there", () => {
  expect(spotTitle(ctx(), "panels", false)).toBe("Browser, artifacts and context")
  expect(spotTitle(ctx(), "panels", true)).toBe("Browser, plan and artifacts")
})

test("a message written as the line says is offered to several agents", () => {
  const phrase = /“(.+?)”/.exec(spotPlace(ctx(), "agents"))?.[1]
  expect(detectParallelIntent(`Do this ${phrase}:\n1. Fix login\n2. Add tests`)?.missions).toEqual(["Fix login", "Add tests"])
  // Short tasks in a list alone are not: the words are needed.
  expect(detectParallelIntent("Do this now:\n1. Fix login\n2. Add tests")).toBeUndefined()
})

test("pushing to GitHub has an answer", () => {
  expect(contextFor("How do I push to GitHub?", drawerDocs(ctx()))).toContain("Ask Vector to push, or use the terminal")
})
