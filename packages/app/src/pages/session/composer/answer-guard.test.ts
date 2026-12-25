import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import path from "path"
import { createRoot } from "solid-js"
import { createAnswerGuard } from "./answer-guard"

const clock = { now: 0 }
const now = spyOn(performance, "now")
const cleanups: (() => void)[] = []

beforeEach(() => {
  clock.now = 10_000
  now.mockImplementation(() => clock.now)
})

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
  now.mockReset()
})

/** A question on screen since now, and what each click on its button came to. */
async function question() {
  const heard: string[] = []
  const button = document.createElement("button")
  document.body.append(button)
  createRoot((dispose) => {
    cleanups.push(dispose, () => button.remove())
    const early = createAnswerGuard()
    button.addEventListener("click", () => heard.push(early() ? "ignored" : "answered"))
  })
  await frame()
  return { heard, button }
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const task = () => wait(0)

function fire(target: EventTarget, type: string, init: KeyboardEventInit & PointerEventInit = {}) {
  const event = type.startsWith("key")
    ? new KeyboardEvent(type, { bubbles: true, ...init })
    : new PointerEvent(type, { bubbles: true, pointerType: "mouse", ...init })
  Object.defineProperty(event, "timeStamp", { value: clock.now })
  target.dispatchEvent(event)
}

describe("createAnswerGuard", () => {
  test("a click counts from half a second on, by when it began", async () => {
    const { heard, button } = await question()
    clock.now += 499
    fire(button, "pointerdown")
    clock.now += 2_000
    fire(button, "pointerup")
    button.click()
    await task()
    expect(heard).toEqual(["ignored"])

    fire(button, "pointerdown")
    fire(button, "pointerup")
    button.click()
    expect(heard).toEqual(["ignored", "answered"])
  })

  test("a click counts at half a second", async () => {
    const { heard, button } = await question()
    clock.now += 500
    fire(button, "pointerdown")
    button.click()
    expect(heard).toEqual(["answered"])
  })

  test("a key held since before the question never counts, the next press does", async () => {
    const { heard, button } = await question()
    clock.now += 5_000
    fire(button, "keydown", { key: "Enter", repeat: true })
    button.click()
    clock.now += 30
    fire(button, "keydown", { key: "Enter", repeat: true })
    button.click()
    expect(heard).toEqual(["ignored", "ignored"])

    fire(button, "keyup", { key: "Enter" })
    await task()
    fire(button, "keydown", { key: "Enter" })
    button.click()
    expect(heard).toEqual(["ignored", "ignored", "answered"])
  })

  test("a key pressed too early does not count by being held", async () => {
    const { heard, button } = await question()
    clock.now += 100
    fire(button, "keydown", { key: "Enter" })
    button.click()
    clock.now += 900
    fire(button, "keydown", { key: "Enter", repeat: true })
    button.click()
    expect(heard).toEqual(["ignored", "ignored"])
  })

  test("a tap counts by when the finger went down, however late its click comes", async () => {
    const { heard, button } = await question()
    const touch = { pointerType: "touch" }
    clock.now += 429
    fire(button, "pointerdown", touch)
    fire(button, "pointerup", touch)
    clock.now += 106
    await task()
    button.click()
    expect(heard).toEqual(["ignored"])

    fire(button, "pointerdown", touch)
    fire(button, "pointerup", touch)
    await task()
    button.click()
    expect(heard).toEqual(["ignored", "answered"])
  })

  test("the end of one tap does not end the next", async () => {
    const { heard, button } = await question()
    const touch = { pointerType: "touch" }
    clock.now += 50
    fire(button, "pointerdown", touch)
    fire(button, "pointerup", touch)
    await wait(300)
    clock.now += 300
    fire(button, "pointerdown", touch)
    await wait(300)
    clock.now += 300
    fire(button, "pointerup", touch)
    button.click()
    expect(heard).toEqual(["ignored"])
  })

  test("a click without a press counts by when it arrives, whatever was pressed before", async () => {
    const { heard, button } = await question()
    fire(document.body, "pointerdown")
    fire(document.body, "pointerup")
    await task()
    button.click()
    clock.now += 500
    button.click()
    expect(heard).toEqual(["ignored", "answered"])
  })
})

test("the question above the message box answers only through the guard", async () => {
  // Windows checks the file out with its own line ends.
  const region = (await Bun.file(path.join(import.meta.dir, "session-composer-region.tsx")).text()).replaceAll(
    "\r\n",
    "\n",
  )
  expect(region).toMatch(
    /const early = createAnswerGuard\(\)\s+const decide = [^\n]+\n[^\n]+\n\s+if \(!PermissionPolicy\.handsAsk\(request\(\)\.permission\) && early\(\)\) return\n/,
  )
  expect(region.match(/state\.decide\(/g)).toHaveLength(1)
  expect(region.match(/onDecide=\{[^\n]+/g)).toEqual([
    "onDecide={decide}",
    "onDecide={(response) => void decide(response)}",
  ])
})
