// The doors: a registered place or overlay wins, else today's surface; with the switch off, always today's surface.
import { afterEach, expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { createDoorSurface, doorOpen, hasDoor, openDoor, provideDoors, settingsTab } from "./doors"

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

function doors(input: { on?: boolean; places?: string[]; overlays?: string[]; pages?: string[] }) {
  const calls: string[] = []
  const [on, setOn] = createSignal(input.on ?? true)
  const [place, setPlace] = createSignal<string>()
  const [shown, setShown] = createSignal<string[]>([])
  createRoot((dispose) => {
    roots.push(dispose)
    provideDoors({
      on,
      hasPlace: (id) => (input.places ?? []).includes(id),
      hasOverlay: (id) => (input.overlays ?? []).includes(id),
      hasSettingsPage: (id) => (input.pages ?? []).includes(id),
      openPlace: (id, rest) => {
        calls.push(`place ${id} ${rest ?? ""}`.trim())
        setPlace(id)
      },
      openOverlay: (id, props) => {
        calls.push(`overlay ${id} ${JSON.stringify(props)}`)
        setShown((list) => [...list, id])
      },
      closeOverlay: (id) => {
        calls.push(`close ${id}`)
        setShown((list) => list.filter((item) => item !== id))
      },
      place,
      overlayOpen: (id) => shown().includes(id),
    })
  })
  return { calls, setOn, today: (name: string) => () => void calls.push(`today ${name}`) }
}

test("a place wins, then an overlay, then today's surface", () => {
  const { calls, today } = doors({ places: ["vectorscope"], overlays: ["launcher"] })
  openDoor("vectorscope", { rest: "7" }, today("vectorscope"))
  openDoor("launcher", { from: "menu" }, today("launcher"))
  openDoor("feedback", {}, today("feedback"))
  expect(calls).toEqual(["place vectorscope 7", 'overlay launcher {"from":"menu"}', "today feedback"])
  expect([hasDoor("vectorscope"), hasDoor("launcher"), hasDoor("feedback")]).toEqual([true, true, false])
})

test("with the switch off every door is today's surface", () => {
  const { calls, today } = doors({ on: false, places: ["vectorscope"], overlays: ["launcher"] })
  openDoor("vectorscope", {}, today("vectorscope"))
  openDoor("launcher", {}, today("launcher"))
  expect(calls).toEqual(["today vectorscope", "today launcher"])
  expect(hasDoor("vectorscope")).toBe(false)
})

test("Settings opens page by page: a page nobody has built opens today's dialog", () => {
  const some = doors({ places: ["settings"], pages: ["usage"] })
  openDoor("settings", { rest: "usage/limits" }, some.today("usage"))
  openDoor("settings", { rest: "trust" }, some.today("trust"))
  // No page asked for is General.
  openDoor("settings", {}, some.today("general"))
  expect(some.calls).toEqual(["place settings usage/limits", "today trust", "today general"])

  const general = doors({ places: ["settings"], pages: ["general"] })
  openDoor("settings", {}, general.today("general"))
  expect(general.calls).toEqual(["place settings"])
})

test("before NewLayout is there, a door is today's surface", () => {
  const calls: string[] = []
  openDoor("settings", {}, () => calls.push("today"))
  expect(calls).toEqual(["today"])
  expect(doorOpen("settings")).toBe(false)
})

test("a Settings page nobody has added opens today's dialog at the tab it has there", () => {
  const { calls, today } = doors({ places: ["settings"], pages: ["general", "usage"] })
  openDoor("settings", {}, today("settings"))
  openDoor("settings", { rest: "usage/heatmap" }, today("usage"))
  openDoor("settings", { rest: "hands" }, today("hands"))
  expect(calls).toEqual(["place settings", "place settings usage/heatmap", "today hands"])
  expect(["hands", "appearance", "usage", "memory/workflow", undefined].map((page) => settingsTab(page))).toEqual([
    "computer",
    "general",
    "usage",
    "memory",
    "general",
  ])
})

test("a surface is open under either design, and hiding it closes the one that shows", () => {
  const { calls, setOn } = doors({ overlays: ["launcher"] })
  const launcher = createDoorSurface("launcher")
  launcher.hide()
  expect(calls).toEqual([])
  launcher.show()
  expect([launcher.open(), launcher.today()]).toEqual([true, false])
  launcher.hide()
  expect(launcher.open()).toBe(false)
  setOn(false)
  launcher.show()
  expect([launcher.open(), launcher.today()]).toEqual([true, true])
  launcher.hide()
  expect(launcher.open()).toBe(false)
  expect(calls).toEqual(["overlay launcher {}", "close launcher"])
})
