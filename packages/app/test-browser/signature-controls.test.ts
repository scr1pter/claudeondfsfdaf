import { beforeAll, describe, expect, test } from "bun:test"
import { prepareBoard } from "../e2e/tools/board-shot"
import { joinProblems, splitBoards } from "../e2e/tools/signature-controls-all"
import {
  exitCode,
  judge,
  keysFor,
  needsDecoy,
  pageProbe,
  pairControls,
  plainName,
  type Control,
  type Effect,
  type Report,
} from "../e2e/tools/signature-controls"

const control = (role: string, name: string, more: Partial<Control> = {}): Control => ({
  path: `body>${role}`,
  role,
  name,
  text: name,
  disabled: false,
  chosen: false,
  vague: false,
  rect: { x: 0, y: 0, width: 20, height: 20 },
  scrolled: false,
  kind: "",
  around: "",
  ...more,
})
const at = (x: number, y: number) => ({ rect: { x, y, width: 20, height: 20 } })
const effect = (kind: Effect["kind"], text = kind as string, more: Partial<Effect> = {}): Effect => ({
  kind,
  sig: `${kind}:${text}`,
  place: `${kind}:${text}`,
  text,
  ...more,
})
const save = control("button", "Save")

describe("comparing the lists", () => {
  test("finds the missing, the extra and the different", () => {
    const result = pairControls(
      [
        control("button", "Save"),
        control("button", "Share", at(100, 0)),
        control("switch", "Wrap", { checked: "true", ...at(300, 0) }),
      ],
      [
        control("button", "Save"),
        control("switch", "Wrap", { checked: "false", ...at(300, 0) }),
        control("link", "Docs", at(500, 0)),
      ],
    )
    expect(result.same).toBe(1)
    expect(result.missing.map((item) => item.name)).toEqual(["Share"])
    expect(result.extra.map((item) => item.name)).toEqual(["Docs"])
    expect(result.different.map((item) => item.fields)).toEqual([["checked true on the board, false in the app"]])
  })

  test("one of two equal controls missing is missing", () => {
    const result = pairControls(
      [control("button", "Open", at(0, 0)), control("button", "Open", at(0, 90))],
      [control("button", "Open", at(0, 90))],
    )
    expect(result.missing.map((item) => item.rect.y)).toEqual([0])
  })

  test("a disabled control where the board has a live one is a difference that counts", () => {
    const [item] = pairControls([save], [control("button", "Save", { disabled: true })]).different
    expect(item!.better).toBe(false)
  })

  test("a role, a closed state and a fuller name that the board leaves out are no fault", () => {
    const [item] = pairControls(
      [control("button", "Rename")],
      [control("menuitem", "Rename this session", { text: "Rename", expanded: "false" })],
    ).different
    expect(item!.fields).toHaveLength(3)
    expect(item!.better).toBe(true)
  })

  test("a state that is on in the app and not drawn is a fault", () => {
    expect(pairControls([save], [control("button", "Save", { pressed: "true" })]).different[0]!.better).toBe(false)
  })

  test("another name at the same place is a difference, far away it is one missing and one extra", () => {
    expect(pairControls([control("button", "Tasks")], [control("button", "Jobs", at(4, 0))]).different).toHaveLength(1)
    const far = pairControls([control("button", "Tasks")], [control("button", "Jobs", at(400, 0))])
    expect([far.missing.length, far.extra.length]).toEqual([1, 1])
  })

  test("leaves out the shortcut at the end of a name, not words", () => {
    expect(plainName("New session ⌘N")).toBe("New session")
    expect(plainName("Switch  ⌘⇧E")).toBe("Switch")
    expect(plainName("Send ⌘↵")).toBe("Send")
    expect(plainName("Shift")).toBe("Shift")
    expect(plainName("Alternate")).toBe("Alternate")
    expect(plainName("Save Ctrl+S")).toBe("Save")
    expect(plainName("Night shift a")).not.toBe("Night")
  })
})

describe("judging a use", () => {
  const verdict = (effects: Effect[], more: Partial<Parameters<typeof judge>[0]> = {}) =>
    judge({ control: save, effects, ...more }).verdict

  test("nothing, a log and an unanswered open state are dead", () => {
    expect(verdict([])).toBe("dead")
    expect(verdict([effect("log")])).toBe("dead")
    expect(verdict([effect("self-expanded")])).toBe("dead")
  })

  test("what the page does by itself is known by its place, whatever it says", () => {
    const known = { noise: [effect("dom", "12:00", { place: "clock" })], closing: [] }
    expect(verdict([effect("dom", "12:01", { place: "clock" })], { known })).toBe("dead")
    expect(verdict([effect("dom", "Saved", { place: "note" })], { known })).toBe("works")
  })

  test("what the page does at any click is known by exactly that, not by its place", () => {
    const known = { noise: [], closing: [], anywhere: [effect("request", "sends POST /ping", { place: "net" })] }
    expect(verdict([effect("request", "sends POST /ping", { place: "net" })], { known })).toBe("dead")
    expect(verdict([effect("request", "sends POST /save", { place: "net" })], { known })).toBe("works")
  })

  test("a changed box around it or a changed icon is not judged", () => {
    expect(verdict([effect("near")])).toBe("unsure")
    expect(verdict([effect("near"), effect("self-expanded")])).toBe("unsure")
  })

  test("a menu item that only closes its menu is dead, a close button is not", () => {
    const closed = [effect("layer-closed"), effect("focus")]
    const known = { noise: [], closing: closed }
    expect(judge({ control: control("menuitem", "Delete"), effects: closed, known }).verdict).toBe("dead")
    expect(judge({ control: control("menuitem", "Close"), effects: closed, known }).verdict).toBe("dead")
    expect(judge({ control: control("button", "Close"), effects: closed, known }).verdict).toBe("works")
    expect(judge({ control: control("menuitem", "Delete"), effects: [...closed, effect("dom")], known }).verdict).toBe(
      "works",
    )
  })

  test("what a copy without handlers does too is not the control's doing", () => {
    expect(verdict([effect("focus")], { decoy: [effect("focus")] })).toBe("unsure")
    expect(verdict([effect("focus"), effect("dom")], { decoy: [effect("focus")] })).toBe("works")
  })

  test("a control that only changes itself is not judged unless that was saved", () => {
    expect(verdict([effect("self-state")])).toBe("unsure")
    expect(verdict([effect("self-state"), effect("save")])).toBe("works")
    expect(verdict([effect("save")])).toBe("unsure")
  })

  test("a redraw, a repeated request and a refusal are not judged", () => {
    expect(verdict([effect("redraw"), effect("refetch")])).toBe("unsure")
    expect(verdict([effect("refetch")])).toBe("unsure")
    expect(verdict([effect("dom", "Could not save", { alarm: true })])).toBe("unsure")
  })

  test("an error is never a pass", () => {
    expect(verdict([], { errors: ["no such thing"] })).toBe("dead")
    expect(verdict([effect("dom")], { errors: ["no such thing"] })).toBe("unsure")
    expect(verdict([effect("dom")], { crashed: true })).toBe("dead")
    // The test server's own empty answer can be the reason: then nobody can tell.
    expect(verdict([effect("dom")], { crashed: true, empty: ["/find/file"] })).toBe("unsure")
  })

  test("asks for a copy where something else could have done it", () => {
    expect(needsDecoy([effect("route")], save, false)).toBe(false)
    expect(needsDecoy([effect("route")], save, true)).toBe(true)
    expect(needsDecoy([effect("route")], { around: "body>div" }, false)).toBe(true)
    expect(needsDecoy([effect("focus")], save, false)).toBe(true)
    expect(needsDecoy([effect("self-state")], save, true)).toBe(false)
  })

  test("uses the right key first", () => {
    expect([keysFor("link")[0], keysFor("switch")[0], keysFor("slider")[0], keysFor("textbox")[0]]).toEqual([
      "Enter",
      "Space",
      "ArrowRight",
      "type",
    ])
  })
})

describe("the exit code", () => {
  const report = (...problems: Report["problems"]): Report => ({
    id: "x",
    app: 1,
    same: 1,
    disabled: 0,
    problems,
    results: [],
    notes: [],
    better: [],
  })
  test("fails for a fault, tells an open question apart, and lets a wanted difference pass", () => {
    expect(exitCode([report()])).toBe(0)
    expect(exitCode([report({ problem: "dead", control: save, why: "" })])).toBe(1)
    expect(
      exitCode([
        report(),
        report({ problem: "missing", control: save, why: "" }, { problem: "unsure", control: save, why: "" }),
      ]),
    ).toBe(1)
    expect(exitCode([report({ problem: "unsure", control: save, why: "" })])).toBe(3)
    expect(exitCode([report({ problem: "extra", control: save, why: "", wanted: "Section 8" })])).toBe(0)
  })
})

describe("names and roles in the page", () => {
  beforeAll(() => pageProbe())
  const first = (html: string) => {
    document.body.innerHTML = html
    return document.body.querySelector("[data-it]") ?? document.body.firstElementChild!
  }
  const named = (html: string) => window.__controls!.nameOf(first(html))
  const role = (html: string) => window.__controls!.roleOf(first(html))

  test("names", () => {
    expect(named(`<button aria-label="Close help" title="x">X</button>`)).toBe("Close help")
    expect(named(`<button title="More"><svg aria-hidden="true"></svg></button>`)).toBe("More")
    expect(named(`<button><span>New session</span><kbd aria-hidden="true">N</kbd></button>`)).toBe("New session")
    expect(named(`<p id="a">Wrap</p><button data-it aria-labelledby="a">no</button>`)).toBe("Wrap")
    expect(named(`<label>Name <input data-it /></label>`)).toBe("Name")
    expect(named(`<input placeholder="Search" />`)).toBe("Search")
    expect(named(`<button></button>`)).toBe("")
  })

  test("roles, and a bare handler", () => {
    expect(role(`<a>no address</a>`)).toBe("")
    expect(role(`<a href="/x">x</a>`)).toBe("link")
    expect(role(`<input type="checkbox" />`)).toBe("checkbox")
    expect(role(`<input type="hidden" />`)).toBe("")
    expect(role(`<div role="menuitemradio">x</div>`)).toBe("menuitemradio")
    expect(role(`<div>plain</div>`)).toBe("")
    const box = first(`<div>Archive</div>`) as HTMLElement
    box.onclick = () => {}
    expect(window.__controls!.roleOf(box)).toBe("clickable")
    box.onclick = null
    expect(window.__controls!.roleOf(box)).toBe("")
  })

  // The app says "repository" where the boards were drawn with "project". The check reads the board as the app says it.
  test("a board's controls have the app's word in their names", async () => {
    const page = prepareBoard("Chat", { view: "new" }).page
    const dialog = page.match(/<div role="dialog" aria-label="Choose a project"[^>]*>/)![0]
    const field = page.match(/<input id="vx-project-search"[^>]*>/)![0]
    new Function(page.match(/<head>\n<script>([\s\S]*?)<\/script>/)![1]!)()
    document.body.innerHTML = `${dialog}${field}</div>`
    await new Promise((done) => setTimeout(done, 20))
    expect(window.__controls!.nameOf(document.querySelector('[role="dialog"]')!)).toBe("Choose a repository")
    expect(window.__controls!.nameOf(document.querySelector("input")!)).toBe("Search repositories")
  })
})

describe("all boards", () => {
  test("every board goes to exactly one machine, and the work is even", () => {
    const boards = [15, 11, 11, 11, 10, 9, 6, 5, 4, 4, 3, 1, 1, 1].map((states, index) => ({
      name: `B${index}`,
      states,
    }))
    const parts = splitBoards(boards, 4)
    expect(parts.flat().toSorted()).toEqual(boards.map((board) => board.name).toSorted())
    const loads = parts.map((part) =>
      part.reduce((sum, name) => sum + 4 + boards.find((board) => board.name === name)!.states, 0),
    )
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThan(6)
    expect(splitBoards(boards, 30).flat()).toHaveLength(boards.length)
  })

  test("the same fault in several states of a board is one line, on another board another one", () => {
    const report = (id: string): Report => ({
      id,
      app: 1,
      same: 1,
      disabled: 0,
      results: [],
      notes: [],
      better: [],
      problems: [{ problem: "dead", control: save, why: "nothing changed" }],
    })
    expect(
      joinProblems([report("More:default"), report("More:menu=help"), report("Chat:default")]).map(
        (item) => item.states,
      ),
    ).toEqual([["More:default", "More:menu=help"], ["Chat:default"]])
  })
})
