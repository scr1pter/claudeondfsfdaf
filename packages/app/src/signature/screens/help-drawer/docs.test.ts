// What the Help drawer lists and answers from: today's entries, with the places as the redesign draws them.
import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { helpDocs } from "@/features/help/help-retrieval"
import { provideDoors } from "../../frame/doors"
import { signature, type VxsKey } from "../../i18n"
import type { FrameContext } from "../../registry/context"
import { SPOTS, spotPlace, spotTitle } from "../getting-started/where"
import { contextFor, drawerDocs, ENTRIES } from "./docs"

const t = (key: VxsKey, params: Record<string, string | number> = {}) =>
  signature[key].replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
const ctx = (os: "macos" | "windows" = "macos") => ({ t, platform: { desktop: true, os } }) as unknown as FrameContext

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

test("every entry is one of today's, and says where its control is", () => {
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

test("a line follows what is there: the Automations place, the plan and artifacts panes", () => {
  expect(spotPlace(ctx(), "automations")).toBe("Home › Automations")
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
  expect(spotPlace(ctx(), "automations")).toBe("Sidebar › Automations")
  expect(spotTitle(ctx(), "panels", false)).toBe("Browser, sources and context")
  expect(spotTitle(ctx(), "panels", true)).toBe("Browser, plan and artifacts")
})
