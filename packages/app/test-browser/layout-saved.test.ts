// The desktop app reads the saved layout a moment after it starts, and closes the old sidebar at every start.
import { expect, mock, test } from "bun:test"
import { createEffect, createRoot } from "solid-js"
import { createStore } from "solid-js/store"

const saved = { sidebar: { opened: true }, review: { panelOpened: true }, sessionTabs: { one: { active: "review" } } }

async function start(close: (layout: { ready: () => boolean; sidebar: { close: () => void } }) => void) {
  const disk = new Map([["layout", JSON.stringify(saved)]])
  const read = Promise.withResolvers<void>()
  mock.module("@/context/platform", () => ({
    usePlatform: () => ({
      platform: "desktop",
      storage: () => ({
        getItem: (key: string) => read.promise.then(() => disk.get(key) ?? null),
        setItem: async (key: string, value: string) => void disk.set(key, value),
        removeItem: async (key: string) => void disk.delete(key),
      }),
    }),
  }))
  const { Persist, persisted } = await import("../src/utils/persist")
  const dispose = createRoot((dispose) => {
    const [, setState, , ready] = persisted(
      Persist.global("layout"),
      createStore({ sidebar: { opened: true }, review: { panelOpened: false }, sessionTabs: {} }),
    )
    createEffect(() => close({ ready, sidebar: { close: () => setState("sidebar", "opened", false) } }))
    return dispose
  })
  await Bun.sleep(5)
  read.resolve()
  await Bun.sleep(20)
  dispose()
  return JSON.parse(disk.get("layout")!)
}

test("closing the old sidebar at a start keeps the open panels and tabs", async () => {
  const { closeOldSidebar } = await import("../src/context/layout")
  expect(await start(closeOldSidebar)).toEqual({ ...saved, sidebar: { opened: false } })
  // What was lost while it did not wait.
  expect(await start((layout) => layout.sidebar.close())).toMatchObject({
    review: { panelOpened: false },
    sessionTabs: {},
  })
})
