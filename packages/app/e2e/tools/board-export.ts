// Exports every state of every Vector Signature board to a folder of pictures, so a builder with only git and an image
// viewer can see what to build.
//
//   bun e2e/tools/board-export.ts <out-dir> [--boards Chat,More] [--workers 8]
//
// <out-dir>/README.md is the gallery. Each board gets <Board>/README.md and, for each state, <state>.png (the window
// at device scale 1) and <state>.txt (the visible text in reading order). A state with content below the fold also
// gets <state>.full.png and <state>.full.txt, the same window made tall enough to show all of it. The published copy
// of the gallery lives on the branch `redesign-boards`.
//
// The states of a board are: the default; every other value of every enum and boolean tweak on its own; the pairs
// below; every value that draws nothing new on its own combined with whichever other tweak makes it show; and the
// menus and popovers below, which the board only draws after input. A state that draws the same picture as the
// default is listed, not stored. "Same" allows for the renderer's own jitter, which differs from run to run (see
// JITTER): the same text and, above and below the fold, no more than a few stray pixels that differ clearly. Colour
// and range tweaks (accent, glass) are canvas look controls and are not exported.
//
// The pictures are only the true design with the real canvas runtime and SF Pro (see board-shot.ts).

import { chromium, type Browser } from "@playwright/test"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { cpus, homedir } from "node:os"
import { join, resolve } from "node:path"
import { inflateSync } from "node:zlib"
import { shootBoards } from "./board-shot"
import { stateId, type Action } from "./signature-states/types"

const root = resolve(import.meta.dir, "../../../..")
const design = join(root, "docs/vector/design/signature")
const repository = "https://github.com/scr1pter/claudeondfsfdaf"
const SUPERSEDED = ["Main", "Sidebar"]
/**
 * How two renders of one state may differ: any pixel by up to JITTER levels of 255 (the blurred wallpaper), and a few
 * pixels (STRAY, the edge of an icon or a spinner) by more. The words must be the same.
 */
const JITTER = 8
const STRAY = 64

/** The build units of plan.md (sections 3 to 5) that build each board. */
const UNITS: Record<string, string> = {
  Chat: "U07 to U16 (the frame; U13 transcript)",
  Changes: "U18 (panel host: U15)",
  Tasks: "U19",
  "Browser-A": "U20",
  "Browser-B": "U21",
  "Browser-C": "U22",
  "Vectorscope-Home": "U27",
  "Vectorscope-Review": "U28",
  "Settings-General": "U17 (shell), U37, U42 (usage and agents)",
  "Settings-Models": "U38",
  "Settings-Account": "U38",
  Search: "U23",
  Connections: "U31",
  Automations: "U31",
  Plan: "U44",
  Artifacts: "U45",
  Simulator: "U46",
  Oncall: "U47",
  Commands: "U43",
  Walkthrough: "U48",
  More: "U08, U09 (menus), U36 (Getting started, feedback, notes, update)",
  AgentDashboard: "U25",
  Workflows: "U26",
  Models: "U24",
  Codium: "U32, U49 (watch and control)",
  Brain: "U29",
  Onboarding: "U30 (welcome stage: U14)",
  SessionTools: "U34 (views), U35 (overlays)",
  Research: "U33",
  "Settings-More": "U39, U40, U41",
}

/** Combinations the plan or the board index names, beyond the ones found by comparing pictures. */
const PAIRS: Record<string, Record<string, string>[]> = {
  Chat: ["running", "permission", "new"].flatMap((view) =>
    (
      [
        { sidebar: "hidden" },
        { sidebar: "rail" },
        { pickers: "inside" },
        { attach: "right" },
        { effort: "false" },
        { active: "neutral" },
        { founding: "true" },
      ] as Record<string, string>[]
    ).map((tweak) => ({ view, ...tweak })),
  ),
  Models: [{ view: "sent", local: "true" }],
  Search: [{ query: "empty", scope: "files" }],
}

type Open = { name: string; actions: Action[]; props?: Record<string, string> }
const click = (...selectors: string[]): Action[] => selectors.map((selector) => ({ do: "click", selector }))
const open = (name: string, selector: string, props?: Record<string, string>): Open => ({
  name,
  actions: click(selector),
  props,
})
const type = (name: string, selector: string, text: string): Open => ({
  name,
  actions: [{ do: "type", selector, text }],
})

/** Menus, popovers and toggles the plan and the board index name that no tweak draws. */
const OPEN: Record<string, Open[]> = {
  Chat: [
    open("account-menu", '[title="Account"]'),
    open("help-menu", '[title="Help"]'),
    open("live-strip-toggled", '[aria-label="Live"] button[aria-expanded]'),
    open("branch-popover", '[title="Switch branch"]'),
    open("session-menu", '[aria-label="More options"]'),
    open("tasks-pane", 'button[aria-pressed]:has(.vxs-tl:text-is("Tasks"))'),
    open("changes-panel", '[title^="Toggle review"]'),
    open("terminal-panel", '[title^="Toggle terminal"]'),
    open("host-menu", '[aria-label*="This Mac"][aria-haspopup="menu"]:not(nav *)'),
    open("project-menu", '[title^="Project ·"]'),
    open("mode-menu", '[aria-label^="Mode:"]'),
    open("effort-menu", '[aria-label^="Effort:"]'),
    open("speed-menu", '[aria-label^="Speed:"]'),
    type("slash-popover", "#vx-prompt", "/"),
    type("at-popover", "#vx-prompt", "@"),
    open("dictation", '[aria-label="Dictate prompt"]'),
    open("stop-menu", '[aria-label="Choose what to stop"]', { view: "running" }),
    open("new-branch-menu", '[title^="Branch · local"]', { view: "new" }),
    open("new-project-menu", '[title="Choose a project"]', { view: "new" }),
    open("live-popover", '[title^="Live  "]', { sidebar: "hidden" }),
    open("rail-live-popover", 'nav [title="Live"]', { sidebar: "rail" }),
  ],
  Changes: [
    open("changes-mode-menu", '[title="Choose which changes to show"]'),
    open("session-menu", '[aria-label="More options"]'),
    open("reader-more-menu", '[aria-label="More actions"]', { view: "reader" }),
  ],
  "Browser-A": [
    open("dev-servers-menu", '[aria-label="Dev servers"], [title="Dev servers"]'),
    open("browser-menu", '[aria-label="More"][aria-haspopup="menu"]:not(nav *)'),
    {
      name: "browsing-data-popover",
      actions: click(
        '[aria-label="More"][aria-haspopup="menu"]:not(nav *)',
        '[role="menuitem"]:has-text("Clear site data")',
      ),
    },
    open("element-picker", '[aria-label="Pick an element"]'),
    open("other-tab", '[role="tablist"] [role="tab"][aria-selected="false"]:not(nav *)'),
  ],
  "Browser-B": [open("browser-menu", '[aria-label="More"][aria-haspopup="menu"]:not(nav *)')],
  "Browser-C": [open("browser-menu", '[aria-label="More"][aria-haspopup="menu"]:not(nav *)')],
  Plan: [
    open("panels-menu", '[aria-label="Panels"]'),
    open("plan-options-menu", '[aria-label="Plan options"], [title="Plan options"]'),
  ],
  Artifacts: [open("panels-menu", '[aria-label="Panels"]')],
  Simulator: [
    open("panels-menu", '[aria-label="Panels"]'),
    open("simulator-menu", '[aria-label="More simulator options"]'),
  ],
  More: [open("panels-menu", '[aria-label="Panels"]')],
}

type Tweak = { values: string[]; default: string }
type Board = { name: string; title: string; tweaks: Record<string, Tweak>; about: string[] }
type Spec = { board: Board; id: string; props: Record<string, string>; actions: Action[] }
type Picture = { png: Buffer; text: string }
type Done = Spec & Picture & { errors: string[]; full?: Picture; docked: boolean }

/**
 * Tweaks that only mean something next to one owner, so that no other pairing is tried. A `state` on Settings-More
 * applies on the page its prefix names, and in the GitHub run dialog; next to any other dialog it only changes the
 * page hidden behind it.
 */
function belongs(board: string, key: string, value: string, owner: string, own: string) {
  if (board !== "Settings-More" || key !== "state") return true
  if (owner === "page") return value.startsWith(`${own}-`)
  return owner === "dialog" && value.startsWith("github-") && own.startsWith("github-")
}

const unescapeAttr = (value: string) =>
  value.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")

/** board-shot reads a value as JSON when it can, so an option that is a string like "1" has to be passed quoted. */
function argument(value: string, tweak: Tweak) {
  if (tweak.values.includes("true") || tweak.values.includes("false")) return value
  try {
    JSON.parse(value)
    return JSON.stringify(value)
  } catch {
    return value
  }
}

/** The board's `Is`, `Status` and `Deploy` notes from the board index. */
function aboutBoards() {
  const index = readFileSync(join(design, "build/maps/board-index.md"), "utf8")
  const out: Record<string, string[]> = {}
  for (const section of index.split(/^#### /m).slice(1)) {
    const name = section.match(/^([A-Za-z-]+)\.dc\.html/)?.[1]
    if (!name) continue
    const lines = section.split("\n###")[0]!.split("\n")
    out[name] = ["Is", "Size", "Tweaks", "Deploy", "Status"].flatMap((field) => {
      const line = lines.find((item) => item.startsWith(`- **${field}:**`) || item.includes(`**${field}:**`))
      if (!line) return []
      const at = line.indexOf(`**${field}:**`)
      // Several fields can share a line ("**Uses:** ... **Deploy:** ... **Status:** ...").
      const value = line
        .slice(at + field.length + 5)
        .split(/ \*\*[A-Z][a-z]+:\*\*/)[0]!
        .trim()
      return [`**${field}:** ${value}`]
    })
  }
  return out
}

function loadBoards(): Board[] {
  const canvas = JSON.parse(readFileSync(join(design, "canvas/canvas.json"), "utf8")) as {
    order: string[]
    boards: Record<string, { title: string }>
  }
  const about = aboutBoards()
  return canvas.order.flatMap((file) => {
    const name = file.replace(".dc.html", "")
    if (SUPERSEDED.includes(name)) return []
    const html = readFileSync(join(design, "canvas", file), "utf8")
    const props = JSON.parse(unescapeAttr(html.match(/data-props='([^']*)'/)![1]!)) as Record<
      string,
      { editor?: string; default?: unknown; options?: unknown[] }
    >
    const tweaks: Record<string, Tweak> = {}
    for (const [key, prop] of Object.entries(props)) {
      if (prop.editor === "boolean") tweaks[key] = { values: ["true", "false"], default: String(prop.default) }
      if (prop.editor === "enum") tweaks[key] = { values: prop.options!.map(String), default: String(prop.default) }
    }
    return [{ name, title: canvas.boards[file]!.title, tweaks, about: about[name] ?? [] }]
  })
}

function spec(board: Board, wanted: Record<string, string>, extra?: Open): Spec {
  const props = Object.fromEntries(
    Object.entries(wanted).filter(([key, value]) => {
      const tweak = board.tweaks[key]
      if (!tweak?.values.includes(value)) throw new Error(`${board.name} has no tweak value ${key}=${value}`)
      return tweak.default !== value
    }),
  )
  const base = stateId(board.name, props).slice(board.name.length + 1)
  const id = extra ? [...(base === "default" ? [] : [base]), `open-${extra.name}`].join(",") : base
  return { board, id, props, actions: extra?.actions ?? [] }
}

const shellWord = (word: string) => (/^[\w./=,-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

function propArguments(item: Spec) {
  return Object.entries(item.props).map(([key, value]) => `${key}=${argument(value, item.board.tweaks[key]!)}`)
}

function command(item: Done) {
  const steps = item.actions.flatMap((action) => {
    if (action.do === "type") return ["--type", action.selector, action.text]
    if (action.do === "press") return ["--press", action.key]
    if (action.do === "click") return ["--click", action.selector]
    throw new Error(`no command line form for ${action.do}`)
  })
  const dock = item.docked ? ["--dock"] : []
  return [
    "bun",
    "e2e/tools/board-shot.ts",
    item.board.name,
    "shot.png",
    ...propArguments(item),
    "--clip",
    "window",
    ...dock,
    ...steps,
  ]
    .map(shellWord)
    .join(" ")
}

/** The pixels of a screenshot: 8 bits a channel, RGB or RGBA, not interlaced, which is all Chrome writes. */
function pixels(png: Buffer) {
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const channels = png[25] === 6 ? 4 : 3
  if (png[24] !== 8 || ![2, 6].includes(png[25]!) || png[28] !== 0) throw new Error("unexpected PNG format")
  const data: Buffer[] = []
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  const out = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x
      const left = x >= channels ? out[at - channels]! : 0
      const up = y ? out[at - stride]! : 0
      const corner = y && x >= channels ? out[at - stride - channels]! : 0
      const guess = left + up - corner
      const [dl, du, dc] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
      const paeth = dl <= du && dl <= dc ? left : du <= dc ? up : corner
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter]!
      out[at] = (raw[y * (stride + 1) + 1 + x]! + predicted) & 255
    }
  }
  return { width, height, data: out }
}

function samePicture(a: Picture | undefined, b: Picture | undefined) {
  if (!a || !b) return a === b
  if (a.text !== b.text) return false
  if (a.png.equals(b.png)) return true
  const [one, two] = [pixels(a.png), pixels(b.png)]
  if (one.width !== two.width || one.height !== two.height || one.data.length !== two.data.length) return false
  const channels = one.data.length / (one.width * one.height)
  let stray = 0
  for (let at = 0; at < one.data.length && stray <= STRAY; at += channels)
    if (one.data.subarray(at, at + channels).some((value, index) => Math.abs(value - two.data[at + index]!) > JITTER))
      stray++
  return stray <= STRAY
}

const same = (a: Done, b: Done) => samePicture(a, b) && samePicture(a.full, b.full)

/** Renders the specs, several browsers at once. Each browser draws one board at a time. */
async function render(specs: Spec[], browsers: Browser[], scratch: string, problems: string[]) {
  const done: (Done | undefined)[] = specs.map(() => undefined)
  let next = 0
  await Promise.all(
    browsers.map(async (browser, worker) => {
      while (next < specs.length) {
        const index = next++
        const item = specs[index]!
        const out = join(scratch, `${worker}.png`)
        const props = Object.fromEntries(
          propArguments(item).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)]),
        )
        const shoot = async (tall: boolean) => {
          const [shot] = await shootBoards(
            [{ board: item.board.name, out, props, clip: "window", actions: item.actions, tall, dock: true }],
            browser,
          )
          return { shot: shot!, picture: { png: readFileSync(out), text: shot!.text ?? "" } }
        }
        try {
          const first = await shoot(false)
          const tall = (first.shot.overflow ?? 0) > 16 ? await shoot(true) : undefined
          done[index] = {
            ...item,
            ...first.picture,
            errors: first.shot.errors,
            docked: !!first.shot.docked,
            // Only when the window really grew: a short list inside a menu does not make the window taller.
            full:
              tall && tall.picture.png.readUInt32BE(20) > first.picture.png.readUInt32BE(20) ? tall.picture : undefined,
          }
        } catch (error) {
          problems.push(`${item.board.name}/${item.id}: ${String(error).split("\n")[0]}`)
        }
      }
    }),
  )
  return done.filter((item): item is Done => !!item)
}

type Result = { board: Board; kept: Done[]; identical: Done[] }

async function exportStates(boards: Board[], browsers: Browser[], scratch: string, problems: string[]) {
  const first: Spec[] = boards.flatMap((board) => {
    const list = [spec(board, {})]
    for (const [key, tweak] of Object.entries(board.tweaks))
      for (const value of tweak.values) if (value !== tweak.default) list.push(spec(board, { [key]: value }))
    for (const pair of PAIRS[board.name] ?? []) list.push(spec(board, pair))
    for (const item of OPEN[board.name] ?? []) list.push(spec(board, item.props ?? {}, item))
    return list
  })
  const shots = await render(first, browsers, scratch, problems)
  const shotOf = new Map(shots.map((shot) => [`${shot.board.name}:${shot.id}`, shot]))

  // A value that draws nothing new on its own belongs to some other tweak's state: try it with each of them.
  const second: Spec[] = []
  const alone = new Map<string, Done>()
  for (const board of boards) {
    const base = shotOf.get(`${board.name}:default`)
    if (!base) continue
    for (const [key, tweak] of Object.entries(board.tweaks)) {
      for (const value of tweak.values) {
        if (value === tweak.default) continue
        const own = shotOf.get(`${board.name}:${spec(board, { [key]: value }).id}`)
        if (!own || !same(own, base)) continue
        for (const [other, owner] of Object.entries(board.tweaks)) {
          if (other === key) continue
          for (const setting of owner.values) {
            if (setting === owner.default || !belongs(board.name, key, value, other, setting)) continue
            const item = spec(board, { [key]: value, [other]: setting })
            const id = `${board.name}:${item.id}`
            const without = shotOf.get(`${board.name}:${spec(board, { [other]: setting }).id}`)
            if (!without || shotOf.has(id) || alone.has(id)) continue
            alone.set(id, without)
            second.push(item)
          }
        }
      }
    }
  }
  const combined = await render(second, browsers, scratch, problems)

  return boards.map((board): Result => {
    const mine = shots.filter((shot) => shot.board === board)
    const base = mine.find((shot) => shot.id === "default")!
    const kept = [base]
    const identical: Done[] = []
    for (const shot of mine) {
      if (shot === base) continue
      // A menu has to change the state it was opened on, not only differ from the default.
      const closed = shot.actions.length
        ? shotOf.get(`${board.name}:${stateId(board.name, shot.props).slice(board.name.length + 1)}`)
        : undefined
      if (closed && samePicture(shot, closed)) {
        problems.push(`${board.name}/${shot.id}: the input changed nothing`)
        continue
      }
      if (same(shot, base)) identical.push(shot)
      else kept.push(shot)
    }
    // Of the discovered pairs, keep only pictures not seen yet.
    for (const shot of combined.filter((shot) => shot.board === board)) {
      if (same(shot, alone.get(`${board.name}:${shot.id}`)!)) continue
      if (kept.some((other) => same(other, shot))) continue
      kept.push(shot)
    }
    for (const shot of kept)
      if (shot.errors.length) problems.push(`${board.name}/${shot.id}: page error ${shot.errors[0]}`)
    return { board, kept, identical }
  })
}

/** Lines in a state's text that show something which was removed from the product and must not be copied. */
function removed(item: Done) {
  const text = item.full?.text ?? item.text
  const lines = text.split("\n").map((line) => line.trim())
  const found: string[] = []
  if (item.props.open?.startsWith("deploy")) found.push("the Vector Cloud deploy console")
  else if (lines.includes("Deploy") || text.includes("Deploy · Sidebar")) found.push("a Deploy row")
  if (
    lines.includes("Vector Cloud") ||
    lines.some((line) => line.startsWith("Getting started") && line.endsWith("3/7"))
  )
    found.push("the old More list")
  else if (lines.includes("Getting started") && lines.includes("3/7")) found.push("the old More list")
  return found
}

const picture = (file: string, width: number) =>
  `<a href="${file}"><img src="${file}" width="${width}" alt="${file}"></a>`

/** A state about a dialog or a menu says nothing new below the fold: that is the page behind it. */
const hasFull = (item: Done) =>
  !!item.full &&
  !["dialog", "overlay", "menu"].some((key) => key in item.props) &&
  !/(menu|popover|picker|dictation|toggled)$/.test(item.id)

function boardReadme(result: Result) {
  const { board, kept, identical } = result
  const rows = kept.map((item) => {
    const warning = removed(item)
    const label = `\`${item.id}\`${warning.length ? `<br>**Do not copy:** ${warning.join(", ")}` : ""}`
    const full = hasFull(item)
      ? `<br>Below the fold: [full length](${item.id}.full.png), [its text](${item.id}.full.txt) (add \`--tall\`)`
      : ""
    return `| ${label} | ${picture(`${item.id}.png`, 480)}<br>[text](${item.id}.txt)${full} | \`${command(item)}\` |`
  })
  return [
    `# ${board.name}: ${board.title}`,
    "",
    `[All boards](../README.md) | [Board source](${repository}/blob/redesign/docs/vector/design/signature/canvas/${board.name}.dc.html) | [Build plan](${repository}/blob/redesign/docs/vector/design/signature/build/plan.md) | [Board index](${repository}/blob/redesign/docs/vector/design/signature/build/maps/board-index.md)`,
    "",
    `**Built by:** ${UNITS[board.name]}`,
    "",
    ...board.about.flatMap((line) => [line, ""]),
    "Commands run from `packages/app` on the `redesign-board-export` branch, which adds `--click`, `--type`, `--tall` and `--dock` to board-shot (merged into `redesign` once reviewed). A state starting with `open-` needs the click or typing its command shows.",
    "",
    ...(kept.some((item) => item.docked)
      ? [
          "Commands with `--dock` are states where the board itself lets the conversation run past the window and drops the composer out of view. These pictures keep it docked at the foot, which is the layout to build.",
          "",
        ]
      : []),
    "",
    "| State | Picture | Command |",
    "|---|---|---|",
    ...rows,
    "",
    ...(identical.length
      ? [
          "## Identical to the default",
          "",
          "These draw the same picture and the same words as `default` (apart from the renderer's own jitter), so no file is stored:",
          "",
          ...identical.map((item) => `- \`${item.id}\``),
          "",
        ]
      : []),
  ].join("\n")
}

/** The boards a row of the board index's section 5 table names. */
function named(row: string) {
  const line = readFileSync(join(design, "build/maps/board-index.md"), "utf8")
    .split("\n")
    .find((item) => item.startsWith(`| ${row}`))
  if (!line) throw new Error(`board-index.md has no row "${row}"`)
  return [...new Set([...line.matchAll(/`([A-Za-z-]+)\.dc\.html:/g)].map((match) => match[1]!))].filter(
    (name) => !SUPERSEDED.includes(name),
  )
}

function galleryReadme(results: Result[], commit: string) {
  const warned = results.flatMap((result) => {
    const states = result.kept.filter((item) => removed(item).length)
    if (!states.length) return []
    const what = [...new Set(states.flatMap(removed))].join(", ")
    return [
      `- [${result.board.name}](${result.board.name}/README.md): ${what} in ${states.map((item) => `\`${item.id}\``).join(", ")}`,
    ]
  })
  const total = results.reduce((sum, result) => sum + result.kept.length, 0)
  return [
    "# Vector Signature boards",
    "",
    `Pictures of every state of the ${results.length} design boards: ${total} states, each a PNG of the window at 1x and a text file with its visible words. Where a screen scrolls, a \`.full.png\` beside the state shows all of it. Rendered from commit \`${commit}\` of the \`redesign\` branch with the real canvas runtime and SF Pro.`,
    "",
    "Some Chat session states draw the composer below the window on the board itself; here it is kept docked at the foot, which is the layout to build (commands with `--dock`).",
    "",
    `Who builds which unit: [OWNERS.md](${repository}/blob/redesign/docs/vector/design/signature/build/OWNERS.md) (it wins if another file disagrees).`,
    "",
    `Build plan: [plan.md](${repository}/blob/redesign/docs/vector/design/signature/build/plan.md). Owner rulings and per-board notes: [board-index.md](${repository}/blob/redesign/docs/vector/design/signature/build/maps/board-index.md). The superseded boards Main and Sidebar are not exported.`,
    "",
    "To get the pictures: `git clone --single-branch --branch redesign-boards " + repository + ".git vector-boards`",
    "",
    "## Do not copy these",
    "",
    "Some boards still draw things that were removed from Vector. **There is no Vector Cloud deploy console, no Deploy row, and no old More list** (Browser, Code editor, Terminal, Vector Cloud, Getting started 3/7). The final More menu is Agent Dashboard, Coordinated runs, MCP, Plugins, Connected tools, Getting started (see [More](More/README.md), without its Deploy row). The Cloud computer stays.",
    "",
    "Pictures here that show a removed thing:",
    "",
    ...(warned.length ? warned : ["- none"]),
    "",
    `Board sources that still carry them inside a More menu these pictures do not open ([board-index.md](${repository}/blob/redesign/docs/vector/design/signature/build/maps/board-index.md) section 5):`,
    "",
    `- The old More list: ${named("First-list More menu").join(", ")}.`,
    `- A Deploy row in the newer More menu: ${named("Final-list More menu").join(", ")}.`,
    "",
    "Also out of date: the Settings-Account payment text says billing opens in a browser; it opens Vector's own window.",
    "",
    "## Boards",
    "",
    ...results.flatMap((result) => [
      `### [${result.board.name}](${result.board.name}/README.md): ${result.board.title}`,
      "",
      `Built by ${UNITS[result.board.name]}. ${result.kept.length} states: [open the board page](${result.board.name}/README.md).`,
      "",
      `<a href="${result.board.name}/README.md"><img src="${result.board.name}/default.png" width="760" alt="${result.board.name}"></a>`,
      "",
    ]),
  ].join("\n")
}

async function main(argv: string[]) {
  const flag = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
  const out = argv[0]
  if (!out || out.startsWith("--"))
    throw new Error("usage: bun e2e/tools/board-export.ts <out-dir> [--boards A,B] [--workers 8]")
  const runtime = process.env.VECTOR_CANVAS_RUNTIME ?? join(homedir(), ".cache/vector-canvas-runtime/support.js")
  if (!existsSync(runtime))
    throw new Error(`the export needs the real canvas runtime at ${runtime} (see board-shot.ts)`)
  const only = flag("--boards")?.split(",")
  const boards = loadBoards().filter((board) => !only || only.includes(board.name))
  const workers = Number(flag("--workers") ?? Math.min(8, cpus().length - 2))
  const scratch = join(out, ".scratch")
  mkdirSync(scratch, { recursive: true })
  const browsers = await Promise.all(
    Array.from({ length: workers }, () =>
      chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true }),
    ),
  )
  const problems: string[] = []
  const results = await exportStates(boards, browsers, scratch, problems).finally(() =>
    Promise.all(browsers.map((browser) => browser.close())),
  )
  rmSync(scratch, { recursive: true, force: true })
  const commit = Bun.spawnSync([
    "git",
    "-C",
    root,
    "log",
    "-1",
    "--format=%h",
    "--",
    "docs/vector/design/signature/canvas",
  ])
    .stdout.toString()
    .trim()
  for (const result of results) {
    const folder = join(out, result.board.name)
    rmSync(folder, { recursive: true, force: true })
    mkdirSync(folder, { recursive: true })
    for (const item of result.kept) {
      writeFileSync(join(folder, `${item.id}.png`), item.png)
      writeFileSync(join(folder, `${item.id}.txt`), `${item.text.trim()}\n`)
      if (!hasFull(item)) continue
      writeFileSync(join(folder, `${item.id}.full.png`), item.full!.png)
      writeFileSync(join(folder, `${item.id}.full.txt`), `${item.full!.text.trim()}\n`)
    }
    writeFileSync(join(folder, "README.md"), `${boardReadme(result)}\n`)
    console.log(`${result.board.name}: ${result.kept.length} states, ${result.identical.length} identical`)
  }
  if (!only) writeFileSync(join(out, "README.md"), `${galleryReadme(results, commit)}\n`)
  console.log(`boards ${results.length}, states ${results.reduce((sum, result) => sum + result.kept.length, 0)}`)
  if (problems.length) console.log(`problems:\n${problems.join("\n")}`)
}

if (import.meta.main) await main(process.argv.slice(2))
