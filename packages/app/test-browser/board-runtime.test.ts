import { describe, expect, test } from "bun:test"

const runtime = await Bun.file(new URL("../e2e/tools/board-runtime.js", import.meta.url)).text()

function mount(template: string, logic: string, props: Record<string, { default: unknown }> = {}) {
  document.head.innerHTML = ""
  document.body.innerHTML = `<x-dc>${template}</x-dc><script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props)}'>${logic}</script>`
  new Function(runtime)()
  return document.querySelector("x-dc")!
}

describe("board runtime stand-in", () => {
  test("fills holes and draws sc-if and sc-for without leaving their tags", () => {
    const root = mount(
      `<p id="a" title="{{ label }}">{{ label }} {{ n }}{{ gone }}</p>
       <sc-if value="{{ on }}"><b>yes</b></sc-if><sc-if value="{{ off }}"><i>no</i></sc-if>
       <ul><sc-for list="{{ rows }}" as="row"><li>{{ $index }}:{{ row.name }}</li></sc-for></ul>`,
      `class Component extends DCLogic {
        renderVals() {
          return { label: this.props.label, n: 3, on: true, off: false, rows: [{ name: "a" }, { name: "b" }] }
        }
      }`,
      { label: { default: "Hi" } },
    )
    expect(root.querySelector("#a")!.textContent).toBe("Hi 3")
    expect(root.querySelector("#a")!.getAttribute("title")).toBe("Hi")
    expect(root.querySelector("b")!.textContent).toBe("yes")
    expect(root.querySelector("i")).toBeNull()
    expect(Array.from(root.querySelectorAll("li")).map((item) => item.textContent)).toEqual(["0:a", "1:b"])
    expect(root.querySelector("sc-if, sc-for")).toBeNull()
  })

  test("a handler that sets state redraws the board", async () => {
    const root = mount(
      `<button onClick="{{ add }}">{{ count }}</button>`,
      `class Component extends DCLogic {
        state = { count: 0 }
        add = () => this.setState({ count: this.state.count + 1 })
        renderVals() {
          return { count: this.state.count, add: this.add }
        }
      }`,
    )
    expect(root.querySelector("button")!.hasAttribute("onclick")).toBe(false)
    root.querySelector("button")!.click()
    await new Promise<void>((done) => queueMicrotask(done))
    expect(root.querySelector("button")!.textContent).toBe("1")
  })

  test("moves helmet styles to the head and writes inline styles the way the browser does", () => {
    const root = mount(
      `<helmet><style id="sheet">p { margin: 0 }</style></helmet><div id="w" style="max-width: {{ wide }}px; z-index: 1"></div>`,
      `class Component extends DCLogic {
        renderVals() {
          return { wide: 1360 }
        }
      }`,
    )
    expect(document.head.querySelector("#sheet")).not.toBeNull()
    expect(root.querySelector("helmet")).toBeNull()
    expect(root.querySelector<HTMLElement>("#w")!.style.maxWidth).toBe("1360px")
    expect(root.querySelector("#w")!.getAttribute("style")).toContain("z-index: 1")
  })
})
