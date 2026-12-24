import { describe, expect, test } from "bun:test"
import { join } from "node:path"

/**
 * What a rule may ask with `:has()`. Chrome keeps one list of all that any `:has()` rule can change. When the answer of
 * one changes on an element, everything under that element that is on the list is styled again. Asked of `html`, the
 * session's route, the stage or the conversation, that is the page: opening a menu styled 1,931 elements instead of 87,
 * and so did every tool row that came in (docs/vector/design/signature/build/status/speed.md). So a rule asks the
 * element it dresses, its neighbour, or an attribute set where the state is known.
 */
const WIDE =
  /^(html|body)\b|#root\b|\[data-vxs-(shell|session-route|stage)\]|\[data-vector-(session-(route|split|conversation)|main-stage)\]/

const packages = join(import.meta.dir, "../../..")
const sheets = [
  "app/src/signature/**/*.css",
  "app/src/features/**/signature*.css",
  "ui/src/signature/**/*.css",
].flatMap((glob) => [...new Bun.Glob(glob).scanSync(packages)])

/** Splits where `at` says, outside brackets and quotes. */
function split(text: string, at: RegExp) {
  const parts = [""]
  let depth = 0
  for (const token of text.match(/"[^"]*"|[\s\S]/g) ?? []) {
    if (token === "(" || token === "[") depth++
    if (token === ")" || token === "]") depth--
    if (depth === 0 && at.test(token)) parts.push("")
    else parts[parts.length - 1] += token
  }
  return parts.map((part) => part.trim()).filter(Boolean)
}

/**
 * Whether a rule asks a wide element about what is in it, and then dresses something in there. That it asks for a child
 * only does not help: Chrome walks up from every change as long as any rule asks on the way.
 */
function wide(selector: string) {
  const compounds = split(selector, /[\s>+~]/)
  return compounds.some((compound, index) => {
    if (!compound.includes(":has(") || index === compounds.length - 1) return false
    // A star at the end puts every element on the list, whatever was asked.
    if (compounds.at(-1) === "*") return true
    return WIDE.test(compound)
  })
}

const rules = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)].flatMap((match) =>
    match[1]!.trim().startsWith("@") ? [] : split(match[1]!.replace(/\s+/g, " "), /,/),
  )

/** Two of the memory screens, still to be moved. They cost nothing until a dialog or the older notice was drawn. */
const KNOWN = [
  'html[data-shell="signature"]:has([data-brain="guard"] > *) [data-component="prompt-trust-banner"]',
  'html[data-shell="signature"]:has([data-brain-session="consent"]) [data-component="dialog-overlay"]',
]

describe("rules that would restyle the whole page", () => {
  test("no sheet of the new design has one", async () => {
    expect(sheets.length).toBeGreaterThan(50)
    const found = await Promise.all(
      sheets.map(async (sheet) => rules(await Bun.file(join(packages, sheet)).text()).filter(wide)),
    )
    expect(found.flat().filter((rule) => !KNOWN.includes(rule))).toEqual([])
  })

  test("they are told apart from the harmless ones", () => {
    const at = 'html[data-shell="signature"]'
    expect(
      [
        `${at}:has([data-vxs="dialog-frame"]) [data-vxs="menu"]`,
        `${at} [data-vxs-session-route]:has([data-a]:not([inert]) [data-b]) [data-vxs-header]`,
        `${at} [data-vector-session-conversation]:has([data-a], [data-b][data-live]) [data-timeline-row="Thinking"]`,
        `${at} [data-vxs="toast"]:has([data-vxs-codium="mark"]) *`,
        `${at}[data-vxs-cover="window"] [data-vxs-shell]:has(> [data-a]) > [data-vxs-stage]`,
      ].filter((rule) => !wide(rule)),
    ).toEqual([])
    expect(
      [
        `${at} [data-vxs="toast"]:has([data-vxs-codium="mark"]) [data-part="title"]`,
        `${at} [data-vxs-header]:has(+ [data-vector-session-split] > [data-a]:not([inert]))`,
        `${at} [data-vxs-stage]:has([data-a])`,
      ].filter(wide),
    ).toEqual([])
  })
})
