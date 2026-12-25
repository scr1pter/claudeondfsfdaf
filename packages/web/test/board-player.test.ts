import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { compileBoard } from "../scripts/boards/compile"
import type { DemoConfig, Step } from "../src/boards/scenes"
import { fixtureBoard } from "./fixture/board"
import { closePage, load, openPage } from "./fixture/board-dom"

// The player without a browser: what it plays, and when it lets go. scripts/boards/check-demo.ts does the same with a
// real mouse, keyboard and finger in Chrome.

beforeAll(openPage)
afterAll(closePage)

const BOARD = compileBoard(
  "Fixture",
  fixtureBoard(
    `<main><textarea value="{{text}}" onChange="{{type}}"></textarea><button onClick="{{add}}">Add</button><i>{{count}}</i>
     <sc-if value="{{menu}}"><b>menu</b></sc-if></main>`,
    `state = { count: 0, text: "", menu: false }
     renderVals() {
       return { ...this.state, type: (event) => this.setState({ text: event.target.value }),
         add: () => this.setState({ count: this.state.count + 1 }) }
     }
     componentDidMount() { document.addEventListener("keydown", (event) => event.key === "Escape" && this.setState({ menu: false })) }`,
  ),
)

async function demo(story: Step[]) {
  // The player listens to the window as soon as it is loaded, so it is loaded once there is one.
  const { createPlayer } = await import("../src/boards/player")
  const element = document.createElement("div")
  element.innerHTML = `<div data-part="view" data-live="Fixture demo"><div data-part="stage">
    <div data-part="host"></div><svg data-part="pointer"></svg></div></div>
    <button data-part="tab" data-state="one"></button><button data-part="tab" data-state="nine"></button>
    <button data-part="replay" hidden><span data-part="replay-word"></span></button>`
  document.body.append(element)
  const scenes = { one: {}, nine: { state: { count: 9 } }, menu: { state: { menu: true } } }
  const config = { board: "Chat", state: "one", scenes, story, look: 0 } satisfies DemoConfig
  const player = createPlayer(element, config, await load(BOARD))
  const part = (name: string) => element.querySelector<HTMLElement>(`[data-part=${name}]`)!
  const inside = part("host").shadowRoot!
  return { element, player, part, inside, count: () => inside.querySelector("i")!.textContent }
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
const STORY: Step[] = [
  { at: 10, type: "hi", into: "main textarea" },
  { at: 250, press: "Add" },
  { at: 600, show: "nine" },
]

describe("board player", () => {
  test("tells its story once it is seen, then offers it again", async () => {
    const { player, part, inside, count, element } = await demo(STORY)
    expect(part("replay").hidden).toBe(true)
    expect("telling" in element.dataset).toBe(false)
    player.visible(true)
    expect("telling" in element.dataset).toBe(true)
    await wait(150)
    expect(inside.querySelector("textarea")!.value).toBe("hi")
    await wait(250)
    expect(count()).toBe("1")
    await wait(350)
    expect(count()).toBe("9")
    expect(player.state).toBe("nine")
    await wait(1700)
    expect("telling" in element.dataset).toBe(false)
    expect(part("replay").hidden).toBe(false)
    expect(part("replay-word").textContent).toBe("Replay")
    player.visible(false)
    player.visible(true)
    expect("telling" in element.dataset).toBe(false)
    part("replay").click()
    expect(count()).toBe("0")
    player.destroy()
  })

  test("waits while it is away and goes on where it was", async () => {
    const { player, count } = await demo([{ at: 60, press: "Add" }])
    player.visible(true)
    await wait(20)
    player.visible(false)
    await wait(120)
    expect(count()).toBe("0")
    player.visible(true)
    await wait(80)
    expect(count()).toBe("1")
    player.destroy()
  })

  test("is the visitor's from the first press or focus", async () => {
    const { player, part, element, count } = await demo([{ at: 60, press: "Add" }])
    player.visible(true)
    part("view").focus()
    expect("telling" in element.dataset).toBe(false)
    await wait(100)
    expect(count()).toBe("0")
    expect(part("replay").hidden).toBe(false)
    player.destroy()
  })

  test("goes on under a mouse that passes over it, and stops when it is pressed", async () => {
    const { player, part, element, count } = await demo([
      { at: 60, press: "Add" },
      { at: 300, press: "Add" },
    ])
    player.visible(true)
    const mouse = (name: string, screenX: number) =>
      part("view").dispatchEvent(new PointerEvent(name, { pointerType: "mouse", screenX, bubbles: true }))
    mouse("pointermove", 10)
    mouse("pointermove", 40)
    await wait(100)
    expect("telling" in element.dataset).toBe(true)
    expect(count()).toBe("1")
    mouse("pointerdown", 40)
    expect("telling" in element.dataset).toBe(false)
    await wait(300)
    expect(count()).toBe("1")
    player.destroy()
  })

  test("goes to a named state when its tab is pressed", async () => {
    const { player, element, count } = await demo([])
    const [one, nine] = Array.from(element.querySelectorAll<HTMLElement>("[data-part=tab]"))
    nine!.click()
    expect(count()).toBe("9")
    expect([one!.getAttribute("aria-pressed"), nine!.getAttribute("aria-pressed")]).toEqual(["false", "true"])
    player.destroy()
  })

  test("keeps its keys to itself, and Escape closes what is open before it leaves", async () => {
    const { player, part, inside } = await demo([])
    let heard = 0
    document.addEventListener("keydown", () => heard++)
    const press = (target: HTMLElement, key: string) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true, cancelable: true }))
    player.show("menu")
    part("view").focus()
    press(part("view"), "Enter")
    expect(inside.activeElement?.localName).toBe("textarea")
    expect(part("host").hasAttribute("aria-hidden")).toBe(false)
    const field = inside.querySelector("textarea")!
    press(field, "a")
    const menu = () => !!inside.querySelector("b")
    const focused = () => (document.activeElement as HTMLElement | null)?.dataset.part
    expect(menu()).toBe(true)
    press(field, "Escape")
    await wait(0)
    expect([menu(), focused()]).toEqual([false, "host"])
    press(field, "Escape")
    expect(focused()).toBe("view")
    expect(heard).toBe(0)
    player.destroy()
  })
})
