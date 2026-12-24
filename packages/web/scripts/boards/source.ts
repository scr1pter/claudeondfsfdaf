import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { boardModule, compileBoard, type CompileOptions } from "./compile"
import { siteDecisions } from "./decisions"
import { siteWords } from "./words"

/** The design boards: the pictures of the app everything else in Vector is built from. The site only reads them. */
export const canvas = fileURLToPath(new URL("../../../../docs/vector/design/signature/canvas/", import.meta.url))

export const boardFile = (name: string) => path.join(canvas, `${name}.dc.html`)

export const readBoard = (name: string) => readFile(boardFile(name), "utf8")

/** Every window on the site is the same size. Chat is drawn in a smaller one, so it grows to it. */
export const siteOptions: CompileOptions = {
  words: (source, name) => siteLayout(siteFonts(siteDecisions(siteWords(source, name)))),
  window: { width: 1520, height: 900 },
}

/**
 * The boards use the system's own font, which on a Mac is the one they were drawn with. Elsewhere they use the copy of
 * Inter that BoardDemo.astro sets to the same width, so the live board keeps the line breaks of its picture. Geist is on
 * the site under another name.
 */
function siteFonts(source: string) {
  return source
    .replaceAll("'SF Pro Text', 'Segoe UI Variable Text'", "'SF Pro Text', 'Board Inter', 'Segoe UI Variable Text'")
    .replaceAll("'SF Pro Text', Inter,", "'SF Pro Text', 'Board Inter',")
    .replaceAll("font-family: Geist,", "font-family: 'Geist Variable',")
}

/**
 * Three places where a board only fits the window it was drawn in.
 *
 * The columns may wrap on a narrow artboard, and a row that may wrap is as tall as what is in it, so a long chat pushes
 * its own composer out of the window. The site's window is always wide enough, so the columns stay side by side and the
 * window stays as tall as it says. A list of files is as wide as its longest line of code unless it is told not to be.
 */
function siteLayout(source: string) {
  return (
    source
      .replaceAll("flex-wrap: wrap; align-items: stretch", "align-items: stretch")
      .replace(/min-height: (8[6-9]\d|9\d\d)px/g, "min-height: $1px; height: $1px")
      // The chat works out which of its chips fit from the size of the artboard.
      .replaceAll("const winW = Math.min(1360, 1440 * 0.94)", "const winW = 1520")
      .replaceAll(
        "padding: 0; display: grid; gap: 2px",
        "padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px",
      )
  )
}

/** A board the way the site shows it: with sample names, in the 1520 x 900 window. */
export const siteBoard = async (name: string) => compileBoard(name, await readBoard(name), siteOptions)

export const siteBoardModule = async (name: string) => boardModule(await siteBoard(name))
