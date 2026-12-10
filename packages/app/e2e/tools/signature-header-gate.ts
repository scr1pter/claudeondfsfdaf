// U10's gate: the Chat board's header rows (row 1 and row 2, the top 76 px of the stage) in the states the header
// changes with, compared with signature-run's thresholds. Everything outside the header is masked on both sides
// (pixels and text), so the sidebar, the transcript and the composer, which other units build, do not count.
//
//   bun e2e/tools/signature-header-gate.ts [--url http://127.0.0.1:3000] [--out dir] [--state view=running ...]
//
// Uses the `header` scenario (signature-scenarios/header.ts). Output: report.json plus composites for failing states,
// under $TMPDIR/vector-signature/Chat-header by default (never inside the repo).

import { chromium } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"
import { shootBoards } from "./board-shot"
import { compareImages, diffText, writeComposite } from "./signature-compare"
import { DEFAULT_URL, shootApp } from "./signature-shot"
import chat from "./signature-states/Chat"
import { stateFor, type Mask, type State } from "./signature-states/types"

const repo = resolve(import.meta.dir, "../../../..")
/** Row 1 (44) and row 2 (32). */
export const HEADER_BOTTOM = 76
/** The traffic lights the board draws over the window's top-left corner (the desktop app's native buttons). */
const LIGHTS: Mask = { x: 0, y: 0, width: 78, height: 44, note: "traffic lights" }

/** Gate states and the board's rendered sidebar width in each (the Chat board's sidebar is `flex: 1 1 264px`). */
export const HEADER_STATES: { props: Record<string, string>; sidebar: number }[] = [
  { props: {}, sidebar: 383 },
  { props: { view: "running" }, sidebar: 383 },
  { props: { view: "permission" }, sidebar: 406 },
  { props: { sidebar: "rail" }, sidebar: 53 },
  { props: { sidebar: "hidden" }, sidebar: 0 },
]

/** Masks everything but the stage's top 76 px. */
export function headerMasks(viewport: { width: number; height: number }, sidebar: number): Mask[] {
  return [
    LIGHTS,
    ...(sidebar > 0 ? [{ x: 0, y: 0, width: sidebar, height: viewport.height, note: "sidebar" }] : []),
    { x: 0, y: HEADER_BOTTOM, width: viewport.width, height: viewport.height - HEADER_BOTTOM, note: "below the header" },
  ]
}

function gateState(props: Record<string, string>, sidebar: number): State {
  const state = stateFor(chat, props)
  const mode = props.sidebar ?? "expanded"
  return {
    ...state,
    scenario: "header",
    storage: {
      ...state.storage,
      "vector.global.dat:shell.sidebar": JSON.stringify({ mode, width: mode === "expanded" ? sidebar : 383 }),
    },
    masks: headerMasks(state.viewport, sidebar),
  }
}

async function main(argv: string[]) {
  const values = (flag: string) => argv.flatMap((item, index) => (item === flag ? [argv[index + 1]!] : []))
  const baseURL = values("--url")[0] ?? DEFAULT_URL
  const out = resolve(values("--out")[0] ?? join(tmpdir(), "vector-signature", "Chat-header"))
  if (!relative(repo, out).startsWith("..")) throw new Error(`write outside the repo: ${out}`)
  const wanted = values("--state")
  const picked = wanted.length
    ? HEADER_STATES.filter((item) =>
        wanted.includes(Object.entries(item.props).map(([k, v]) => `${k}=${v}`).join(",") || "default"),
      )
    : HEADER_STATES
  const states = picked.map((item) => gateState(item.props, item.sidebar))
  for (const dir of ["board", "app", "composite"]) mkdirSync(join(out, dir), { recursive: true })
  const slug = (id: string) => id.replace(/[:]/g, "__").replace(/=/g, "-").replace(/,/g, "_")
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
  try {
    const boardFiles = states.map((state) => join(out, "board", `${slug(state.id)}.png`))
    const appFiles = states.map((state) => join(out, "app", `${slug(state.id)}.png`))
    const boards = await shootBoards(
      states.map((state, index) => ({ board: "Chat", out: boardFiles[index]!, props: state.props, clip: "window" as const, masks: state.masks })),
      browser,
    )
    const texts = await shootApp(states.map((state, index) => ({ state, out: appFiles[index]!, baseURL })), browser)
    const reports = []
    for (const [index, state] of states.entries()) {
      const text = diffText(boards[index]!.text ?? "", texts[index] ?? "")
      let result = await compareImages(boardFiles[index]!, appFiles[index]!, { masks: state.masks }, browser)
      if (!(result.pass && text.pass))
        result = await compareImages(boardFiles[index]!, appFiles[index]!, { masks: state.masks, composite: true }, browser)
      const composite = writeComposite(result, join(out, "composite", `${slug(state.id)}.png`))
      reports.push({
        id: state.id,
        pass: result.pass && text.pass,
        pixelPass: result.pass,
        ratio: Number(result.ratio.toFixed(5)),
        different: result.different,
        compared: result.compared,
        oversize: result.oversize,
        clusters: result.clusters.slice(0, 12),
        text,
        board: boardFiles[index],
        app: appFiles[index],
        composite,
      })
    }
    writeFileSync(join(out, "report.json"), JSON.stringify({ board: "Chat", region: "header", states: reports }, null, 2))
    for (const item of reports)
      console.log(
        `${item.pass ? "pass" : "FAIL"}  ${(item.ratio * 100).toFixed(2).padStart(6)}%  ${String(item.oversize).padStart(3)} big  ${String(item.text.differences.length).padStart(3)} text  ${item.id}`,
      )
    console.log(`Report: ${join(out, "report.json")}`)
    if (argv.includes("--strict") && reports.some((item) => !item.pass)) process.exitCode = 1
  } finally {
    await browser.close()
  }
}

if (import.meta.main) await main(process.argv.slice(2))
