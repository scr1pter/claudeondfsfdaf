import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const dir = import.meta.dir
function recipes() {
  try {
    return readdirSync(join(dir, "recipes")).flatMap((n) => (n.endsWith(".css") ? [`recipes/${n}`] : []))
  } catch {
    return []
  }
}

const files = [
  "tokens.css",
  "type.css",
  "bridge.css",
  "base-overrides.css",
  "index.css",
  ...recipes(),
].filter((f) => {
  try {
    readFileSync(join(dir, f))
    return true
  } catch {
    return false
  }
})

const read = (f: string) => readFileSync(join(dir, f), "utf8")
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "")

type Block = { prelude: string; body: string }

/** Split text into top-level blocks and bare statements (like @import). */
function blocks(css: string): Block[] {
  const out: Block[] = []
  let depth = 0
  let start = 0
  let open = -1
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === "{") {
      if (depth === 0) open = i
      depth++
    } else if (c === "}") {
      depth--
      if (depth === 0) {
        out.push({ prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i) })
        start = i + 1
      }
    } else if (c === ";" && depth === 0) {
      out.push({ prelude: css.slice(start, i).trim(), body: "" })
      start = i + 1
    }
  }
  return out
}

/** Every selector that appears at the top level, looking through @layer/@media/@supports. */
function topSelectors(css: string): string[] {
  const res: string[] = []
  for (const b of blocks(strip(css))) {
    if (!b.prelude) continue
    if (b.prelude.startsWith("@import")) continue
    if (b.prelude.startsWith("@keyframes")) {
      res.push(b.prelude)
      continue
    }
    if (/^@(layer|media|supports|container)/.test(b.prelude)) {
      if (b.body) res.push(...topSelectors(b.body))
      continue
    }
    for (const s of b.prelude.split(",")) res.push(s.trim())
  }
  return res
}

describe("signature css", () => {
  test("has files to check", () => {
    expect(files.length).toBeGreaterThanOrEqual(5)
  })

  for (const f of files) {
    test(`${f}: every top-level selector starts with html[data-shell="signature"]`, () => {
      for (const sel of topSelectors(read(f))) {
        if (sel.startsWith("@keyframes")) {
          expect(sel).toMatch(/^@keyframes vxs-/)
          continue
        }
        expect(sel.startsWith('html[data-shell="signature"]')).toBe(true)
      }
    })

    test(`${f}: no rem units`, () => {
      expect(strip(read(f))).not.toMatch(/\d(\.\d+)?rem\b/)
    })

    test(`${f}: no bare element selectors`, () => {
      for (const sel of topSelectors(read(f))) {
        if (sel.startsWith("@")) continue
        // Strip the required prefix and attribute selectors; what is left must not start with a bare element.
        const rest = sel.replace('html[data-shell="signature"]', "").trim()
        const parts = rest.split(/[\s>+~]+/).filter(Boolean)
        for (const part of parts) {
          expect(part).not.toMatch(/^[a-z][a-z0-9-]*(?![a-z0-9-])(?!\[data-component)/i)
        }
        expect(rest).not.toMatch(/(^|[\s>+~])\*/)
      }
    })
  }

  test("a bare selector would be caught", () => {
    expect(topSelectors("button { color: red }")).toEqual(["button"])
    expect(topSelectors('@layer base { html[data-shell="signature"] a { x: y } }')).toEqual([
      'html[data-shell="signature"] a',
    ])
  })
})

describe("token table (FRAME 1.2)", () => {
  const tokens = strip(read("tokens.css"))
  const get = (name: string) => {
    const m = tokens.match(new RegExp(`${name}:\\s*([^;]+);`))
    return m?.[1]?.replace(/\s+/g, " ").trim()
  }
  const table: Record<string, string> = {
    "--vxs-main": "#161519",
    "--vxs-sidebar": "#201f24",
    "--vxs-sidebar-fill": "rgba(32, 31, 36, 0.86)",
    "--vxs-edge": "rgba(255, 255, 255, 0.08)",
    "--vxs-hairline": "rgba(255, 255, 255, 0.07)",
    "--vxs-hairline-strong": "rgba(255, 255, 255, 0.12)",
    "--vxs-raised": "#27262c",
    "--vxs-raised-border": "rgba(255, 255, 255, 0.08)",
    "--vxs-raised-highlight": "inset 0 1px 0 rgba(255, 255, 255, 0.045)",
    "--vxs-shadow-composer": "0 8px 24px rgba(0, 0, 0, 0.22)",
    "--vxs-menu": "#2a292f",
    "--vxs-live-fill": "rgba(255, 255, 255, 0.03)",
    "--vxs-live-border": "rgba(255, 255, 255, 0.07)",
    "--vxs-row-hover": "rgba(255, 255, 255, 0.045)",
    "--vxs-row-selected": "rgba(255, 255, 255, 0.085)",
    "--vxs-row-selected-shadow": "inset 0 0 0 1px rgba(255, 255, 255, 0.025)",
    "--vxs-row-pressed": "rgba(255, 255, 255, 0.11)",
    "--vxs-seg-track": "rgba(255, 255, 255, 0.05)",
    "--vxs-seg-active": "rgba(255, 255, 255, 0.1)",
    "--vxs-connector": "rgba(255, 255, 255, 0.14)",
    "--vxs-text": "#ecebef",
    "--vxs-text-row": "#bdbbc4",
    "--vxs-text-2": "#a9a7b0",
    "--vxs-text-3": "#95929c",
    "--vxs-text-disabled": "#5d5b63",
    "--vxs-icon": "#a9a7b0",
    "--vxs-icon-quiet": "rgba(255, 255, 255, 0.38)",
    "--vxs-needs": "#e2ab57",
    "--vxs-ready": "#62c48d",
    "--vxs-failed": "#e8777d",
    "--vxs-diff-add": "#62c48d",
    "--vxs-diff-del": "#ee8388",
    "--vxs-add-bg": "rgba(98, 196, 141, 0.1)",
    "--vxs-del-bg": "rgba(238, 131, 136, 0.1)",
    "--vxs-add-text": "#a8e2bf",
    "--vxs-del-text": "#f0b0b3",
    "--vxs-window-rim": "rgba(255, 255, 255, 0.09)",
    "--vxs-code": "#121117",
    "--vxs-card": "rgba(255, 255, 255, 0.035)",
    "--vxs-card-2": "rgba(255, 255, 255, 0.055)",
    "--vxs-chip-fill": "rgba(255, 255, 255, 0.025)",
    "--vxs-chip-border": "rgba(255, 255, 255, 0.07)",
    "--vxs-badge-fill": "rgba(255, 255, 255, 0.07)",
    "--vxs-badge-text": "rgba(255, 255, 255, 0.64)",
    "--vxs-badge-needs-fill": "rgba(226, 171, 87, 0.16)",
    "--vxs-dot-neutral": "#8a8595",
    "--vxs-dot-violet": "#9b6cff",
    "--vxs-dot-full": "#e6a15c",
    "--vxs-dot-quick": "#70c7b1",
    "--vxs-dot-research": "#6ea8fe",
    "--vxs-glow-text": "#c9b2ff",
    "--vxs-glow-shadow": "0 0 10px rgba(155, 108, 255, 0.45)",
    "--vxs-quick-text": "#9ce0cf",
    "--vxs-research-text": "#a9c8ff",
    "--vxs-terminal": "#121115",
    // accent at the default preset (#9274EC)
    "--vxs-accent": "#9274ec",
    "--vxs-accent-strong": "#7c5ce6",
    "--vxs-accent-text": "#b69ff7",
    "--vxs-running": "#a58cf2",
    "--vxs-accent-40": "rgba(146, 116, 236, 0.4)",
    "--vxs-active-fill": "rgba(182, 159, 247, 0.11)",
    "--vxs-active-border": "rgba(182, 159, 247, 0.28)",
    "--vxs-badge-accent-fill": "rgba(182, 159, 247, 0.14)",
    "--vxs-focus": "#b69ff7",
    "--vxs-ease": "cubic-bezier(0.22, 1, 0.36, 1)",
    "--vxs-ease-exit": "cubic-bezier(0.4, 0, 1, 1)",
  }
  for (const [name, value] of Object.entries(table)) {
    test(`${name} = ${value}`, () => {
      expect(get(name)).toBe(value)
    })
  }

  test("solid sidebar set", () => {
    expect(tokens).toContain('html[data-shell="signature"][data-vxs-glass="off"]')
    expect(tokens).toMatch(/--vxs-sidebar-fill:\s*#201f24/)
    expect(tokens).toMatch(/--vxs-sidebar-blur:\s*none/)
  })
})
