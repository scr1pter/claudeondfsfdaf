import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { provideDoors } from "@/signature/frame/doors"
import { createFakeComputer } from "./fake-platform"
import { openComputerSetup, openComputerShortcut } from "./open-setup"

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

test("Change shortcut opens the new Settings at Hands and leaves no dialog over it", async () => {
  const seen: string[] = []
  createRoot((dispose) => {
    roots.push(dispose)
    provideDoors({
      on: () => true,
      hasPlace: (id) => id === "settings",
      hasOverlay: () => false,
      hasSettingsPage: (id) => id === "hands",
      openPlace: (id, rest) => seen.push(`${id}/${rest}`),
      openOverlay: () => {},
      closeOverlay: () => {},
      place: () => undefined,
      overlayOpen: () => false,
    })
  })
  await openComputerShortcut({
    active: undefined,
    close: () => void seen.push("closed"),
    show: async () => void seen.push("today"),
    push: async () => void seen.push("today"),
  })
  expect(seen).toEqual(["closed", "settings/hands"])
})

test("the Stop shortcut's setting in today's dialog opens only while it still belongs to the pick", async () => {
  const seen: string[] = []
  const dialog = {
    active: undefined,
    close: () => {},
    show: async () => void seen.push("today"),
    push: async () => {},
  }
  for (const active of [false, true])
    await openComputerSetup(dialog, createFakeComputer(), {
      target: "shortcut",
      active: () => active || void seen.push("too late"),
    })
  expect(seen).toEqual(["too late", "today"])
})
