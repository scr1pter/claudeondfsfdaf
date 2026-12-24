import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { siteBoard } from "../scripts/boards/source"
import { findControl } from "../src/boards/find"
import { boardNames } from "../src/boards/load"
import { mountBoard, type MountedBoard } from "../src/boards/runtime"
import { boards, type Scene, type Step } from "../src/boards/scenes"
import { closePage, load, openPage, place } from "./fixture/board-dom"

// Every state and every story in src/boards/scenes.ts, played without waiting. A story names its controls the way a
// person would; when a board's words change, this is what says that a step no longer finds one.

beforeAll(openPage)
afterAll(closePage)

const find = (board: MountedBoard, name: string) => {
  const control = findControl(board.root, name, () => true)
  if (!control) throw new Error(`"${name}" is not on the board`)
  return control
}

const press = (board: MountedBoard, name: string) => {
  find(board, name).click()
  board.flush()
}

const show = (board: MountedBoard, scene: Scene) => {
  board.restart(scene.props, scene.state)
  for (const name of scene.press ?? []) press(board, name)
}

const text = (board: MountedBoard) => board.window.textContent + board.window.innerHTML

function perform(board: MountedBoard, step: Step, states: Record<string, Scene>) {
  if ("press" in step) return press(board, step.press)
  if ("show" in step) return show(board, states[step.show]!)
  if ("set" in step) return (board.setState(step.set), board.flush())
  if ("scroll" in step) return find(board, step.in)
  if ("key" in step) return find(board, step.into)
  if ("look" in step) return
  for (const letter of step.type) {
    const field = find(board, step.into) as HTMLTextAreaElement
    field.value += letter
    field.dispatchEvent(new Event("input", { bubbles: true, composed: true }))
  }
}

for (const name of boardNames) {
  const { states, stories, focus, about } = boards[name]
  describe(name, () => {
    test("says what it shows, and each of its states is a different picture", async () => {
      for (const start of [Object.keys(states)[0]!, ...Object.values(stories).map((story) => story.from)])
        expect(about[start]?.length).toBeGreaterThan(20)
      const board = mountBoard(place(), await load(await siteBoard(name)))
      const seen = Object.values(states).map((scene) => {
        show(board, scene)
        return text(board)
      })
      expect(new Set(seen).size).toBe(seen.length)
    })

    test("each focus is inside the window", () => {
      for (const area of Object.values(focus)) {
        expect(area.x + area.width).toBeLessThanOrEqual(1520)
        expect(area.y + area.height).toBeLessThanOrEqual(900)
      }
    })

    for (const [title, story] of Object.entries(stories))
      test(`the story "${title}" finds everything it presses`, async () => {
        const board = mountBoard(place(), await load(await siteBoard(name)))
        show(board, states[story.from]!)
        if (story.focus) expect(focus[story.focus]).toBeDefined()
        const times = story.steps.map((step) => step.at)
        expect(times).toEqual(times.toSorted((a, b) => a - b))
        for (const step of story.steps) {
          const before = text(board)
          perform(board, step, states)
          // Not compared by `expect`, which would print both windows.
          if ("press" in step && text(board) === before) throw new Error(`"${step.press}" changes nothing`)
        }
      })
  })
}
