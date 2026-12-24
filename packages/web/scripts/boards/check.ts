import type { Page } from "@playwright/test"
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import type { Values } from "../../src/boards/types"
import { compileBoard } from "./compile"
import { readBoard } from "./source"
import { withStage, type Stage } from "./stage"

// Draws boards twice, once with the design canvas's own runtime and once compiled with ours, before any word of the
// board is changed, and compares the two.
//
//   bun scripts/boards/check.ts                          the picture and markup of every state in the list below
//   bun scripts/boards/check.ts Chat view=running        one state
//   bun scripts/boards/check.ts --controls [Board]       presses every button and types in every field in both
//   bun scripts/boards/check.ts --out /some/folder       also keeps what differs
//
// The canvas runtime is the canvas maker's code, so it is not in this repository. It is read from
// ~/.cache/vector-canvas-runtime/support.js, or from VECTOR_CANVAS_RUNTIME. The website's build does not need it.

const STATES: Record<string, Record<string, unknown[]>> = {
  Chat: { view: ["session", "running", "permission", "new"], sidebar: ["hidden", "rail"], pickers: ["inside"] },
  Plan: { state: ["ready", "drafting", "running", "done", "stopped", "empty"], edit: [true] },
  Changes: { view: ["list", "expanded", "reader", "empty"], mode: ["branch", "turn"] },
  "Browser-A": { state: ["empty", "idle", "driving", "control", "waiting"], steps: [false], tabs: [false] },
  "Vectorscope-Review": { state: ["done", "running", "posted"], filter: ["blocking"], menu: ["dismiss", "runs"] },
  AgentDashboard: { view: ["board", "list", "empty", "agent", "opening"], card: ["review"], picker: [true] },
  Commands: { state: ["menu", "palette", "firstrun", "running", "cloud"], mode: ["alongside"] },
  Brain: {
    tab: ["skills", "memory", "insights", "documents", "document", "backup", "chat", "consent"],
    guard: [true],
  },
  Research: { view: ["plan", "running", "report"] },
  Models: {
    view: ["picker", "search", "training", "manage", "sent"],
    account: ["free", "keys"],
    local: [true],
    limit: [true],
  },
}

const args = process.argv.slice(2)
const outAt = args.indexOf("--out")
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : undefined
const controlsAt = args.indexOf("--controls")
if (controlsAt >= 0) args.splice(controlsAt, 1)
const only = args.shift()
const chosen = Object.fromEntries(
  args.map((pair) => {
    const at = pair.indexOf("=")
    return [pair.slice(0, at), parse(pair.slice(at + 1))]
  }),
)

const runtime = process.env.VECTOR_CANVAS_RUNTIME ?? path.join(homedir(), ".cache/vector-canvas-runtime/support.js")
if (!existsSync(runtime)) throw new Error("The canvas runtime is not here. See the header of this file.")
if (out) await mkdir(out, { recursive: true })

const failed = await withStage(async (stage) => {
  stage.serve("support.js", await Bun.file(runtime).text(), "text/javascript")
  await stage.page.addInitScript({ content: `window.boardTools = (${tools})()` })
  const names = Object.keys(STATES).filter((name) => !only || name === only)
  const results = []
  for (const name of names) results.push(...(controlsAt >= 0 ? await controls(stage, name) : await states(stage, name)))
  return results.filter((same) => !same).length
})
if (failed) {
  console.error(`${failed} differ`)
  process.exit(1)
}

async function states(stage: Stage, name: string) {
  const source = await readBoard(name)
  const board = compileBoard(name, source)
  const list = args.length
    ? [chosen]
    : Object.entries(STATES[name]!).flatMap(([key, values]) => values.map((value): Values => ({ [key]: value })))
  const results = []
  for (const props of list) {
    const look = async () => {
      await stage.open(board, { props })
      const ours = await seen(stage)
      await original(stage, source, props)
      const theirs = await seen(stage)
      const pixels = await stage.page.evaluate(different, [ours.picture, theirs.picture])
      return { ours, theirs, pixels, same: pixels.count >= 0 && pixels.count <= 2 && pixels.most <= 1 }
    }
    // Chrome sometimes draws a see-through layer's text a fraction of a pixel off, on either side. A second look is
    // drawn again from nothing.
    let found = await look()
    for (let again = 0; again < 2 && !found.same; again++) found = await look()
    const { ours, theirs, pixels } = found
    const size = JSON.stringify(ours.rect) === JSON.stringify(theirs.rect)
    const markup = ours.markup === theirs.markup
    const same = found.same && size && markup
    results.push(same)
    const label = `${name} ${Object.entries(props)
      .map(([key, value]) => `${key}=${value}`)
      .join(" ")}`
    console.log(
      `${same ? "same   " : "DIFFERS"} ${label}  ${ours.rect.width}x${ours.rect.height}  ` +
        `pixels ${pixels.count}${pixels.count ? ` (by ${pixels.most} of 255)` : ""}  markup ${markup ? "same" : "differs"}`,
    )
    if (!same) await keepBoth(label, { png: [ours.picture, theirs.picture], html: [ours.markup, theirs.markup] })
  }
  return results
}

/** Presses every button, and types in every field, of the board's first picture in both and compares what follows. */
async function controls(stage: Stage, name: string) {
  const source = await readBoard(name)
  const board = compileBoard(name, source)
  const open = {
    ours: async () => void (await stage.open(board)),
    theirs: () => original(stage, source, {}),
  }
  await open.ours()
  const list = await stage.page.evaluate(() => window.boardTools.controls())
  const results = []
  for (const control of list) {
    const after: string[] = []
    for (const side of ["ours", "theirs"] as const) {
      await open[side]()
      const at = await stage.page.evaluate((index) => window.boardTools.aim(index), control.index)
      if (at) await stage.page.mouse.click(at.x, at.y)
      if (control.field) {
        await stage.page.keyboard.type("/re")
        await stage.page.keyboard.press("ArrowDown")
      }
      await stage.page.mouse.move(0, 0)
      await stage.page.waitForTimeout(80)
      after.push(at ? await stage.page.evaluate(() => window.boardTools.markup()) : "covered")
    }
    const same = after[0] === after[1]
    results.push(same)
    if (same) continue
    console.log(`DIFFERS ${name} after ${control.field ? "typing in" : "pressing"} "${control.name}"`)
    await keepBoth(`${name} ${control.name}`, { html: after })
  }
  console.log(`${name}: ${results.filter(Boolean).length} of ${results.length} controls do the same`)
  return results
}

async function seen(stage: Stage) {
  await stage.page.evaluate(() => window.boardTools.afresh())
  const rect = await stage.page.evaluate(() => window.boardTools.rect())
  return {
    rect,
    picture: (await stage.shoot(rect)).toString("base64"),
    markup: await stage.page.evaluate(() => window.boardTools.markup()),
  }
}

async function original(stage: Stage, source: string, props: Values) {
  const page: Page = stage.page
  await page.goto(stage.serve("original.html", withTweaks(source, props), "text/html"))
  await page.waitForFunction(() => !!window.boardTools.window())
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(controlsAt >= 0 ? 60 : 400)
}

async function keepBoth(label: string, kinds: Record<string, string[]>) {
  if (!out) return
  const file = path.join(out, label.replace(/[^\w-]+/g, "_"))
  for (const [kind, [ours, theirs]] of Object.entries(kinds)) {
    const data = (text: string) => (kind === "png" ? Buffer.from(text, "base64") : text.replaceAll("><", ">\n<"))
    await writeFile(`${file}.ours.${kind}`, data(ours!))
    await writeFile(`${file}.original.${kind}`, data(theirs!))
  }
}

declare global {
  interface Window {
    boardTools: ReturnType<typeof tools>
  }
}

/** Runs in the page, for either runtime. */
function tools() {
  const root = () => window.mounted?.root ?? document
  const all = <T extends HTMLElement>(selector: string) => Array.from(root().querySelectorAll<T>(selector))
  const appWindow = () =>
    all("div").find((item) => item.style.zIndex === "1" && item.style.maxWidth && item.style.minHeight)
  const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  const FIELDS = "input:not([type=checkbox]):not([type=radio]),textarea"

  // What the two runtimes put there for themselves.
  const OWN = /^(?:data-(?:dc.*|scrolls|window|om.*)|hint-.*|tabindex|value|checked)$/
  const line = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replaceAll("<", "&lt;")
    if (!(node instanceof Element)) return ""
    // A text box's own text is its first value, which only one of the two writes down. `value` is what it shows.
    const inside = node.localName === "textarea" ? "" : Array.from(node.childNodes, line).join("")
    if (node.className === "sc-interp") return inside
    const attributes = Array.from(node.attributes)
      // The canvas's runtime loses an attribute that both starts and ends with a lookup, as one <article>'s name does.
      .filter((item) => !(node.localName === "article" && item.name === "aria-label"))
      .filter(
        (item) => !OWN.test(item.name) && !(node.localName === "a" && /^(?:href|target|rel|role)$/.test(item.name)),
      )
      .map((item) => ` ${item.name}="${item.value}"`)
      .toSorted()
    if ("value" in node && node.localName !== "button" && node.localName !== "li")
      attributes.push(` value="${node.value}"`)
    if ("checked" in node) attributes.push(` checked="${node.checked}"`)
    return `<${node.localName}${attributes.join("")}>${inside}</${node.localName}>`
  }

  const reach = (index: number) => all(`button,a,${FIELDS},input`)[index]!
  const visible = (item: HTMLElement) => {
    const box = item.getBoundingClientRect()
    if (box.width < 2 || box.height < 2 || (item as HTMLButtonElement).disabled) return
    const at = { x: box.x + Math.min(box.width / 2, 40), y: box.y + box.height / 2 }
    const hit = root().elementFromPoint(at.x, at.y)
    return hit && (item === hit || item.contains(hit)) ? at : undefined
  }
  return {
    window: appWindow,
    rect() {
      const box = appWindow()!.getBoundingClientRect()
      return {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      }
    },
    markup: () => line(appWindow()!.parentElement!),
    controls: () =>
      all(`button,a,${FIELDS},input`).flatMap((item, index) =>
        visible(item)
          ? [
              {
                index,
                field: item.matches(FIELDS),
                name: (item.getAttribute("aria-label") || item.title || item.innerText || item.localName).slice(0, 60),
              },
            ]
          : [],
      ),
    aim: (index: number) => visible(reach(index)),
    /**
     * Draws the window again from nothing. Chrome keeps the sub-pixel place a layer had when it was first drawn, so the
     * same layout can come out with its text a fraction of a pixel apart, depending on how the page loaded.
     */
    async afresh() {
      // As it is once a person has pressed inside: the areas that scroll do scroll.
      window.mounted?.root.host.setAttribute("data-hands", "")
      const found = appWindow()!
      const scrolled = Array.from(found.querySelectorAll("*")).flatMap((item) =>
        item.scrollTop ? [{ item, top: item.scrollTop }] : [],
      )
      found.style.display = "none"
      await frames()
      found.style.display = "flex"
      for (const entry of scrolled) entry.item.scrollTop = entry.top
      await frames()
    },
  }
}

/** Runs in the page: how many pixels of two PNGs differ, and by how much at most. */
async function different(pictures: string[]) {
  const [a, b] = await Promise.all(
    pictures.map(async (data) => {
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type: "image/png" }),
      )
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const context = canvas.getContext("2d")!
      context.drawImage(bitmap, 0, 0)
      return context.getImageData(0, 0, bitmap.width, bitmap.height)
    }),
  )
  if (a!.width !== b!.width || a!.height !== b!.height) return { count: -1, most: 255 }
  let count = 0
  let most = 0
  for (let index = 0; index < a!.data.length; index += 4) {
    const off = Math.max(
      Math.abs(a!.data[index]! - b!.data[index]!),
      Math.abs(a!.data[index + 1]! - b!.data[index + 1]!),
      Math.abs(a!.data[index + 2]! - b!.data[index + 2]!),
    )
    if (off) count++
    most = Math.max(most, off)
  }
  return { count, most }
}

/** The board's own page with other tweak values. */
function withTweaks(source: string, props: Values) {
  const found = source.match(/data-props='([^']*)'/)!
  const declared = JSON.parse(found[1]!.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&"))
  for (const [key, value] of Object.entries(props)) {
    if (!declared[key]) throw new Error(`no tweak "${key}" (there are ${Object.keys(declared).join(", ")})`)
    declared[key].default = value
  }
  const text = JSON.stringify(declared).replaceAll("&", "&amp;").replaceAll("'", "&#39;")
  return source.replace(found[0], () => `data-props='${text}'`)
}

function parse(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}
