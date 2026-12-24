import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import type { useLocal } from "@/context/local"
import { effortIndex, effortValueAt, effortVariants } from "@/components/prompt-input/chip-state"
import { withFirstEffort } from "@/signature/session/first-effort"

type Selection = ReturnType<typeof useLocal>["model"]
const LEVELS = ["low", "medium", "high"]

/** The composer before there is a model: `connect` brings the first one, whose own choice so far is `saved`. */
function composer(saved?: null) {
  const [ready, setReady] = createSignal(false)
  const [chosen, setChosen] = createSignal<string | null | undefined>(saved)
  const sets: unknown[] = []
  const root = createRoot((dispose) => ({
    dispose,
    selection: withFirstEffort(
      {
        current: () => (ready() ? {} : undefined),
        variant: {
          list: () => LEVELS,
          selected: chosen,
          current: () => chosen() ?? undefined,
          set: (value: string | undefined) => {
            sets.push(value)
            setChosen(value ?? null)
          },
        },
      } as unknown as Selection,
      () => !ready(),
    ),
  }))
  return { ...root, sets, connect: () => setReady(true) }
}

test("without a pick the first model starts at Balanced", () => {
  const box = composer()
  expect(box.selection.variant.current()).toBe("medium")
  box.connect()
  expect(box.sets).toEqual(["medium"])
  box.dispose()
})

test("Default can be picked before there is a model, and the first model starts on it", () => {
  const box = composer()
  box.selection.variant.set(undefined)
  expect(box.selection.variant.current()).toBeUndefined()
  box.connect()
  expect(box.sets).toEqual([undefined])
  expect(box.selection.variant.current()).toBeUndefined()
  box.dispose()
})

test("the keys go down to Default and up again to Light before there is a model", () => {
  const box = composer()
  const track = effortVariants(LEVELS)
  const step = (by: number) =>
    box.selection.variant.set(effortValueAt(track, effortIndex(track, box.selection.variant.current()) + by))
  step(-1)
  step(-1)
  expect(box.selection.variant.current()).toBeUndefined()
  step(1)
  expect(box.selection.variant.current()).toBe("low")
  box.connect()
  expect(box.sets).toEqual(["low"])
  box.dispose()
})

test("a model on which Default was picked before keeps it", () => {
  const box = composer(null)
  box.connect()
  expect(box.sets).toEqual([])
  box.dispose()
})
