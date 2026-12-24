// What patches/solid-js@1.9.10.patch repairs: during a move to another page (a transition) a memo that is read again
// belongs to that move, also when its value stays the same. Unrepaired, an answer that comes during the move is seen
// by such a memo only as it was before the move, and the new page keeps the old value until something else changes.
import { expect, test } from "bun:test"
import {
  createComponent,
  createMemo,
  createResource,
  createRoot,
  createSignal,
  startTransition,
  Suspense,
} from "solid-js"
import { createStore } from "solid-js/store"
import { insert } from "solid-js/web"

/** A page of `id` that waits for `page`, and what it says about the answers in the store. */
function open(count: number) {
  const page = Promise.withResolvers<void>()
  const root = createRoot((dispose) => {
    const [id, setID] = createSignal("one")
    const [answers, setAnswers] = createStore<Record<string, string | undefined>>({})
    const [resource] = createResource(id, (next) => (next === "one" ? "one" : page.promise.then(() => next)))
    const runs = { count: 0 }
    const answered = createMemo(() => answers[id()] !== undefined)
    const words = createMemo(() => (answered() ? `Answer ${answers[id()]}` : "No answer yet"))
    const times = createMemo<number>((before) => {
      answers[id()]
      runs.count++
      return before + 1
    }, count)
    // Read inside a Suspense, the resource holds the move back.
    const stage = document.createElement("div")
    insert(
      stage,
      createComponent(Suspense, {
        get children() {
          const text = document.createElement("p")
          insert(text, () => resource())
          return text
        },
      }),
    )
    return { id, setID, setAnswers, answered, words, times, stage, dispose }
  })
  return { ...root, page }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

test("an answer that comes during a move reaches a memo whose value the move did not change", async () => {
  const app = open(0)
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.setAnswers("two", "2")
  await tick()
  app.page.resolve()
  await moved
  await tick()
  expect(app.stage.textContent).toBe("two")
  expect(app.answered()).toBe(true)
  expect(app.words()).toBe("Answer 2")

  // It goes on hearing about its new page.
  app.setAnswers("two", "3")
  expect(app.words()).toBe("Answer 3")
  app.setAnswers("two", undefined)
  expect(app.words()).toBe("No answer yet")
  app.dispose()
})

test("until the move ends, the page that is left keeps its own values", async () => {
  const app = open(0)
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.setAnswers("two", "2")
  await tick()
  expect([app.id(), app.answered(), app.words()]).toEqual(["one", false, "No answer yet"])
  app.setAnswers("one", "1")
  await tick()
  expect([app.id(), app.answered(), app.words()]).toEqual(["one", true, "Answer 1"])
  app.page.resolve()
  await moved
  await tick()
  expect([app.id(), app.words()]).toEqual(["two", "Answer 2"])
  app.dispose()
})

// The answer comes this many steps after the page's own answer, which ends the move: before it, with it, after it.
test.each([0, 1, 2, 3, 4, 5, 6, 8, 10])("an answer %d steps behind the end of a move is not lost", async (steps) => {
  const app = open(10)
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.page.resolve()
  for (const _ of Array.from({ length: steps })) await Promise.resolve()
  app.setAnswers("two", "2")
  await moved
  await tick()
  expect(app.stage.textContent).toBe("two")
  expect(app.words()).toBe("Answer 2")
  // A memo that builds on its last value never starts from nothing.
  expect(app.times()).toBeGreaterThan(10)
  app.dispose()
})
