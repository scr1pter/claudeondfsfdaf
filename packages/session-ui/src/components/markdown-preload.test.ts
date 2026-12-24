import { expect, test } from "bun:test"
import { getCachedMarkdown, preloadMarkdown, touchCachedMarkdown } from "./markdown-cache"
import { project } from "./markdown-stream"

test("preloads completed markdown into the render cache", async () => {
  const parsed: string[] = []
  const parser = {
    parse(text: string) {
      parsed.push(text)
      return `<p>${text}</p>`
    },
  }
  const key = `markdown-preload-${crypto.randomUUID()}`

  await preloadMarkdown("prepared response", key, parser)
  await preloadMarkdown("prepared response", key, parser)

  expect(parsed).toEqual(["prepared response"])
})

// Reads and keeps the blocks of a growing text as the Markdown component does: first all that are known, then the rest.
function draw(key: string, text: string) {
  const missing = project(undefined, text, true).blocks.flatMap((block, index) => {
    const at = `${key}:${index}:${block.mode}`
    const cached = getCachedMarkdown(at)
    if (cached?.raw !== block.raw) return [{ at, raw: block.raw }]
    touchCachedMarkdown(at, cached)
    return []
  })
  for (const { at, raw } of missing) touchCachedMarkdown(at, { raw, hash: "", html: `<p>${raw}</p>` })
  return missing.length
}

test("a long answer that grows by a word only has its last block read again", () => {
  const key = `markdown-grows-${crypto.randomUUID()}`
  const text = Array.from({ length: 600 }, (_, index) => `Paragraph ${index}`).join("\n\n")

  expect(draw(key, text)).toBe(600)
  expect(draw(key, `${text} and`)).toBe(1)
  expect(draw(key, `${text} and more`)).toBe(1)
})

test("what is kept has a bound, and the oldest goes first", () => {
  const key = `markdown-bound-${crypto.randomUUID()}`
  const html = "x".repeat(1_000_000)
  for (let index = 0; index < 20; index++) touchCachedMarkdown(`${key}:${index}`, { raw: "", hash: "", html })

  const kept = Array.from({ length: 20 }, (_, index) => getCachedMarkdown(`${key}:${index}`) !== undefined)
  expect(kept[0]).toBe(false)
  expect(kept[19]).toBe(true)
  expect(kept.filter(Boolean).length).toBeLessThan(10)
})
