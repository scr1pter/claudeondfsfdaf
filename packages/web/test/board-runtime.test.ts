import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { compileBoard } from "../scripts/boards/compile"
import { mountBoard, type MountOptions } from "../src/boards/runtime"
import { fixtureBoard } from "./fixture/board"
import { closePage, load, openPage, place } from "./fixture/board-dom"

beforeAll(openPage)
afterAll(closePage)

async function mount(template: string, script?: string, options?: MountOptions) {
  const board = await load(compileBoard("Fixture", fixtureBoard(template, script)))
  const mounted = mountBoard(place(), board, options)
  const get = <T extends HTMLElement = HTMLElement>(selector: string) => mounted.root.querySelector<T>(selector)!
  return {
    ...mounted,
    get,
    all: (selector: string) => Array.from(mounted.root.querySelectorAll<HTMLElement>(selector)),
  }
}

const tick = (wait = 0) => new Promise((done) => setTimeout(done, wait))

const COUNTER = `
  state = { count: 0, rows: ["a", "b"], text: "" }
  renderVals() {
    return { ...this.state, open: this.state.count > 1, view: this.props.view,
      add: () => this.setState({ count: this.state.count + 1 }),
      type: (event) => this.setState({ text: event.target.value.toUpperCase() }) }
  }`

describe("board runtime", () => {
  test("draws a board with its defaults and the state it is given", async () => {
    const board = await mount(`<p title="{{view}}">{{count}} of {{ view }}</p>`, COUNTER, { state: { count: 7 } })
    expect(board.get("p").textContent).toBe("7 of one")
    expect(board.get("p").title).toBe("one")
  })

  test("changes only what is new and keeps every other element", async () => {
    const board = await mount(
      `<button onClick="{{add}}">Add</button><i>{{count}}</i><b>still</b><sc-if value="{{open}}"><u>open</u></sc-if>`,
      COUNTER,
    )
    const [button, count, still] = [board.get("button"), board.get("i"), board.get("b")]
    button.click()
    expect(count.textContent).toBe("1")
    expect(board.get("u")).toBeNull()
    button.click()
    expect(board.get("u").textContent).toBe("open")
    expect([board.get("button"), board.get("i"), board.get("b")]).toEqual([button, count, still])
    board.setState({ count: 0 })
    board.flush()
    expect(board.get("u")).toBeNull()
  })

  test("adds and removes the rows of a list in place", async () => {
    const board = await mount(`<sc-for list="{{rows}}" as="row"><li>{{row}}</li></sc-for><p>after</p>`, COUNTER)
    const first = board.get("li")
    board.setState({ rows: ["x", "b", "c"] })
    await tick()
    expect(board.all("li").map((item) => item.textContent)).toEqual(["x", "b", "c"])
    expect(board.get("li")).toBe(first)
    board.setState({ rows: [] })
    await tick()
    expect(board.all("li")).toEqual([])
    expect(board.window.lastElementChild!.textContent).toBe("after")
  })

  test("hears every keystroke and leaves an equal value alone", async () => {
    const board = await mount(`<input value="{{text}}" onChange="{{type}}">`, COUNTER)
    const field = board.get<HTMLInputElement>("input")
    field.value = "a"
    field.dispatchEvent(new Event("input", { bubbles: true }))
    expect(field.value).toBe("A")
    expect(board.logic.state.text).toBe("A")
  })

  test("draws once after all of an event's handlers", async () => {
    const board = await mount(
      `<div onClick="{{add}}"><button onClick="{{add}}">Twice</button></div><i>{{count}}</i>`,
      COUNTER.replace("renderVals() {", "drawn = 0\n  renderVals() {\n    this.drawn++"),
    )
    board.get("button").click()
    expect(board.get("i").textContent).toBe("2")
    expect(Reflect.get(board.logic, "drawn")).toBe(2)
  })

  test("says when the focused control was taken away", async () => {
    let lost = 0
    const board = await mount(`<sc-if value="{{open}}"><button>Close</button></sc-if>`, COUNTER, {
      state: { count: 2 },
      onFocusLost: () => lost++,
    })
    board.tabbable(true)
    board.get("button").focus()
    board.setState({ count: 0 })
    board.flush()
    expect(lost).toBe(1)
  })

  test("keeps its controls out of the tab order until it is told", async () => {
    const board = await mount(`<button>a</button><button tabindex="-1">b</button>`, COUNTER)
    const order = () => board.all("button").map((item) => item.tabIndex)
    expect(order()).toEqual([-1, -1])
    board.tabbable(true)
    expect(order()).toEqual([0, -1])
    board.tabbable(false)
    expect(order()).toEqual([-1, -1])
  })

  test("starts again, and lets go of what it was waiting for", async () => {
    const board = await mount(
      `<p>{{count}}</p>`,
      `state = { count: 0 }
       componentDidMount() { setTimeout(() => this.setState({ count: this.state.count + 1 }), 20) }
       renderVals() { return this.state }`,
    )
    board.restart({}, { count: 5 })
    expect(board.get("p").textContent).toBe("5")
    await tick(50)
    expect(board.get("p").textContent).toBe("6")
    board.restart()
    board.destroy()
    await tick(50)
    expect(board.root.childNodes.length).toBe(0)
  })

  test("gives a board nothing of the page or the network", async () => {
    const board = await mount(
      `<p>{{reach}}</p>`,
      `renderVals() {
         const names = { window, self, globalThis, parent, top, location, localStorage, XMLHttpRequest, WebSocket }
         return { reach: Object.values(names).filter((value) => value !== undefined).length }
       }
       ask() { return fetch("https://example.com") }`,
    )
    expect(board.get("p").textContent).toBe("0")
    const asked = Reflect.apply(Reflect.get(board.logic, "ask"), board.logic, []) as Promise<unknown>
    expect(await Promise.race([asked.then(() => "answered"), tick(30).then(() => "silence")])).toBe("silence")
  })
})
