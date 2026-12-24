// Runs every gate state of one board: the board and the app in one browser each, then a pixel comparison per state.
//
//   bun e2e/tools/signature-run.ts <Board> [--state k=v,k=v ...] [--only tweak] [--url http://127.0.0.1:3000]
//                                  [--out dir] [--composite-all] [--strict]
//
//   --state    run only these states (a comma list of tweak=value; `default` is the untouched board). Repeatable.
//   --only     run only the states that set this tweak (plus none of the others)
//   --region   compare only this rectangle of the window: x,y,width,height in window pixels (pixels and copy)
//   --out      where PNGs and report.json go (default $TMPDIR/vector-signature/<Board>); never inside the repo
//   --strict   exit 1 when any state fails (without it a failing state still exits 0, so a half-built app can be read)
//
// Needs the dev server (see signature-shot.ts) and the canvas runtime (see board-shot.ts). Output: report.json with
// the difference ratio, the clusters and the verdict per state, and a board | app | difference composite for each
// failing state (every state with --composite-all). Look at a composite only when its state fails (plan 1.7).
//
// The wall: each board state is shot twice, the window and the wallpaper behind it (board-shot.ts `wall`), and the
// app is shot with that wallpaper behind it (signature-shot.ts), so a translucent sidebar is compared over the same
// thing on both sides. A state whose wall did not reach the app's sidebar says so (`wallBlocked`, printed as WALL).
// The built-in masks (signature-compare.ts `windowChromeMasks`: what the operating system's window draws on the
// desktop app) are printed with every run and written to the report as `builtInMasks`.

import { chromium } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { shootBoards } from "./board-shot"
import { compareImages, describeMasks, diffText, type TextComparison, GROW, MAX_CLUSTER, MAX_RATIO, TOLERANCE, writeComposite, type Comparison } from "./signature-compare"
import { DEFAULT_URL, shootApp } from "./signature-shot"
import { expandStates, loadBoardStates, type Mask, outsideRegion, parseStateId, stateFor, type State, withSidebarWidth } from "./signature-states/types"

const repo = resolve(import.meta.dir, "../../../..")
const slug = (id: string) => id.replace(/[:]/g, "__").replace(/=/g, "-").replace(/,/g, "_").replace(/[^\w.-]/g, "")

export type StateReport = {
  id: string
  props: Record<string, string>
  pass: boolean
  /** Pixel check alone. `pass` is this and `text.pass`. */
  pixelPass: boolean
  /** Exact-copy check: the differing lines (board-only or app-only). */
  text: TextComparison
  ratio: number
  different: number
  compared: number
  oversize: number
  clusters: Comparison["clusters"]
  sizeMismatch?: Comparison["sizeMismatch"]
  board: string
  app: string
  /** The board's wallpaper, drawn behind the app. */
  wall?: string
  /** What still painted between the wall and the app's sidebar; the state's sidebar pixels cannot be trusted then. */
  wallBlocked?: string[]
  /** The board's docked side pane was drawn between two pixels and rounded (board-shot.ts, pinPane). */
  pane?: { from: { x: number; width: number }; width: number }
  composite?: string
}

async function main(argv: string[]) {
  const values = (flag: string) => argv.flatMap((item, index) => (item === flag ? [argv[index + 1]!] : []))
  const flagged = new Set(["--state", "--only", "--url", "--out", "--region"])
  const [board] = argv.filter((item, index) => !item.startsWith("--") && !flagged.has(argv[index - 1] ?? ""))
  if (!board) throw new Error("usage: bun e2e/tools/signature-run.ts <Board> [--state ...] [--only tweak] [--url ...] [--out dir]")
  const baseURL = values("--url")[0] ?? DEFAULT_URL
  const out = resolve(values("--out")[0] ?? join(tmpdir(), "vector-signature", board))
  if (!relative(repo, out).startsWith("..")) throw new Error(`write outside the repo: ${out}`)
  const alive = await fetch(baseURL).then((response) => response.ok, () => false)
  if (!alive) throw new Error(`no dev server at ${baseURL}: from packages/app run VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096 bun run dev -- --host 127.0.0.1 --port 3000`)

  const def = await loadBoardStates(board)
  const wantedStates = values("--state")
  const only = values("--only")[0]
  let states: State[] = expandStates(def)
  if (wantedStates.length) states = wantedStates.map((text) => stateFor(def, parseStateId(text.includes(":") ? text : `${board}:${text}`).props))
  else if (only) states = states.filter((state) => Object.keys(state.props).length === 1 && state.props[only] !== undefined)
  if (!states.length) throw new Error("no states to run")
  const region = values("--region")[0]?.split(",").map(Number)
  if (region && (region.length !== 4 || region.some((part) => !Number.isFinite(part)))) throw new Error("--region takes x,y,width,height")
  if (region)
    states = states.map((state) => ({
      ...state,
      masks: [...state.masks, ...outsideRegion({ x: region[0]!, y: region[1]!, width: region[2]!, height: region[3]! })],
    }))

  mkdirSync(join(out, "board"), { recursive: true })
  mkdirSync(join(out, "app"), { recursive: true })
  mkdirSync(join(out, "composite"), { recursive: true })
  mkdirSync(join(out, "wall"), { recursive: true })
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
  try {
    const boardFiles = states.map((state) => join(out, "board", `${slug(state.id)}.png`))
    const appFiles = states.map((state) => join(out, "app", `${slug(state.id)}.png`))
    const wallFiles = states.map((state) => join(out, "wall", `${slug(state.id)}.png`))
    const boardShots = await shootBoards(states.map((state, index) => ({ board: def.board, out: boardFiles[index]!, props: { ...def.always, ...state.props }, clip: "window" as const, masks: state.masks, wall: wallFiles[index]! })), browser)
    // The app is given the sidebar width the board drew on this machine (see withSidebarWidth) and the board's wallpaper.
    const appShots = await shootApp(states.map((state, index) => ({ state: withSidebarWidth(state, boardShots[index]!.sidebar), out: appFiles[index]!, baseURL, wall: boardShots[index]!.wall })), browser)

    const reports: StateReport[] = []
    const applied: Mask[][] = []
    for (const [index, state] of states.entries()) {
      const text = diffText(boardShots[index]!.text ?? "", appShots[index]?.text ?? "")
      const wantComposite = argv.includes("--composite-all")
      let result = await compareImages(boardFiles[index]!, appFiles[index]!, { masks: state.masks }, browser)
      if (!(result.pass && text.pass) || wantComposite) {
        result = await compareImages(boardFiles[index]!, appFiles[index]!, { masks: state.masks, composite: true }, browser)
      }
      const composite = writeComposite(result, join(out, "composite", `${slug(state.id)}.png`))
      reports.push({
        id: state.id,
        props: state.props,
        pass: result.pass && text.pass,
        pixelPass: result.pass,
        text,
        ratio: Number(result.ratio.toFixed(5)),
        different: result.different,
        compared: result.compared,
        oversize: result.oversize,
        clusters: result.clusters.slice(0, 12),
        sizeMismatch: result.sizeMismatch,
        board: boardFiles[index]!,
        app: appFiles[index]!,
        wall: boardShots[index]!.wall,
        wallBlocked: appShots[index]?.wallBlocked,
        pane: boardShots[index]!.pane,
        composite,
      })
      applied.push(result.builtIn)
    }
    const builtIn = applied[0] ?? []
    const report = {
      board,
      url: baseURL,
      region: region ? { x: region[0], y: region[1], width: region[2], height: region[3] } : undefined,
      thresholds: { tolerance: TOLERANCE, maxRatio: MAX_RATIO, maxCluster: MAX_CLUSTER, grow: GROW },
      builtInMasks: builtIn,
      passed: reports.filter((item) => item.pass).length,
      failed: reports.filter((item) => !item.pass).length,
      states: reports,
    }
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2))
    for (const item of reports) {
      console.log(`${item.pass ? "pass" : "FAIL"}  ${(item.ratio * 100).toFixed(2).padStart(6)}%  ${String(item.oversize).padStart(3)} big  ${String(item.text.differences.length).padStart(3)} text  ${item.id}`)
      if (item.pane) console.log(`PANE  ${item.id}: the board's side pane was rounded to whole pixels, from ${item.pane.from.width} wide at ${item.pane.from.x} to ${item.pane.width}`)
      if (item.wallBlocked?.length) console.log(`WALL  ${item.id}: the wallpaper did not reach the sidebar, blocked by ${item.wallBlocked.join("; ")}`)
    }
    console.log("Built-in masks (drawn by the operating system's window on the desktop app, not by the app):")
    for (const line of describeMasks(builtIn)) console.log(`  ${line}`)
    console.log(`${report.passed} passed, ${report.failed} failed. Report: ${join(out, "report.json")}`)
    if (argv.includes("--strict") && report.failed) process.exitCode = 1
  } finally {
    await browser.close()
  }
}

await main(process.argv.slice(2))
