// What patches/solid-js@1.9.10.patch repairs: during a move to another page (a transition) a memo that is read again
// belongs to that move, also when its value stays the same. Unrepaired, an answer that comes during the move is seen
// by such a memo only as it was before the move, and the new page keeps the old value until something else changes.
import { expect, test } from "bun:test"
import {
  createComponent,
  createEffect,
  createMemo,
  createRenderEffect,
  createResource,
  createRoot,
  createSignal,
  ErrorBoundary,
  onCleanup,
  Show,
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

/** What one page shows of `text`, drawn and as an effect has it, with `extra` made in the same root. */
function show<T>(extra: (app: { id: () => string; answer: (id: string) => string | undefined }) => T) {
  const page = Promise.withResolvers<void>()
  return createRoot((dispose) => {
    const [id, setID] = createSignal("one")
    const [answers, setAnswers] = createStore<Record<string, string | undefined>>({})
    const [beat, setBeat] = createSignal(0)
    const [resource] = createResource(id, (next) => (next === "one" ? "one" : page.promise.then(() => next)))
    const stage = document.createElement("div")
    insert(
      stage,
      createComponent(Suspense, {
        get children() {
          const text = document.createElement("i")
          insert(text, () => resource())
          return text
        },
      }),
    )
    // Read by both pages, so that the page that is left hears about itself again: a memo has one list of what it reads.
    const answer = (key: string) => (beat(), answers[key])
    return { setID, setAnswers, beat: () => setBeat((count) => count + 1), page, dispose, extra: extra({ id, answer }) }
  })
}

test("what the page that is left shows during a move is not what the next page shows after it", async () => {
  const app = show((data) => {
    const words = createMemo(() => data.answer(data.id()) ?? "No answer yet")
    const text = document.createElement("p")
    insert(text, () => words())
    const seen: string[] = []
    createEffect(() => seen.push(words()))
    return { text, seen }
  })
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.beat()
  await tick()
  app.setAnswers("one", "Answer 1")
  await tick()
  expect(app.extra.text.textContent).toBe("Answer 1")
  app.page.resolve()
  await moved
  await tick()
  expect(app.extra.text.textContent).toBe("No answer yet")
  expect(app.extra.seen).toEqual(["No answer yet", "Answer 1", "No answer yet"])
  app.dispose()
})

/** A panel for the plan of page one, which page two does not have. Its memo cannot be read without the plan. */
function panel(data: { id: () => string; answer: (id: string) => string | undefined }, open: () => boolean) {
  const box = document.createElement("p")
  insert(
    box,
    createComponent(ErrorBoundary, {
      fallback: (error: Error) => `Error page: ${error.message}`,
      get children() {
        return createComponent(Show, {
          get when() {
            return open() ? { title: "Plan" } : undefined
          },
          fallback: "No plan",
          children: (plan: () => { title: string }) => {
            const line = createMemo(() => `${plan().title} ${data.answer("one") ?? "idle"}`)
            return createMemo(() => line()) as unknown as Element
          },
        })
      },
    }),
  )
  return box
}

test("a part that the move closes hears what comes meanwhile, and is not read again for the next page", async () => {
  const app = show((data) => panel(data, () => data.id() === "one"))
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.setAnswers("one", "busy")
  await tick()
  expect(app.extra.textContent).toBe("Plan busy")
  app.page.resolve()
  await moved
  await tick()
  expect(app.extra.textContent).toBe("No plan")
  app.dispose()
})

test("a part that a second move closes is not read again for the first", async () => {
  const app = show((data) => {
    const [open, setOpen] = createSignal(true)
    return { box: panel(data, open), setOpen }
  })
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  void startTransition(() => app.extra.setOpen(false))
  await tick()
  app.setAnswers("one", "busy")
  await tick()
  app.page.resolve()
  await moved
  await tick()
  expect(app.extra.box.textContent).toBe("No plan")
  app.dispose()
})

test("a memo first made while a move waits has the next page's value after it", async () => {
  const app = show((data) => {
    const [open, setOpen] = createSignal(false)
    const made = { memo: undefined as (() => string) | undefined }
    createRenderEffect(() => {
      if (!open()) return
      made.memo = createMemo(() => `page ${data.id()}`)
    })
    return { setOpen, made }
  })
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.extra.setOpen(true)
  await tick()
  expect(app.extra.made.memo?.()).toBe("page one")
  app.page.resolve()
  await moved
  await tick()
  expect(app.extra.made.memo?.()).toBe("page two")
  app.dispose()
})

test("what left during a move does not run after it, and what stayed runs once", async () => {
  const app = show((data) => {
    const [open, setOpen] = createSignal(true)
    const runs = { left: [] as string[], stayed: [] as string[], cleaned: 0 }
    const words = createMemo(() => data.answer(data.id()) ?? "none")
    createRenderEffect(() => {
      if (!open()) return
      createEffect(() => {
        runs.left.push(words())
        onCleanup(() => runs.cleaned++)
      })
    })
    createEffect(() => runs.stayed.push(words()))
    return { setOpen, runs }
  })
  await tick()
  const moved = startTransition(() => app.setID("two"))
  await tick()
  app.beat()
  await tick()
  app.setAnswers("one", "first")
  await tick()
  app.setAnswers("one", "second")
  await tick()
  app.extra.setOpen(false)
  await tick()
  app.page.resolve()
  await moved
  await tick()
  expect(app.extra.runs.left).toEqual(["none", "first", "second"])
  expect(app.extra.runs.cleaned).toBe(3)
  expect(app.extra.runs.stayed).toEqual(["none", "first", "second", "none"])
  app.dispose()
})
