import { describe, expect, test } from "bun:test"
import { readdir } from "node:fs/promises"
import path from "node:path"
import { folder, listFile, printOf } from "../scripts/boards/posters"
import type { BoardName } from "../src/boards/load"
import { boards } from "../src/boards/scenes"

// A demo shows a picture until its board is there, and always where there is no JavaScript.

const listed: Record<string, string> = await Bun.file(listFile).json()
const keys = Object.keys(listed).map((key) => key.split("/") as [BoardName, string])

describe("board pictures", () => {
  test("every story has a picture of where it starts", () => {
    const starts = Object.entries(boards).flatMap(([name, { stories }]) =>
      Object.values(stories).map((story) => `${name}/${story.from}`),
    )
    expect(starts.filter((key) => !(key in listed))).toEqual([])
  })

  test("the folder has both sizes of each and nothing else", async () => {
    const wanted = keys.flatMap(([name, state]) => [`${name}-${state}.webp`, `${name}-${state}@2x.webp`])
    expect((await readdir(folder)).toSorted()).toEqual([...wanted, "pictures.json"].toSorted())
  })

  test("they are small", () => {
    const heavy = keys.filter(
      ([name, state]) =>
        Bun.file(path.join(folder, `${name}-${state}.webp`)).size > 120_000 ||
        Bun.file(path.join(folder, `${name}-${state}@2x.webp`)).size > 240_000,
    )
    expect(heavy).toEqual([])
  })

  test("they show the boards as they are now. If not, run: bun scripts/boards/posters.ts", async () => {
    const old = await Promise.all(
      keys.map(async ([name, state]) => (await printOf(name, state)) !== listed[`${name}/${state}`]),
    )
    expect(keys.filter((_, index) => old[index]).map((key) => key.join("/"))).toEqual([])
  })
})
