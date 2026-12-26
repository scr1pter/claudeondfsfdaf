import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createTwice } from "./confirm-twice"

test("a second press counts once the question could be read, and a press on another button asks its own", async () => {
  const done: string[] = []
  const { twice, dispose } = createRoot((dispose) => ({ twice: createTwice(3000), dispose }))
  const press = (id: string) => twice.run(id, () => done.push(id))
  press("delete")
  expect(twice.armed()).toBe("delete")
  // Two quick presses are one, and the question stays.
  press("delete")
  expect(done).toEqual([])
  expect(twice.armed()).toBe("delete")
  await Bun.sleep(450)
  press("rotate")
  expect(twice.armed()).toBe("rotate")
  press("rotate")
  expect(done).toEqual([])
  await Bun.sleep(450)
  press("rotate")
  expect(done).toEqual(["rotate"])
  expect(twice.armed()).toBeUndefined()
  dispose()
})
