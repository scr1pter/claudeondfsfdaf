import { afterEach, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { provideDoors } from "@/signature/frame/doors"
import { openComputerShortcut } from "./open-setup"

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
    hold: () => {},
    close: () => void seen.push("closed"),
    show: async () => void seen.push("today"),
    push: async () => void seen.push("today"),
  })
  expect(seen).toEqual(["closed", "settings/hands"])
})
