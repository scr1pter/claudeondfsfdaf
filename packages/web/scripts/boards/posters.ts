import { createHash } from "node:crypto"
import { readdir } from "node:fs/promises"
import path from "node:path"
import { boardNames, type BoardName } from "../../src/boards/load"
import { boards } from "../../src/boards/scenes"
import { siteBoard, siteBoardModule } from "./source"
import { openBrowser, withStage } from "./stage"

// Takes the picture a demo shows before its board is there: the same board in the same state, as a small webp at once
// and at twice its size. It needs the installed Chrome, and a Mac for the font the boards are drawn with.
//
//   bun scripts/boards/posters.ts                  takes every picture the site has again
//   bun scripts/boards/posters.ts Chat session     takes or adds one
//
// pictures.json keeps what each picture was taken from, so test/board-pictures.test.ts can say when one is out of date.

export const folder = path.join(import.meta.dirname, "../../src/assets/boards")
export const listFile = path.join(folder, "pictures.json")

/** A short print of everything a picture shows. It changes when the board, its sample words or its state do. */
export async function printOf(name: BoardName, state: string) {
  return createHash("sha256")
    .update(await siteBoardModule(name))
    .update(JSON.stringify(boards[name].states[state]))
    .digest("hex")
    .slice(0, 16)
}

if (import.meta.main) {
  const [name, state] = process.argv.slice(2)
  const known: Record<string, string> = await Bun.file(listFile)
    .json()
    .catch(() => ({}))
  const wanted = name ? [`${name}/${state ?? Object.keys(boards[name as BoardName].states)[0]}`] : Object.keys(known)
  for (const key of wanted) {
    const [board, scene] = key.split("/") as [BoardName, string]
    if (!boardNames.includes(board)) throw new Error(`The site has no board ${board}. Add it to src/boards/load.ts.`)
    if (!boards[board].states[scene]) throw new Error(`${board} has no state ${scene} in src/boards/scenes.ts.`)
  }
  // One browser for both sizes: Playwright under Bun does not start a second one in the same process.
  const browser = await openBrowser()
  for (const [scale, suffix, quality] of [
    [1, "", 82],
    [2, "@2x", 72],
  ] as const)
    await withStage(
      async (stage) => {
        for (const key of wanted) {
          const [board, scene] = key.split("/") as [BoardName, string]
          const rect = await stage.open(await siteBoard(board), boards[board].states[scene])
          const file = path.join(folder, `${board}-${scene}${suffix}.webp`)
          const picture = await stage.shoot(rect, { type: "webp", quality })
          await Bun.write(file, picture)
          console.log(`${path.basename(file)} ${Math.round(picture.length / 1024)} KB`)
        }
      },
      { scale, browser },
    )
  await browser.close()
  for (const key of wanted) known[key] = await printOf(...(key.split("/") as [BoardName, string]))
  const files = await readdir(folder)
  const kept = Object.entries(known)
    .filter(([key]) => files.includes(`${key.replace("/", "-")}.webp`))
    .toSorted(([a], [b]) => a.localeCompare(b))
  await Bun.write(listFile, JSON.stringify(Object.fromEntries(kept), null, 2) + "\n")
}
