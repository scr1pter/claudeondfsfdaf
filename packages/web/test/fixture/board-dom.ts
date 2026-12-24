import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { boardModule, type CompiledBoard } from "../../scripts/boards/compile"
import type { Board } from "../../src/boards/types"

/** A page to draw boards in. Take it down after the tests: the other files of a run expect Bun's own globals. */
export const openPage = () => GlobalRegistrator.register({ url: "http://localhost/" })
export const closePage = () => GlobalRegistrator.unregister()

/** Loads a compiled board the way the browser does: as the module the site ships. */
export async function load(board: CompiledBoard): Promise<Board> {
  const folder = await mkdtemp(path.join(tmpdir(), "vector-board-"))
  const file = path.join(folder, "board.js")
  await writeFile(file, boardModule(board))
  const loaded = await import(file)
  await rm(folder, { recursive: true })
  return loaded.default
}

/** An element of the page to put a board in. */
export function place() {
  const host = document.createElement("div")
  document.body.append(host)
  return host
}
