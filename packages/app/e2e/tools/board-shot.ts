// Renders one Vector Signature canvas board to a PNG, in any tweak state, for side-by-side checks.
//
//   bun e2e/tools/board-shot.ts <Board> <out.png> [prop=value ...]
//   bun e2e/tools/board-shot.ts Chat /tmp/chat-new.png view=new
//
// Boards live in docs/vector/design/signature/canvas/<Board>.dc.html. Each one loads ./support.js,
// the canvas runtime. The runtime is the canvas maker's code, so it is not committed here: fetch
// the file artifact-type/dc-runtime.js from the design canvas artifact (named in
// docs/vector/design/signature/README.md) with the artifacts connector and save it as
// ~/.cache/vector-canvas-runtime/support.js, or point VECTOR_CANVAS_RUNTIME at it.
//
// A prop=value pair replaces that tweak's default in the board's data-props before rendering.
// Values are parsed as JSON when they can be (true, 3, "x"), otherwise used as plain strings.
// Fakes only: every request that is not this machine is aborted.

import { chromium } from "@playwright/test"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

const [board, out, ...pairs] = process.argv.slice(2)
if (!board || !out) {
  console.error("usage: bun e2e/tools/board-shot.ts <Board> <out.png> [prop=value ...]")
  process.exit(2)
}

const canvas = resolve(import.meta.dir, "../../../../docs/vector/design/signature/canvas")
const runtime = process.env.VECTOR_CANVAS_RUNTIME ?? join(homedir(), ".cache/vector-canvas-runtime/support.js")
const source = join(canvas, `${board}.dc.html`)
if (!existsSync(source)) throw new Error(`no board at ${source}`)
if (!existsSync(runtime)) throw new Error(`no canvas runtime at ${runtime} (see the header of this file)`)

const unescapeAttr = (value: string) => value.replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&")
const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll("'", "&#39;")
const parseValue = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

const html = readFileSync(source, "utf8")
const match = html.match(/data-props='([^']*)'/)
if (!match) throw new Error(`${board} has no data-props block`)
const props = JSON.parse(unescapeAttr(match[1])) as Record<string, Record<string, unknown>>
for (const pair of pairs) {
  const at = pair.indexOf("=")
  if (at < 1) throw new Error(`bad tweak "${pair}", expected prop=value`)
  const key = pair.slice(0, at)
  if (!props[key]) throw new Error(`${board} has no tweak "${key}" (has: ${Object.keys(props).join(", ")})`)
  props[key] = { ...props[key], default: parseValue(pair.slice(at + 1)) }
}
const page = html.replace(match[0], `data-props='${escapeAttr(JSON.stringify(props))}'`)
const preview = (props.$preview ?? {}) as { width?: number; height?: number }

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === "/support.js") return new Response(Bun.file(runtime), { headers: { "content-type": "text/javascript" } })
    if (path === `/${board}.dc.html`) return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
    return new Response("not found", { status: 404 })
  },
})

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome", headless: true })
try {
  const context = await browser.newContext({
    viewport: { width: preview.width ?? 1600, height: preview.height ?? 1000 },
    deviceScaleFactor: Number(process.env.SHOT_SCALE ?? 1),
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-US",
  })
  await context.route((url) => url.hostname !== "127.0.0.1", (route) => route.abort())
  const tab = await context.newPage()
  const errors: string[] = []
  tab.on("pageerror", (error) => errors.push(String(error)))
  await tab.goto(`http://127.0.0.1:${server.port}/${board}.dc.html`)
  await tab.waitForLoadState("networkidle")
  await tab.evaluate(() => document.fonts.ready)
  await tab.waitForTimeout(500)
  await tab.screenshot({ path: out, animations: "disabled" })
  if (errors.length) console.error(`page errors:\n${errors.join("\n")}`)
  console.log(out)
} finally {
  await browser.close()
  server.stop()
}
