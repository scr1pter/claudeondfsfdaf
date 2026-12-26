import { afterEach, expect, mock, test } from "bun:test"
import { createRoot } from "solid-js"
import { provideDoors } from "@/signature/frame/doors"
import { createFakeComputer } from "./fake-platform"
import { openComputerSetup, openComputerShortcut } from "./open-setup"

const roots: (() => void)[] = []
afterEach(() => roots.splice(0).forEach((dispose) => dispose()))

test("Change shortcut opens the new Settings at its rows of Hands and leaves no dialog over it", async () => {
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
  expect(seen).toEqual(["closed", "settings/hands/vxs.settings.hands.working"])
})

test("the Stop shortcut's setting in today's dialog opens only while it still belongs to the pick", async () => {
  // Only whether it opens is asked here; the dialog itself has its own tests.
  mock.module("@/components/settings-v2/dialog-settings-v2", () => ({ DialogSettings: () => undefined }))
  const seen: string[] = []
  const dialog = {
    active: undefined,
    hold: () => {},
    close: () => {},
    show: async () => void seen.push("today"),
    push: async () => {},
  }
  for (const active of [false, true]) {
    const before = seen.length
    await openComputerSetup(dialog, createFakeComputer(), {
      target: "shortcut",
      active: () => {
        if (!active) seen.push("too late")
        return active
      },
    })
    while (seen.length === before) await Bun.sleep(1)
  }
  expect(seen).toEqual(["too late", "today"])
})
