import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { artifacts, artifactsLoading, provideArtifacts, type PaletteArtifact } from "./artifacts"

const item = (id: string, updated: number, title = id): PaletteArtifact => ({
  id,
  kind: "page",
  title,
  session: "s",
  updated,
  open: () => {},
})

test("providers join into one list, newest first, an item once and as its newest version", () => {
  createRoot((dispose) => {
    provideArtifacts(() => [item("a", 1, "old"), item("b", 2)])
    provideArtifacts(
      () => [item("a", 3, "new")],
      () => true,
    )
    expect(artifactsLoading()).toBe(true)
    expect(artifacts().map((entry) => entry.title)).toEqual(["new", "b"])
    dispose()
  })
  expect(artifacts()).toEqual([])
  expect(artifactsLoading()).toBe(false)
})
