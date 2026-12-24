import { chromium, type Browser, type CDPSession, type Page } from "@playwright/test"
import path from "node:path"
import type { MountedBoard } from "../../src/boards/runtime"
import type { Scene } from "../../src/boards/scenes"
import { boardModule, type CompiledBoard } from "./compile"

// Opens compiled boards in the installed Chrome, for the pictures (posters.ts) and the checks (check.ts). Pages come
// from this process on 127.0.0.1 and every other request is refused.

declare global {
  interface Window {
    mounted: MountedBoard
  }
}

export type Stage = {
  page: Page
  /** Serves a page for the rest of the stage's life and returns its address. */
  serve(name: string, body: string, type: string): string
  /** Draws a board in a state and returns the rectangle of its window. */
  open(board: CompiledBoard, scene?: Scene): Promise<Rect>
  /** The rectangle as a picture. */
  shoot(rect: Rect, format?: { type: "png" } | { type: "webp"; quality: number }): Promise<Buffer>
}

export type Rect = { x: number; y: number; width: number; height: number }

/** The installed Chrome, with nothing on the screen. */
export const openBrowser = () => chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" })

export async function withStage<T>(
  run: (stage: Stage) => Promise<T>,
  options: { scale?: number; browser?: Browser } = {},
) {
  const files = new Map<string, { body: string; type: string }>()
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/geist.woff2")
        return new Response(
          Bun.file(
            Bun.resolveSync("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2", import.meta.dirname),
          ),
        )
      const file = files.get(url.pathname)
      if (!file) return new Response("not found", { status: 404 })
      return new Response(file.body, { headers: { "content-type": `${file.type}; charset=utf-8` } })
    },
  })
  const browser = options.browser ?? (await openBrowser())
  try {
    const context = await browser.newContext({
      viewport: { width: 1620, height: 1000 },
      deviceScaleFactor: options.scale ?? 1,
      colorScheme: "dark",
      reducedMotion: "reduce",
      locale: "en-US",
    })
    await context.route(
      (url) => url.hostname !== "127.0.0.1",
      (route) => route.abort(),
    )
    const page = await context.newPage()
    page.on("pageerror", (error) => console.error(`page error: ${error}`))
    const cdp: CDPSession = await context.newCDPSession(page)
    const serve = (name: string, body: string, type: string) => {
      files.set(`/${name}`, { body, type })
      return `http://127.0.0.1:${server.port}/${name}`
    }
    serve("runtime.js", await bundle("../../src/boards/runtime.ts"), "text/javascript")
    serve("find.js", await bundle("../../src/boards/find.ts"), "text/javascript")
    const result = await run({
      page,
      serve,
      async open(board, { props = {}, state = {}, press = [] } = {}) {
        serve(`${board.name}.js`, boardModule(board), "text/javascript")
        // A strict policy: a board that needed inline styles or evaluated text would draw nothing here.
        const address = serve(
          `${board.name}.html`,
          `<!doctype html><html lang="en"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'">` +
            `<link rel="stylesheet" href="/page.css"></head><body><div id="host"></div>` +
            `<script type="module" src="/${board.name}.start.js"></script></body></html>`,
          "text/html",
        )
        serve(
          "page.css",
          `@font-face{font-family:"Geist Variable";font-weight:100 900;src:url(/geist.woff2) format("woff2-variations")}` +
            `body{margin:0}`,
          "text/css",
        )
        serve(
          `${board.name}.start.js`,
          `import board from "/${board.name}.js"\nimport { mountBoard } from "/runtime.js"\nimport { findControl } from "/find.js"\n` +
            `const mounted = mountBoard(document.getElementById("host"), board, ${JSON.stringify({ props, state })})\n` +
            `for (const name of ${JSON.stringify(press)}) {\n` +
            `  findControl(mounted.root, name, (item) => item.getClientRects().length > 0).click()\n` +
            `  mounted.flush()\n}\nwindow.mounted = mounted`,
          "text/javascript",
        )
        await page.setViewportSize({ width: board.width, height: board.height })
        await page.goto(address)
        await page.waitForFunction(() => !!window.mounted)
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(400)
        const box = await page.evaluate(() => {
          const rect = window.mounted.window.getBoundingClientRect()
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        })
        return {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        }
      },
      async shoot(rect, format = { type: "png" }) {
        const shot = await cdp.send("Page.captureScreenshot", {
          format: format.type,
          ...(format.type === "webp" ? { quality: format.quality } : {}),
          clip: { ...rect, scale: options.scale ?? 1 },
        })
        return Buffer.from(shot.data, "base64")
      },
    })
    await context.close()
    return result
  } finally {
    if (!options.browser) await browser.close()
    server.stop(true)
  }
}

export async function bundle(entry: string) {
  const built = await Bun.build({
    entrypoints: [path.join(import.meta.dirname, entry)],
    target: "browser",
    minify: true,
  })
  if (!built.success) throw new AggregateError(built.logs, `${entry} does not build`)
  return built.outputs[0]!.text()
}
