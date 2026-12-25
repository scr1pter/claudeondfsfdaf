// Draws every state of every board in the development server and in the packed app, and compares the two pictures and
// their words. The packed app has its style files in another order: a rule that wins only by its order shows here.
//
//   export VITE_VECTOR_SERVER_HOST=127.0.0.1 VITE_VECTOR_SERVER_PORT=4096
//   bunx vite build --config e2e/build-states.vite.ts --outDir /tmp/states   (then `vite preview` on it)
//   bun e2e/tools/build-states.ts <dev url> <packed url> <out dir> [part of a state's name]
//
// With css-ties.vite.ts as the dev server, the same run writes the ties down. Three states are drawn at a time. A second
// run into the same folder draws only what is missing or was not the same: a slow first page is no difference.
import { chromium } from "@playwright/test"
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { compareImages } from "./signature-compare"
import { shootApp } from "./signature-shot"
import { expandStates, loadBoardStates } from "./signature-states/types"

const [dev, packed, out, only] = process.argv.slice(2)
if (!dev || !packed || !out) throw new Error("usage: bun e2e/tools/build-states.ts <dev url> <packed url> <out dir>")

/** Lone pixels on a curve's edge come and go. */
const NOISE = 20
type Line = { id: string; text?: boolean; different?: number; clusters?: unknown[]; error?: string }
const same = (line: Line) => !!line.text && line.different !== undefined && line.different <= NOISE

mkdirSync(out, { recursive: true })
const report = join(out, "result.jsonl")
const read = () =>
  existsSync(report)
    ? readFileSync(report, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line): Line => JSON.parse(line))
    : []
const done = new Set(read().flatMap((line) => (same(line) ? [line.id] : [])))
const files = [...new Bun.Glob("*.ts").scanSync(join(import.meta.dir, "signature-states"))].sort()
const boards = await Promise.all(
  files.map((file) =>
    loadBoardStates(file.slice(0, -3)).then(
      (board) => expandStates(board),
      // The files that hold what the boards share.
      () => [],
    ),
  ),
)
const states = boards.flat().filter((state) => !done.has(state.id) && (!only || state.id.includes(only)))
console.log(`${states.length} states to draw, ${done.size} were the same before`)

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
const draw = async (state: (typeof states)[number]): Promise<Line> => {
  const name = state.id.replace(/[^\w.-]+/g, "_")
  const pictures = [join(out, `${name}-dev.png`), join(out, `${name}-packed.png`)]
  const [first, second] = await Promise.all(
    [dev, packed].map((baseURL, index) => shootApp([{ state, out: pictures[index]!, baseURL }], browser)),
  )
  const found = await compareImages(pictures[0]!, pictures[1]!, {}, browser)
  const line = {
    id: state.id,
    text: first![0]!.text === second![0]!.text,
    different: found.different,
    clusters: found.clusters.slice(0, 4),
  }
  if (same(line)) pictures.forEach((picture) => rmSync(picture))
  return line
}
const waiting = [...states]
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let state = waiting.shift(); state; state = waiting.shift()) {
      const id = state.id
      const line = await draw(state).catch((error): Line => ({ id, error: String(error).split("\n")[0]! }))
      appendFileSync(report, `${JSON.stringify(line)}\n`)
      if (!same(line)) console.log(JSON.stringify(line))
    }
  }),
)
await browser.close()
const ok = new Set(read().flatMap((line) => (same(line) ? [line.id] : [])))
const left = states.filter((state) => !ok.has(state.id))
console.log(left.length ? `${left.length} not the same` : "every state is the same")
process.exit(left.length ? 1 : 0)
