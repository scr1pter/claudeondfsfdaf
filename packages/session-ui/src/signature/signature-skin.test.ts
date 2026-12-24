import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { toolGlyphName } from "./tool-glyph"
import { vxsDuration, vxsErrorResult, vxsShellResult } from "./copy"

const root = join(import.meta.dir, "../..")
const read = (path: string) => readFileSync(join(root, path), "utf8")
const css = read("src/styles/signature.css").replace(/\/\*[\s\S]*?\*\//g, "")

/** Top-level selectors, looking through @layer, @media, @supports and @container. */
function selectors(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  let open = -1
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === "{") {
      if (depth === 0) open = i
      depth++
    } else if (c === "}") {
      depth--
      if (depth === 0) {
        const prelude = text.slice(start, open).trim()
        const body = text.slice(open + 1, i)
        if (/^@(layer|media|supports|container)/.test(prelude)) out.push(...selectors(body))
        else if (prelude.startsWith("@keyframes")) out.push(prelude)
        else for (const s of prelude.split(/,(?![^(]*\))/)) out.push(s.trim())
        start = i + 1
      }
    } else if (c === ";" && depth === 0) {
      start = i + 1
    }
  }
  return out
}

describe("session-ui signature.css", () => {
  const all = selectors(css)

  test("has rules", () => {
    expect(all.length).toBeGreaterThan(60)
  })

  test('every selector starts with html[data-shell="signature"] [data-vxs-transcript]', () => {
    for (const sel of all) {
      if (sel.startsWith("@keyframes")) {
        expect(sel).toMatch(/^@keyframes vxs-/)
        continue
      }
      expect(sel.replace(/\s+/g, " ").startsWith('html[data-shell="signature"] [data-vxs-transcript]')).toBe(true)
    }
  })

  test("no rem units and no Tailwind scale", () => {
    expect(css).not.toMatch(/\d(\.\d+)?rem\b/)
  })

  test("only one @layer block, and it is base", () => {
    const layers = [...css.matchAll(/@layer\s+([a-z]+)\s*\{/g)].map((m) => m[1])
    expect(layers).toEqual(["base"])
  })

  test("colours and type come from --vxs-* (no literal hex outside the two board literals)", () => {
    const hex = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase())
    expect(new Set(hex)).toEqual(new Set(["#d6d3db"]))
  })

  test("imported once, last, from the transcript stylesheet index", () => {
    const index = read("src/styles/index.css").trim().split("\n")
    expect(index.at(-1)).toBe('@import "./signature.css";')
    expect(index.filter((line) => line.includes("signature.css"))).toHaveLength(1)
  })
})

describe("transcript hooks stay (SESSION 8.4 selector inventory)", () => {
  const messagePart = read("src/components/message-part.tsx")
  const basicTool = read("src/components/basic-tool.tsx")
  const appTimeline = readFileSync(join(root, "../app/src/pages/session/timeline/message-timeline.tsx"), "utf8")

  test("message-part keeps its component and slot names", () => {
    for (const hook of [
      'data-component="user-message"',
      'data-slot="user-message-body"',
      'data-slot="user-message-text"',
      'data-slot="user-message-copy-wrapper"',
      'data-component="tool-part-wrapper"',
      'data-component="bash-output"',
      'data-slot="bash-copy"',
      'data-component="context-tool-group-trigger"',
      'data-slot="text-part-copy-wrapper"',
    ]) {
      expect(messagePart).toContain(hook)
    }
  })

  test("basic-tool keeps the trigger hooks", () => {
    for (const hook of [
      'data-component="tool-trigger"',
      'data-slot="basic-tool-tool-trigger-content"',
      'data-slot="basic-tool-tool-title"',
      'data-slot="basic-tool-tool-subtitle"',
      'data-slot="basic-tool-tool-arg"',
    ]) {
      expect(basicTool).toContain(hook)
    }
  })

  test("the timeline keeps its row hooks", () => {
    for (const hook of [
      "data-message-id",
      "data-timeline-row",
      "data-timeline-key",
      "data-timeline-virtual-content",
      'data-component="session-turn"',
      'data-slot="session-turn-message-container"',
      'data-slot="session-turn-assistant-content"',
    ]) {
      expect(appTimeline).toContain(hook)
    }
  })

  test("the legacy edited-files markup is still there for the flag off", () => {
    const row = readFileSync(join(root, "../app/src/pages/session/timeline/diff-summary-row.tsx"), "utf8")
    expect(row).toContain('data-component="session-turn-diffs-group"')
    expect(row).toContain('data-slot="session-turn-diff-trigger"')
  })

  test("Signature markup is gated by the appearance", () => {
    expect(basicTool).toContain("useSignatureAppearance")
    expect(messagePart).toContain("useSignatureAppearance")
    expect(appTimeline).toContain("SignatureAppearanceProvider")
  })
})

describe("shell result copy", () => {
  test("duration", () => {
    expect(vxsDuration(41_000)).toBe("41s")
    expect(vxsDuration(72_400)).toBe("1m 12s")
    expect(vxsDuration(-5)).toBe("0s")
  })

  test("passed and failed", () => {
    expect(vxsShellResult({ metadata: { exit: 0 }, status: "completed", ms: 41_000 })).toBe("passed · 41s")
    expect(vxsShellResult({ metadata: { exit: 2 }, status: "completed", ms: 3_000 })).toBe("failed · 3s")
    expect(vxsShellResult({ status: "error" })).toBe("failed")
  })

  test("a command that did not end by itself never passed", () => {
    const done = (metadata: Record<string, unknown>, ms = 3_000) =>
      vxsShellResult({ metadata, status: "completed", ms })
    expect(done({ exit: null, timedOut: true })).toBe("timed out · 3s")
    expect(done({ exit: null, stopped: true })).toBe("stopped · 3s")
    expect(done({ exit: null, background: true })).toBe("started in background")
    expect(done({ failed: true })).toBe("failed · 3s")
    expect(vxsShellResult({ status: "error", metadata: { interrupted: true } })).toBe("stopped")
  })

  test("a call that was refused did not fail, and one cut off was stopped", () => {
    expect(vxsErrorResult({ error: "File not found: a.ts" })).toBe("Failed")
    expect(vxsErrorResult({ error: "Tool execution aborted", metadata: { interrupted: true } })).toBe("Stopped")
    expect(vxsErrorResult({ error: "The user rejected permission to use this specific tool call." })).toBe(
      "Not allowed",
    )
    expect(vxsErrorResult({ error: 'A permission rule denies bash "rm *". Do not retry it.' })).toBe("Not allowed")
    // What a tool itself says of permissions is its own failure.
    expect(vxsErrorResult({ error: "Error: remote: the user rejected permission" })).toBe("Failed")
  })

  test("what is not known is not said", () => {
    expect(vxsShellResult({ metadata: { exit: null }, status: "completed", ms: 3_000 })).toBe("3s")
    expect(vxsShellResult({ metadata: { output: "x" }, status: "completed" })).toBeUndefined()
    expect(vxsShellResult({})).toBeUndefined()
  })
})

describe("tool glyph names", () => {
  test("legacy icon names map to the board glyphs", () => {
    expect(toolGlyphName("console")).toBe("terminal")
    expect(toolGlyphName("glasses")).toBe("file")
    expect(toolGlyphName("magnifying-glass")).toBe("search")
    expect(toolGlyphName("window-cursor")).toBe("globe")
    expect(toolGlyphName("mcp")).toBe("plug")
    expect(toolGlyphName("nope")).toBe("generic")
    expect(toolGlyphName(undefined)).toBe("generic")
  })
})
