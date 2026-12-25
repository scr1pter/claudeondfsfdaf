// Plays the Vector Signature boards: presses every control on them and records every screen that opens.
//
//   bun e2e/tools/board-play.ts --out <folder> [Board ...] [--jobs 2] [--again] [--no-pictures]
//   bun e2e/tools/board-play.ts --out <folder> --list <file.md>        (only writes the list again)
//
// The boards (docs/vector/design/signature/canvas/*.dc.html) are small programs. signature-states/<Board>.ts compares
// them in the states their tweaks offer; most of what a person can open is behind their buttons. This tool starts each
// board in every value of every tweak that changes what is shown, and from there uses every control it can reach, then
// every control of each screen that opened, until nothing new comes up.
//
// It writes, outside the repository:
//   <out>/<Board>.json         every screen: the tweaks, the presses that lead to it, its words, its picture, and the
//                              signature-states state that already compares it, if one does; every control, with what
//                              it opened or that it does nothing; every handler of the board that never ran
//   <out>/<Board>/<nr>.png     one picture per screen, the window only
//   <out>/play.json            all boards together
// and with --list the readable list for docs/vector/design/signature/build/board-screens.md.
//
// How it plays
// - Playing happens inside the page (board-play-page.ts). The board's live component is reached through React; its state
//   is copied before a press and put back after it, so a press costs milliseconds and not a page load.
// - Every screen found that way is then opened a second time with a real mouse and keyboard, from the start and on another
//   page, for its picture and as the proof that a person gets there. One that comes out different is tried once more on
//   a page of its own, and marked if it still is (`replay`).
// - The boards' clocks stand still. Where one is set (a server that starts, a dictation), "wait" is a press of its own
//   and lets one step of time pass.
//
// What counts as a screen
// - The words and boxes of the window, not its colours, the pointer, or how far something is scrolled. A press that
//   only moves a highlight opens no new screen.
// - A screen is recorded when it shows words or a part of the board that no screen of that board has shown before, or
//   when it is the first of its kind: the first time this control changes this part of the board's state. Further ones
//   of that kind (another option of the same menu, another row of the same list) are counted on the first (`more`).
//   So two switches that have nothing to do with each other are not multiplied.
// - What a counted look-alike leads to is still tried: every control of it once, and what is new is recorded.
// - The sidebar and the header are on every board. They are played in full on Chat and More; elsewhere each of their
//   controls is used once, and recorded only when it shows words that neither Chat nor More have.
//
// It needs the real canvas runtime (see board-shot.ts); the stand-in does not mark which element came from where.
// PW_CHANNEL chooses the browser as in board-shot.ts.

import { chromium, type Browser, type Page } from "@playwright/test"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import {
  holdTimers,
  installPlayer,
  type Found,
  type Known,
  type Played,
  type Press,
  type Used,
} from "./board-play-page"
import { dockStage, keepPaneBeside, pinPane, pinSidebar, prepareBoard, runtimePath, WINDOW } from "./board-shot"
import { expandStates, loadBoardStates, stateId } from "./signature-states/types"

const repo = resolve(import.meta.dir, "../../../..")
const canvas = join(repo, "docs/vector/design/signature/canvas")

type Props = Record<string, string>
type Handler = { tpl: string; event: string; does: string; name: string; inside: string[] }

export type Screen = {
  id: string
  /** The tweak values that differ from the board's own defaults. */
  props: Props
  presses: (Press & { says: string })[]
  picture?: string
  /** Its words and boxes as one number: equal for equal screens. */
  sig: string
  words: string[]
  /** Words on the desktop beside or over the window. */
  over?: string[]
  /** Words it shows that the screen before it did not. */
  added: string[]
  /** Words the screen before showed and this one does not (the first twelve). */
  gone: string[]
  why: Found["why"]
  /** Further presses of the same kind that opened nothing of their own. */
  more: Found["more"]
  /** The state of signature-states/<Board>.ts with the same words and boxes. */
  compared?: string
  /** The tweak values that draw the same screen, for a screen that presses open too. */
  tweaks?: string
  /** What the replay with a real mouse on a fresh page showed: the same, or what was off. */
  replay: string
  /** Pixels of what opened that the window cuts off. */
  cut?: number
}

export type BoardPlay = {
  board: string
  screens: Screen[]
  controls: Used[]
  dead: Used[]
  /** Controls that were drawn but always turned off, or always had something lying over them. */
  unreached: Used[]
  never: (Handler & { why: string })[]
  handlers: { all: number; ran: number }
  starts: { props: Props; compared?: string; same?: string }[]
  counts: Played["count"]
  timers: string[]
  errors: string[]
  cut: string[]
  /** States that drew something else when they were put back, of `counts.putBack` tried. */
  off: string[]
  seconds: number
  /** Every word seen, numbers written as #, for the boards played after this one. */
  words: string[]
}

/** Tweaks that change no screen (PLAN.md section 8): the glass and the accent, and the looks the owner left out. */
const LOOKS = new Set(["glass", "accent"])
const LEFT_OUT: Record<string, string> = { pickers: "inside", attach: "right", active: "neutral" }
/** Settings opens as its own full screen, without the sidebar. */
const FIXED: Props = { shell: "takeover" }

const boards = () =>
  readdirSync(canvas)
    .filter((name) => name.endsWith(".dc.html"))
    .map((name) => name.replace(".dc.html", ""))
    .sort()

const tweaksOf = (board: string) => {
  const text = readFileSync(join(canvas, `${board}.dc.html`), "utf8").match(/data-props='([^']*)'/)![1]!
  const props = JSON.parse(text.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")) as Record<
    string,
    { default?: unknown; options?: unknown[]; editor?: string; type?: string }
  >
  return Object.entries(props)
    .filter(([name]) => !name.startsWith("$") && !LOOKS.has(name))
    .map(([name, item]) => ({
      name,
      default: String(item.default),
      values: ((item.editor ?? item.type) === "boolean" ? ["true", "false"] : (item.options ?? []).map(String)).filter(
        (value) => LEFT_OUT[name] !== value && (!FIXED[name] || FIXED[name] === value),
      ),
    }))
}

const quote = (text: string) => `"${text}"`
const says = (press: Press) => {
  const where = press.where && press.where !== press.name ? ` (${press.where})` : ""
  if (press.do === "wait") return `wait ${(Number(press.value) / 1000).toFixed(1).replace(".0", "")} s`
  if (press.do === "fill") return `fill in every field${where}`
  if (press.do === "type")
    return press.value
      ? `type ${quote(press.value)} in ${quote(press.name)}${where}`
      : `empty ${quote(press.name)}${where}`
  if (press.do === "key") return `key ${press.value} on ${quote(press.name)}${where}`
  if (press.do === "scroll") return `scroll ${quote(press.name)} to its end`
  if (press.do === "drag") {
    const [x, y] = press.value!.split(",").map(Number) as [number, number]
    return `drag ${quote(press.name)} ${x < 0 ? "left" : x > 0 ? "right" : y < 0 ? "up" : "down"}`
  }
  return `${press.hover ? "point at the row, press" : "press"} ${quote(press.name)}${where}${press.keyboard ? " with the keyboard" : ""}`
}

type Api = {
  see(): { sig: string; look: string; words: string[]; parts: string[] }
  seed(known: Known): void
  begin(): void
  start(): { sig: string; twin?: string }
  run(ms: number): Promise<Played["count"] & { found: number }>
  /** Tries to use these handlers ("tpl:event"), which never ran; says how much there is to explore after it. */
  hunt(missing: string[]): Promise<number>
  result(): Played
  path(id: string): Press[]
  point(ref: { tpl: string; at: number }): { x: number; y: number } | null
  around(ref: { tpl: string; at: number }): { x: number; y: number } | null
  focus(ref: { tpl: string; at: number }): boolean
  bottom(ref: { tpl: string; at: number }): boolean
  unfocus(): void
  rest(): void
  back(): void
  parts(): string[]
  show(before: string[]): number
  template(): Handler[]
}
declare global {
  // eslint-disable-next-line no-var
  var __play: Api
  // eslint-disable-next-line no-var
  var __playTimers: { run(): number }
}

const STILL =
  "*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}"

/** The Sidebar board is a sheet of sidebars without a window: there the whole sheet is played. */
const frameOf = (board: string) =>
  board === "Sidebar" ? 'div[style*="width: 1440px"][style*="height: 1000px"]' : WINDOW

async function open(
  tab: Page,
  url: string,
  board: string,
  size: { width: number; height: number },
  shared: string[] | null,
  budget: number,
) {
  await tab.setViewportSize(size)
  await tab.goto(url)
  const window = tab.locator(frameOf(board)).first()
  await window.waitFor()
  await tab.evaluate(() => document.fonts.ready)
  await tab.addStyleTag({ content: STILL })
  const wanted = await window.evaluate(
    (node) => parseFloat((node as HTMLElement).style.maxWidth) || node.clientWidth * 0.94,
  )
  // As in shootBoards: the canvas is widened until the window reaches its own max-width, on whole pixels.
  const width = Math.ceil(wanted / 0.94) + 2 + ((Math.ceil(wanted / 0.94) + 2 - wanted) % 2 !== 0 ? 1 : 0)
  if (width > size.width) await tab.setViewportSize({ width, height: size.height })
  await tab.evaluate(installPlayer, {
    window: frameOf(board),
    shared,
    budget,
    stage: [keepPaneBeside.toString(), dockStage.toString()],
  })
}

/** Asked again before each picture: a board may open its window smaller (Vector Hands at work) and make it larger later. */
async function windowBox(tab: Page, board: string) {
  const box = await tab.locator(frameOf(board)).first().boundingBox()
  if (!box) throw new Error(`${board} has no window box`)
  return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) }
}

/** One press, by a real mouse and keyboard. Says what went wrong, if anything did. */
async function press(tab: Page, step: Press): Promise<string> {
  const ref = { tpl: step.tpl, at: step.at }
  const settle = async () => {
    await tab.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    await tab.evaluate(() => globalThis.__play.unfocus())
  }
  const type = async (field: { tpl: string; at: number }, text: string) => {
    const at = await tab.evaluate((ref) => globalThis.__play.point(ref), field)
    if (!at) return `the field ${step.name} could not be reached`
    await tab.mouse.click(at.x, at.y)
    await tab.evaluate((ref) => globalThis.__play.focus(ref), field)
    await tab.keyboard.press("Control+a")
    // In one go, as pasting does: a field that adds a chip with every change would make one of each letter.
    if (text) await tab.keyboard.insertText(text)
    if (!text) await tab.keyboard.press("Delete")
    return ""
  }
  if (step.do === "wait") {
    await tab.evaluate(() => globalThis.__playTimers.run())
    await settle()
    return ""
  }
  if (step.do === "fill") {
    for (const field of step.fields!) {
      const wrong = await type(field, field.value)
      if (wrong) return wrong
    }
    await settle()
    return ""
  }
  if (step.do === "type") {
    const wrong = await type(ref, step.value ?? "")
    await settle()
    return wrong
  }
  if (step.do === "key") {
    if (!(await tab.evaluate((ref) => globalThis.__play.focus(ref), ref))) return `${step.name} was not there`
    await tab.keyboard.press(step.value!)
    await settle()
    return ""
  }
  if (step.do === "scroll") {
    if (!(await tab.evaluate((ref) => globalThis.__play.bottom(ref), ref))) return `${step.name} was not there`
    await settle()
    return ""
  }
  if (step.keyboard) {
    if (!(await tab.evaluate((ref) => globalThis.__play.focus(ref), ref))) return `${step.name} was not there`
    await tab.keyboard.press("Enter")
    await settle()
    return ""
  }
  if (step.hover) {
    const near = await tab.evaluate((ref) => globalThis.__play.around(ref), ref)
    if (near) await tab.mouse.move(near.x, near.y)
  }
  const at = await tab.evaluate((ref) => globalThis.__play.point(ref), ref)
  if (!at) return `${step.name} could not be reached`
  await tab.mouse.move(at.x, at.y)
  await tab.mouse.down()
  if (step.do === "drag") {
    const [x, y] = step.value!.split(",").map(Number) as [number, number]
    await tab.mouse.move(at.x + x / 2, at.y + y / 2)
    await tab.mouse.move(at.x + x, at.y + y)
  }
  await tab.mouse.up()
  await settle()
  return ""
}

async function playBoard(
  browser: Browser,
  board: string,
  out: string,
  shared: string[] | null,
  pictures: boolean,
  log: (text: string) => void,
): Promise<BoardPlay> {
  const since = performance.now()
  const folder = join(out, board)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  const tweaks = tweaksOf(board)
  const fixed = Object.fromEntries(tweaks.flatMap((item) => (FIXED[item.name] ? [[item.name, FIXED[item.name]!]] : [])))
  const defaults = Object.fromEntries(tweaks.map((item) => [item.name, item.default]))
  const file = join(import.meta.dir, "signature-states", `${board}.ts`)
  const states = existsSync(file) ? expandStates(await loadBoardStates(board)).map((state) => state.props) : []

  const pages = new Map<string, string>()
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path.endsWith("/support.js"))
        return new Response(Bun.file(runtimePath()), { headers: { "content-type": "text/javascript" } })
      const page = pages.get(path)
      if (page) return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
      return new Response("not found", { status: 404 })
    },
  })
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1000 },
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-US",
  })
  await context.route(
    (url) => url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  )
  await context.addInitScript(holdTimers)
  // The machine may be busy with other work.
  context.setDefaultTimeout(180_000)
  const tab = await context.newPage()
  const crashes: string[] = []
  tab.on("pageerror", (error) => crashes.push(String(error)))
  const load = async (props: Props, budget = 0) => {
    const item = prepareBoard(board, props)
    const path = `/${encodeURIComponent(stateId(board, props))}/${board}.dc.html`
    pages.set(path, item.page)
    return open(
      tab,
      `http://127.0.0.1:${server.port}${path}`,
      board,
      { width: item.width, height: item.height },
      shared,
      budget,
    )
  }
  /** Defaults left out, and the settings' own full screen put in. */
  const tidy = (props: Props) =>
    Object.fromEntries(
      Object.entries({ ...props, ...fixed }).filter(
        ([name, value]) => name in defaults && defaults[name] !== value && LEFT_OUT[name] !== value,
      ),
    )
  const nameOf = (props: Props) => stateId(board, props).slice(board.length + 1)

  try {
    // The starts: what signature-states compares, then every value of every tweak alone. A value that shows nothing by
    // itself (it matters only next to another tweak's value) is tried next to those.
    const starts = new Map<string, Props>()
    const add = (props: Props) => void (starts.has(nameOf(props)) || starts.set(nameOf(props), props))
    states.forEach((props) => add(tidy(props)))
    add(tidy({}))
    const sigs = new Map<string, string>()
    const sigOf = async (props: Props) => {
      const name = nameOf(props)
      if (!sigs.has(name)) {
        await load(props)
        const shot = await tab.evaluate(() => globalThis.__play.see())
        sigs.set(name, `${shot.sig}/${shot.look}`)
      }
      return sigs.get(name)!
    }
    const compared = new Map<string, string>()
    for (const props of states) {
      const sig = (await sigOf(tidy(props))).split("/")[0]!
      if (!compared.has(sig)) compared.set(sig, nameOf(props))
    }
    const plain = await sigOf(tidy({}))
    for (const tweak of tweaks)
      for (const value of tweak.values) {
        if (value === tweak.default) continue
        const alone = tidy({ [tweak.name]: value })
        if ((await sigOf(alone)) !== plain) {
          add(alone)
          continue
        }
        for (const other of tweaks) {
          if (other.name === tweak.name) continue
          for (const next of other.values) {
            if (next === other.default) continue
            const pair = tidy({ [tweak.name]: value, [other.name]: next })
            if ((await sigOf(pair)) !== (await sigOf(tidy({ [other.name]: next })))) add(pair)
          }
        }
      }
    log(`${board}: ${starts.size} starts, ${compared.size} compared already`)

    let known: Known | undefined
    const screens: Screen[] = []
    const used = new Map<string, Used>()
    const ran = new Set<string>()
    const drawn = new Set<string>()
    const timers = new Set<string>()
    const errors = new Set<string>()
    const cut = new Set<string>()
    const counts = {
      nodes: 0,
      presses: 0,
      same: 0,
      look: 0,
      family: 0,
      frame: 0,
      queue: 0,
      probes: 0,
      putBack: 0,
      putBackOff: 0,
    }
    const off = new Set<string>()
    const begun: BoardPlay["starts"] = []
    const tweakSigs = new Map<string, string>()
    let handlers: Handler[] = []
    let budget = Number(process.env.PLAY_BUDGET ?? 4000)
    for (const props of starts.values()) {
      await load(props, budget)
      if (!handlers.length) handlers = await tab.evaluate(() => globalThis.__play.template())
      if (known) await tab.evaluate((from) => globalThis.__play.seed(from), known)
      const first = await tab.evaluate(() => globalThis.__play.start())
      if (!tweakSigs.has(first.sig)) tweakSigs.set(first.sig, nameOf(props))
      begun.push({ props, compared: compared.get(first.sig), same: first.twin })
      const explore = async () => {
        for (;;) {
          const now = await tab.evaluate(() => globalThis.__play.run(20_000))
          if (!now.queue) return
          log(`${board} ${nameOf(props)}: ${now.found} screens, ${now.presses} presses, ${now.queue} to go`)
        }
      }
      await explore()
      for (const _ of [1, 2, 3]) {
        const missing = handlers.map((item) => `${item.tpl}:${item.event}`).filter((key) => !ran.has(key))
        if (!missing.length || !(await tab.evaluate((keys) => globalThis.__play.hunt(keys), missing))) break
        await explore()
      }
      const played = await tab.evaluate(() => globalThis.__play.result())
      const paths = await tab.evaluate(
        (ids) => ids.map((id) => globalThis.__play.path(id)),
        played.found.map((item) => item.id),
      )
      budget -= played.count.probes
      const names = new Map(
        played.found.map((item, index) => [item.id, String(screens.length + index + 1).padStart(3, "0")]),
      )
      known = { ...played.known, sigs: played.known.sigs.map(([sig, id]) => [sig, names.get(id) ?? id]) }
      // The page the player has used is left; the replays begin on a fresh one.
      const fresh = async () => {
        await load(props)
        await tab.evaluate(() => globalThis.__play.start())
      }
      if (pictures && played.found.length) await fresh()
      for (const [index, item] of played.found.entries()) {
        const steps = paths[index]!
        const id = names.get(item.id)!
        const screen: Screen = {
          id,
          props,
          presses: steps.map((step) => ({ ...step, says: says(step) })),
          sig: item.sig,
          words: item.words,
          over: item.over.length ? item.over : undefined,
          added: item.added,
          gone: item.gone,
          why: item.why,
          more: item.more,
          compared: compared.get(item.sig),
          replay: "same",
        }
        if (pictures) {
          let before: string[] = []
          const replay = async () => {
            await tab.mouse.move(0, 0)
            await tab.evaluate(() => globalThis.__play.begin())
            for (const [at, step] of steps.entries()) {
              if (at === steps.length - 1) before = await tab.evaluate(() => globalThis.__play.parts())
              const wrong = await press(tab, step)
              if (wrong) return wrong
            }
            await tab.mouse.move(0, 0)
            await tab.evaluate(() => globalThis.__play.rest())
            const shot = await tab.evaluate(() => globalThis.__play.see())
            if (shot.sig === item.sig) return "same"
            const gone = item.words.filter((word) => !shot.words.includes(word)).map((word) => `-${word}`)
            const extra = shot.words.filter((word) => !item.words.includes(word)).map((word) => `+${word}`)
            return gone.length + extra.length
              ? `other words: ${[...gone, ...extra].slice(0, 6).join(" ")}`
              : "same words, boxes moved"
          }
          screen.replay = await replay()
          if (screen.replay !== "same") {
            await fresh()
            screen.replay = await replay()
          }
          await tab.evaluate(() => globalThis.__play.back())
          if (steps.length)
            screen.cut = (await tab.evaluate((parts) => globalThis.__play.show(parts), before)) || undefined
          await tab.evaluate(pinSidebar, frameOf(board))
          await tab.evaluate(pinPane, frameOf(board))
          screen.picture = join(folder, `${id}.png`)
          await tab.screenshot({ path: screen.picture, animations: "disabled", clip: await windowBox(tab, board) })
        }
        screens.push(screen)
      }
      for (const item of played.used) {
        const line = used.get(item.key)
        const opens = item.opens.map((id) => names.get(id) ?? id)
        if (!line) {
          used.set(item.key, { ...item, opens })
          continue
        }
        const had = line.presses
        line.presses += item.presses
        line.changed += item.changed
        line.closes &&= item.closes
        line.opens = [...line.opens, ...opens].slice(0, 6)
        if (item.presses || !had) line.note = line.changed ? "" : item.note || line.note
      }
      played.ran.forEach((item) => ran.add(item))
      played.drawn.forEach((item) => drawn.add(item))
      played.timers.forEach((item) => timers.add(item))
      played.errors.forEach((item) => errors.add(item))
      played.cut.forEach((item) => cut.add(item))
      played.off.forEach((item) => off.add(item))
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] += played.count[key]
      log(
        `${board} ${nameOf(props)}: ${played.found.length} screens (${screens.length} in all), ${played.count.presses} presses, ${Math.round((performance.now() - since) / 1000)} s`,
      )
    }
    crashes.forEach((item) => errors.add(item))
    const controls = Array.from(used.values()).filter((item) => item.presses > 0 && item.event !== "onScroll")
    // Dead is what never did anything. A control that moves something the board does not draw counts as dead only when
    // its neighbours of the same kind do no better: a row can be about something that is open already.
    const alive = new Set(
      controls.filter((item) => item.changed && item.event !== "none").map((item) => `${item.tpl}:${item.event}`),
    )
    const label = (step: Press) => (step.do === "click" ? step.name : `${step.do} ${step.value ?? ""}`.trim())
    const told = new Set(
      screens.flatMap((screen) => screen.presses.slice(-1).map((step) => `${step.tpl}:${label(step)}`)),
    )
    return {
      board,
      screens: screens.map((screen) => ({
        ...screen,
        tweaks: screen.presses.length ? tweakSigs.get(screen.sig) : undefined,
        more: screen.more.filter((name) => !told.has(`${screen.presses.at(-1)?.tpl}:${name}`)),
      })),
      controls,
      dead: controls.filter(
        (item) => !item.changed && (item.note === "nothing happens" || !alive.has(`${item.tpl}:${item.event}`)),
      ),
      unreached: Array.from(used.values()).filter((item) => !item.presses),
      never: handlers
        .filter((item) => !ran.has(`${item.tpl}:${item.event}`))
        .map((item) => ({ ...item, why: why(item, drawn, used) })),
      handlers: { all: handlers.length, ran: handlers.filter((item) => ran.has(`${item.tpl}:${item.event}`)).length },
      starts: begun,
      counts,
      timers: Array.from(timers),
      errors: Array.from(errors),
      cut: Array.from(cut),
      off: Array.from(off),
      seconds: Math.round((performance.now() - since) / 1000),
      words: known?.words ?? [],
    }
  } finally {
    await context.close()
    server.stop(true)
  }
}

function why(item: Handler, drawn: Set<string>, used: Map<string, Used>) {
  if (item.event === "onPointerCancel") return "only the system sends it"
  if (item.event === "onScroll" && drawn.has(item.tpl)) return "what is in it always fits, so it never scrolls"
  if (!drawn.has(item.tpl))
    return `never drawn: needs ${item.inside.slice(0, 2).join(", in ") || "its part of the board"}`
  const line = Array.from(used.values()).find((one) => one.tpl === item.tpl)
  if (line?.note === "turned off") return "drawn, always turned off"
  if (line?.note === "covered") return "drawn, always covered"
  return "drawn only where two switches that have nothing to do with each other are both on"
}

async function main(argv: string[]) {
  const value = (flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined)
  const taking = ["--out", "--jobs", "--list"]
  const named = argv.filter((item, index) => !item.startsWith("--") && !taking.includes(argv[index - 1] ?? ""))
  const out = value("--out")
  if (!out)
    throw new Error(
      "usage: bun e2e/tools/board-play.ts --out <folder> [Board ...] [--jobs 2] [--again] [--no-pictures] [--list file.md]",
    )
  if (!relative(repo, resolve(out)).startsWith("..")) throw new Error(`write outside the repository: ${out}`)
  const unknown = named.filter((board) => !boards().includes(board))
  if (unknown.length) throw new Error(`no such board: ${unknown.join(", ")}`)
  mkdirSync(out, { recursive: true })
  const stored = (board: string) => join(out, `${board}.json`)
  const read = (board: string) => JSON.parse(readFileSync(stored(board), "utf8")) as BoardPlay
  const list = value("--list")
  if (!list || named.length) {
    const wanted = (named.length ? named : boards()).filter(
      (board) => argv.includes("--again") || !existsSync(stored(board)),
    )
    // Chat and More show the sidebar and the header in full: they go first, and the others skip what those have.
    const frame = ["Chat", "More"]
    // The board needs no full browser: `chromium` takes whichever one Playwright has.
    const channel = process.env.PW_CHANNEL ?? "chrome"
    const browser = await chromium.launch({ ...(channel === "chromium" ? {} : { channel }), headless: true })
    try {
      for (const group of [frame, boards().filter((board) => !frame.includes(board))]) {
        const queue = wanted.filter((board) => group.includes(board))
        const shared =
          group === frame || !frame.every((board) => existsSync(stored(board)))
            ? null
            : frame.flatMap((board) => read(board).words)
        const work = async () => {
          for (let board = queue.shift(); board; board = queue.shift()) {
            const played = await playBoard(
              browser,
              board,
              resolve(out),
              shared,
              !argv.includes("--no-pictures"),
              (text) => console.log(text),
            ).catch((error) => {
              console.error(`== ${board} was not played to its end: ${error}`)
              process.exitCode = 1
            })
            if (!played) continue
            writeFileSync(stored(board), JSON.stringify(played, null, 1))
            console.log(
              `== ${board}: ${played.screens.length} screens, ${played.controls.length} controls, ${played.dead.length} do nothing, ${played.never.length} of ${played.handlers.all} handlers never ran, ${played.seconds} s`,
            )
          }
        }
        await Promise.all(Array.from({ length: Number(value("--jobs") ?? 1) }, work))
      }
    } finally {
      await browser.close()
    }
  }
  const played = boards()
    .filter((board) => existsSync(stored(board)))
    .map(read)
  writeFileSync(
    join(out, "play.json"),
    JSON.stringify({ boards: played.map(({ words: _, ...item }) => item) }, null, 1),
  )
  // The list stays small enough to read: the more screens there are, the fewer words of each it tells.
  if (list)
    writeFileSync(
      list,
      [120, 100, 80, 60, 45, 30, 20]
        .map((length) => listOf(played, length))
        .find((text, at) => Buffer.byteLength(text) < 248_000 || at === 6)!,
    )
}

const cut = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text)

/** What a person reads first on a screen: the words that are new on it, or what is gone. */
function shows(screen: Screen, length: number) {
  const words = (list: string[]) => Array.from(new Set(list.filter((word) => /[a-z]{2}/i.test(word)))).join(" · ")
  if (!screen.presses.length)
    return cut(
      words(
        screen.words.slice(
          Math.max(
            screen.words.findIndex((word) => /settings$/i.test(word)),
            0,
          ),
        ),
      ),
      length,
    )
  const added = words(screen.added)
  if (added) return cut(added, length)
  if (screen.added.length) return cut(screen.added.join(" · "), length)
  const gone = words(screen.gone)
  if (gone) return cut(`no longer shows ${gone}`, length)
  return "the same words, drawn differently"
}

function listOf(played: BoardPlay[], length: number) {
  const sum = (count: (item: BoardPlay) => number) => played.reduce((total, item) => total + count(item), 0)
  const compared = (item: BoardPlay) => item.screens.filter((screen) => screen.compared).length
  const names = (items: { name: string; where: string }[]) => {
    const groups = Map.groupBy(items, (item) => item.where)
    return Array.from(
      groups,
      ([where, list]) =>
        `${where || "elsewhere"}: ${Array.from(new Set(list.map((item) => cut(item.name, 40)))).join(", ")}`,
    ).join("; ")
  }
  return `# Every screen of the boards

Written by \`packages/app/e2e/tools/board-play.ts\`, which plays the boards in \`docs/vector/design/signature/canvas\`: it
uses every control and records every screen that opens. Do not edit this file; run the tool again (its header says how).

- **A line is one screen.** Its number, how to open it, what it shows that the screen before it did not, and whether
  \`signature-states/<Board>.ts\` compares it with the app. "014, press X" means: open screen 014, then press X.
  \`view=running\` starts the board with that tweak; a line without one starts from the board as it opens.
- **"and 4 like it"** are further presses of the same kind (another row of the same list) that show nothing new.
- **Compared** means that a state of the states file has the same words and boxes. Everything else has never been
  compared: those are the screens to check the app for.
- After the screens of a board: what does nothing when pressed (a row that is open already is among them), what is only
  drawn, how many only lead back, and the handlers that were never used, with the reason.
- The sidebar and the header are listed in full under Chat and More, and elsewhere only where they show other words.
- Settings is played as its own full screen (\`shell=takeover\`), and the states files count as if they said so.

| Board | Screens | Compared | Not yet | Controls | Do nothing |
|---|---:|---:|---:|---:|---:|
${played.map((item) => `| ${item.board} | ${item.screens.length} | ${compared(item)} | ${item.screens.length - compared(item)} | ${item.controls.length} | ${item.dead.length} |`).join("\n")}
| **All** | ${sum((item) => item.screens.length)} | ${sum(compared)} | ${sum((item) => item.screens.length - compared(item))} | ${sum((item) => item.controls.length)} | ${sum((item) => item.dead.length)} |

${played.map(section).join("\n")}`

  function section(item: BoardPlay) {
    const paths = new Map(
      item.screens.map((screen) => [
        JSON.stringify([screen.props, screen.presses.map((step) => step.says)]),
        screen.id,
      ]),
    )
    const line = (screen: Screen) => {
      const steps = screen.presses.map((step) => step.says)
      const from = steps
        .map((_, at) => steps.length - 1 - at)
        .flatMap((length) =>
          length ? [{ length, id: paths.get(JSON.stringify([screen.props, steps.slice(0, length)])) }] : [],
        )
        .find((one) => one.id)
      const tweaks = Object.entries(screen.props)
        .map(([name, value]) => `${name}=${value}`)
        .join(", ")
      const how =
        [from ? from.id : tweaks ? `\`${tweaks}\`` : "", ...steps.slice(from?.length ?? 0).map((step) => cut(step, 72))]
          .filter(Boolean)
          .join(", ") || "as the board opens"
      const more = screen.more.length
        ? ` (and ${screen.more.length} like it: ${cut(screen.more.slice(0, 4).join(", "), 90)})`
        : ""
      const notes = [
        screen.compared ? `compared: ${screen.compared}` : "",
        !screen.compared && screen.tweaks ? `also ${screen.tweaks}` : "",
        screen.replay === "same" ? "" : `replay: ${cut(screen.replay, 60)}`,
      ].filter(Boolean)
      const over = screen.over ? `; over the window: ${cut(screen.over.join(" · "), 80)}` : ""
      return `- **${screen.id}** ${how}${more} — ${shows(screen, screen.presses.length ? length : length + 40)}${over}${notes.length ? ` [${notes.join("; ")}]` : ""}`
    }
    const silent = item.dead.filter((control) => control.event !== "none")
    const full = item.board === "Chat" || item.board === "More"
    const bare = item.dead.filter((control) => control.event === "none")
    const frame = full ? 0 : bare.filter((control) => control.frame).length
    const drawn = [
      ...bare.filter((control) => full || !control.frame),
      ...(frame ? [{ name: `${frame} controls`, where: "the sidebar and the header" }] : []),
    ]
    const closing = item.controls.filter(
      (control) =>
        control.closes &&
        control.changed &&
        !control.opens.length &&
        control.event === "onClick" &&
        !/close|cancel|dismiss|back|space around/i.test(control.name),
    )
    const reasons = Map.groupBy(item.never, (handler) => handler.why)
    return `## ${item.board}

${item.screens.length} screens, ${compared(item)} compared. ${item.controls.length} controls.

${item.screens.map(line).join("\n")}
${silent.length ? `\nDo nothing when pressed: ${names(silent)}.\n` : ""}${drawn.length ? `\nOnly drawn, nothing behind them on this board: ${names(drawn)}.\n` : ""}${item.unreached.length ? `\nTurned off or covered wherever they are drawn: ${names(item.unreached)}.\n` : ""}${closing.length ? `\n${closing.length} controls lead nowhere new, only back to the screen before (most just close their menu).\n` : ""}${item.never.length ? `\nNever used: ${Array.from(reasons, ([reason, list]) => `${list.map((handler) => cut(handler.name || handler.does, 40)).join(", ")} (${reason})`).join("; ")}.\n` : ""}${item.timers.length ? `\nClocks: ${item.timers.join("; ")}.\n` : ""}${item.cut.length ? `\nNot explored: ${item.cut.join("; ")}.\n` : ""}`
  }
}

if (import.meta.main) await main(process.argv.slice(2))
