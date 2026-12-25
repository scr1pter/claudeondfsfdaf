import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import path from "node:path"
import { vectorModernTheme } from "@vectordevai/ui/theme/default-themes"
import { resolveThemeVariant, themeToCss } from "@vectordevai/ui/theme/resolve"
import { resolveThemeVariantV2, themeV2ToCss } from "@vectordevai/ui/theme/v2/resolve"

// Settings → Accessibility → High contrast mode stamps html[data-vector-high-contrast="true"] (context/settings.tsx).
// Vector's stylesheet and Settings' own are loaded into happy-dom with the :root style the theme provider writes for
// Vector's theme in dark (ui theme/context.tsx, applyThemeCss), and the page's inline custom properties are set as the
// settings effect sets them, so this reads what the app would paint.
const SOURCE = import.meta.dir
const STYLESHEETS = [
  "vector-premium.css",
  "components/settings-v2/settings-workspace.css",
  "components/settings-v2/settings-memory.css",
  "components/settings-v2/settings-roadmap.css",
]
const css = (await Promise.all(STYLESHEETS.map((file) => Bun.file(path.join(SOURCE, file)).text()))).join("\n")
const dark = vectorModernTheme.dark
const themeStyle = `:root {
  ${themeToCss(resolveThemeVariant(dark, true))}
  ${themeV2ToCss(resolveThemeVariantV2(dark, true))}
}`

// Vector's text and line tokens, the theme's, and the v2 components' (Settings, dialogs, the permission dock).
const TEXT = [
  "--vx-text",
  "--vx-text-subtle",
  "--vx-text-muted",
  "--vx-workspace-text-primary",
  "--vx-workspace-text-secondary",
  "--vx-workspace-text-tertiary",
  "--text-strong",
  "--text-base",
  "--text-weak",
  "--text-weaker",
  "--v2-text-text-base",
  "--v2-text-text-muted",
  "--v2-text-text-faint",
]
const LINES = [
  "--vx-line",
  "--vx-line-strong",
  "--border-weak-base",
  "--border-base",
  "--v2-border-border-muted",
  "--v2-border-border-base",
  "--v2-border-border-strong",
]
const FOCUS = ["--border-focus", "--border-interactive-focus", "--v2-border-border-focus"]
// Settings' own tokens, set on its workspace (settings-workspace.css).
const SETTINGS_TEXT = ["--settings-text", "--settings-muted", "--settings-faint"]
const SETTINGS_LINES = ["--settings-line", "--settings-line-strong"]
// The dark surfaces text sits on: Vector's, the v2 components' and Settings'. The session view paints its own.
const SURFACES = [
  "--vx-canvas",
  "--vx-stage",
  "--vx-sidebar",
  "--vx-surface",
  "--vx-surface-raised",
  "--vx-control-hover",
  "--v2-background-bg-deep",
  "--v2-background-bg-base",
  "--v2-background-bg-layer-01",
  "--v2-background-bg-layer-02",
  "--v2-background-bg-layer-03",
]
const SETTINGS_SURFACES = ["--settings-bg", "--settings-sidebar", "--settings-control", "--settings-control-hover"]

const elements: { settings?: HTMLElement; session?: HTMLElement } = {}

beforeEach(() => {
  for (const text of [css, themeStyle]) {
    const style = document.createElement("style")
    style.dataset.highContrastTest = ""
    style.textContent = text
    document.head.append(style)
  }
  const root = document.documentElement
  root.style.setProperty("--vector-workspace-bg", "#1d1d1f")
  root.style.setProperty("--vector-sidebar-bg", "#242428")
  root.style.setProperty("--vector-chat-bg", "#202024")
  elements.settings = document.createElement("div")
  elements.settings.className = "settings-v2-workspace"
  elements.session = document.createElement("div")
  elements.session.dataset.vectorSessionRoute = ""
  document.body.append(elements.settings, elements.session)
})
afterEach(() => {
  for (const style of document.head.querySelectorAll("style[data-high-contrast-test]")) style.remove()
  document.body.replaceChildren()
  document.documentElement.removeAttribute("data-vector-high-contrast")
  document.documentElement.removeAttribute("style")
})

// A custom property as the element resolves it, following var() to what the element or the page defines.
function read(name: string, element: Element = document.documentElement): string {
  const value = getComputedStyle(element).getPropertyValue(name).trim()
  const reference = /^var\((--[\w-]+)\)$/.exec(value)
  if (reference) return read(reference[1], element)
  if (value || element === document.documentElement) return value
  return read(name, document.documentElement)
}

function rgba(value: string) {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value)
  if (hex) {
    const number = Number.parseInt(hex[1], 16)
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255, hex[2] ? Number.parseInt(hex[2], 16) / 255 : 1]
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(value)
  if (!fn) throw new Error(`Not a color: ${value}`)
  const parts = fn[1].split(",").map((part) => Number(part.trim()))
  return [parts[0], parts[1], parts[2], parts[3] ?? 1]
}

// A translucent colour as it shows over the surface under it.
function over(color: string, surface: string) {
  const top = rgba(color)
  const bottom = rgba(surface)
  return [0, 1, 2].map((index) => top[index] * top[3] + bottom[index] * (1 - top[3]))
}

function luminance(channels: number[]) {
  const [red, green, blue] = channels.map((channel) => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

// The contrast of two colours as both show over one surface; the second is the surface itself unless given.
function contrast(color: string, surface: string, under = surface) {
  const lighter = luminance(over(color, surface))
  const darker = luminance(over(under, surface))
  return (Math.max(lighter, darker) + 0.05) / (Math.min(lighter, darker) + 0.05)
}

const surfaces = () => [
  ...SURFACES.map((name) => read(name)),
  ...SETTINGS_SURFACES.map((name) => read(name, elements.settings)),
  read("--vector-workspace-bg", elements.session),
]

// Each token at least `ratio` against each surface, reported by name so a failure says which.
function expectAtLeast(ratio: number, names: string[], element?: Element) {
  for (const surface of surfaces())
    for (const name of names)
      expect({ name, surface, ok: contrast(read(name, element), surface) >= ratio }).toEqual({
        name,
        surface,
        ok: true,
      })
}

// Every white text utility the app's markup writes (Tailwind's text-white/NN), with the variant before it.
async function whiteText() {
  const used = new Set<string>()
  for await (const file of new Bun.Glob("**/*.tsx").scan({ cwd: SOURCE })) {
    if (file.endsWith(".test.tsx")) continue
    const text = await Bun.file(path.join(SOURCE, file)).text()
    for (const match of text.matchAll(/(?<![\w/:-])((?:[\w-]+:)*)text-white\/(\[[^\]]*\]|\d+)/g)) used.add(match[0])
  }
  return [...used].toSorted()
}

const STATES: Record<string, string> = {
  "hover:": ":hover",
  "focus-within:": ":focus-within",
  "placeholder:": "::placeholder",
}

// Each classList toggle in the app's markup, once from each side: the classes one key paints, beside those of the key
// whose condition is its negation (mode() === "swarm" beside mode() !== "swarm", or enabled() beside !enabled()).
async function toggles() {
  const found: { classes: string[]; other: string[] }[] = []
  const negate = (condition: string) =>
    condition.includes(" === ") ? condition.replace(" === ", " !== ") : `!${condition}`
  for await (const file of new Bun.Glob("**/*.tsx").scan({ cwd: SOURCE })) {
    if (file.endsWith(".test.tsx")) continue
    const text = await Bun.file(path.join(SOURCE, file)).text()
    found.push(
      ...[...text.matchAll(/classList=\{\{([\s\S]*?)\}\}/g)].flatMap((list) => {
        const keys = [...list[1].matchAll(/"([^"]*)"\s*:\s*((?:[^,"]|"[^"]*")+)/g)].map((key) => ({
          classes: key[1].split(/\s+/),
          condition: key[2].trim(),
        }))
        return keys.flatMap((key) =>
          keys
            .filter((other) => other.condition === negate(key.condition) || key.condition === negate(other.condition))
            .map((other) => ({ classes: key.classes, other: other.classes })),
        )
      }),
    )
  }
  return found
}

const selector = (name: string) => `.${name.replace(/[^\w-]/g, "\\$&")}`

// Each plain one as Tailwind paints it, so one the stylesheet misses keeps its own colour: an arbitrary colour
// (text-[color:var(--vx-purple-bright)]) as its value, and a white at its opacity. This theme resets --color-*, so the
// app's Tailwind paints no white and that text shows what it inherits; a white is painted anyway, so one the stylesheet
// misses fails on its own faint colour.
function paintAsTailwind(names: string[]) {
  const utilities = document.createElement("style")
  utilities.dataset.highContrastTest = ""
  utilities.textContent = names
    .flatMap((name) => {
      const alpha = /^text-white\/(\d+)$/.exec(name)
      if (alpha) return [`${selector(name)} { color: rgba(255, 255, 255, ${Number(alpha[1]) / 100}); }`]
      const value = /^text-\[color:(.+)\]$/.exec(name)
      return value ? [`${selector(name)} { color: ${value[1].replaceAll("_", " ")}; }`] : []
    })
    .join("\n")
  document.head.prepend(utilities)
}

// The colour a white text utility shows: a plain one as painted, and one shown only while hovered, focused or empty
// as the stylesheet raises that state, or else as Tailwind paints it. happy-dom does not match :hover, so the state's
// rule is looked up rather than matched.
function paint(name: string) {
  const element = document.createElement("span")
  document.body.append(element)
  const variant = /^((?:[\w-]+:)*)/.exec(name)?.[1] ?? ""
  if (variant === "") {
    element.className = name
    return getComputedStyle(element).color
  }
  const state = `html[data-vector-high-contrast="true"] ${selector(name)}${STATES[variant]}`
  const raised = [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .find((rule) => rule instanceof CSSStyleRule && rule.selectorText.split(",").some((part) => part.trim() === state))
  element.style.color =
    raised instanceof CSSStyleRule
      ? raised.style.getPropertyValue("color")
      : `rgba(255, 255, 255, ${Number(/\/(\d+)$/.exec(name)?.[1]) / 100})`
  return getComputedStyle(element).color
}

describe("High contrast mode", () => {
  test("raises Vector's, the theme's and the v2 text tokens to at least 7:1, lines to 3:1 and focus to 4.5:1", () => {
    document.documentElement.dataset.vectorHighContrast = "true"
    expectAtLeast(7, TEXT)
    expectAtLeast(3, LINES)
    expectAtLeast(4.5, FOCUS)
  })

  test("raises Settings' own text and lines the same way", () => {
    document.documentElement.dataset.vectorHighContrast = "true"
    expectAtLeast(7, SETTINGS_TEXT, elements.settings)
    expectAtLeast(3, SETTINGS_LINES, elements.settings)
  })

  test("raises each white text utility the markup writes that is too faint for 7:1", async () => {
    const used = await whiteText()
    // An arbitrary opacity (text-white/[0.42]) has no rule here; markup uses the steps the stylesheet raises.
    expect(used.filter((name) => name.includes("["))).toEqual([])
    document.documentElement.dataset.vectorHighContrast = "true"
    const faint = used.filter((name) => {
      const alpha = /\/(\d+)$/.exec(name)
      return (
        !alpha || surfaces().some((surface) => contrast(`rgba(255, 255, 255, ${Number(alpha[1]) / 100})`, surface) < 7)
      )
    })
    expect(faint.length).toBeGreaterThan(0)
    paintAsTailwind(faint)
    for (const name of faint) {
      const variant = /^((?:[\w-]+:)*)/.exec(name)?.[1] ?? ""
      // A plain one is read as painted; one shown only while hovered, focused or empty is found in the stylesheet.
      if (variant === "") {
        const element = document.createElement("span")
        element.className = name
        document.body.append(element)
        const color = getComputedStyle(element).color
        expect({ name, raised: surfaces().every((surface) => contrast(color, surface) >= 7) }).toEqual({
          name,
          raised: true,
        })
        continue
      }
      expect({ name, covered: css.includes(`${selector(name)}${STATES[variant] ?? "?"}`) }).toEqual({
        name,
        covered: true,
      })
    }
  })

  test("never shows hover or selected text dimmer than the raised text beside it", async () => {
    // Markup marks hover and selection with a whiter white than the text at rest (text-white/50 hover:text-white/78,
    // or text-white/88 on the selected option beside text-white/50), and a heading with a whiter white than the text
    // under it. So each whiter white must still show at least as bright as every fainter one once that is raised.
    const used = await whiteText()
    document.documentElement.dataset.vectorHighContrast = "true"
    paintAsTailwind(used)
    const painted = used.map((name) => ({ name, alpha: Number(/\/(\d+)$/.exec(name)?.[1]), color: paint(name) }))
    expect(painted.some((item) => item.name.startsWith("hover:"))).toBe(true)
    const dimmer = surfaces().flatMap((surface) =>
      painted.flatMap((whiter) =>
        painted
          .filter(
            (fainter) =>
              fainter.alpha < whiter.alpha &&
              luminance(over(whiter.color, surface)) < luminance(over(fainter.color, surface)),
          )
          .map((fainter) => `${whiter.name} shows dimmer than ${fainter.name} on ${surface}`),
      ),
    )
    expect(dimmer).toEqual([])
  })

  test("never shows a selected option's own colour dimmer than the raised white of the option it toggles with", async () => {
    // A toggle marks its selected option with a colour of its own (text-[color:var(--vx-purple-bright)]) and the other
    // with a white raised here (text-white/48), so that colour must show at least as bright as the raised white.
    const beside = (await toggles()).flatMap((toggle) =>
      toggle.classes
        .filter((name) => /^text-\[color:.+\]$/.test(name))
        .flatMap((name) =>
          toggle.other.filter((base) => /^text-white\/\d+$/.test(base)).map((base) => ({ name, base })),
        ),
    )
    expect(beside.length).toBeGreaterThan(0)
    document.documentElement.dataset.vectorHighContrast = "true"
    paintAsTailwind(beside.flatMap((pair) => [pair.name, pair.base]))
    const dimmer = surfaces().flatMap((surface) =>
      beside
        .filter((pair) => luminance(over(paint(pair.name), surface)) < luminance(over(paint(pair.base), surface)))
        .map((pair) => `${pair.name} shows dimmer than ${pair.base} on ${surface}`),
    )
    expect(dimmer).toEqual([])
  })

  test("leaves the fills under bars and badges dark, so a progress bar's fill stays clear of its track", () => {
    const fill = () => read("--v2-text-text-muted")
    const track = () => read("--vx-track")
    const settings = read("--settings-bg", elements.settings)
    const before = contrast(fill(), settings, track())
    document.documentElement.dataset.vectorHighContrast = "true"
    expect(contrast(fill(), settings, track())).toBeGreaterThan(before)
    expect(contrast(fill(), settings, track())).toBeGreaterThanOrEqual(7)
    for (const name of ["settings-memory-progress", "settings-roadmap-bar", "settings-roadmap-badge"]) {
      const element = document.createElement("span")
      element.className = name
      elements.settings?.append(element)
      expect({ name, background: getComputedStyle(element).backgroundColor }).toEqual({ name, background: track() })
    }
  })

  test("turned off, it leaves Vector's own colors as they are", () => {
    const names = [...TEXT, ...LINES, ...FOCUS, ...SURFACES]
    const settingsNames = [...SETTINGS_TEXT, ...SETTINGS_LINES, ...SETTINGS_SURFACES]
    const snapshot = () => ({
      page: Object.fromEntries(names.map((name) => [name, read(name)])),
      settings: Object.fromEntries(settingsNames.map((name) => [name, read(name, elements.settings)])),
    })
    const before = snapshot()
    document.documentElement.dataset.vectorHighContrast = "false"
    expect(snapshot()).toEqual(before)
    expect(read("--vx-text")).toBe("#ebe7ee")
    expect(read("--vx-text-muted")).toBe("#837c8a")
    expect(read("--v2-text-text-faint")).toBe("#808080ff")
    expect(read("--settings-faint", elements.settings)).toBe("rgba(205, 193, 213, 0.39)")
  })
})

// The Signature shell has tokens of its own (ui signature/tokens.css). High contrast raises them the same way, and so
// does an operating system that asks for more contrast.
describe("High contrast mode in the Signature shell", () => {
  const tokens = path.join(SOURCE, "../../ui/src/signature/tokens.css")
  const TEXT = ["--vxs-text", "--vxs-text-row", "--vxs-text-2", "--vxs-text-3"]
  const LINES = [
    "--vxs-edge",
    "--vxs-hairline",
    "--vxs-hairline-strong",
    "--vxs-raised-border",
    "--vxs-live-border",
    "--vxs-chip-border",
    "--vxs-active-border",
    "--vxs-connector",
  ]
  const SURFACES = [
    "--vxs-main",
    "--vxs-sidebar",
    "--vxs-raised",
    "--vxs-menu",
    "--vxs-tooltip-bg",
    "--vxs-code",
    "--vxs-terminal",
    "--vxs-viewport",
  ]

  beforeEach(async () => {
    const style = document.createElement("style")
    style.dataset.highContrastTest = ""
    style.textContent = await Bun.file(tokens).text()
    document.head.append(style)
    document.documentElement.dataset.shell = "signature"
  })
  afterEach(() => {
    document.documentElement.removeAttribute("data-shell")
  })

  const failures = (ratio: number, names: string[], under: string[]) =>
    under.flatMap((surface) =>
      names.flatMap((name) => (contrast(read(name), surface) >= ratio ? [] : [`${name} on ${surface}`])),
    )
  const hex = (channels: number[]) => `rgb(${channels.join(", ")})`

  test("raises text to at least 7:1, lines to 3:1 and focus to 4.5:1", () => {
    document.documentElement.dataset.vectorHighContrast = "true"
    const solid = SURFACES.map((name) => read(name))
    expect(failures(7, TEXT, solid)).toEqual([])
    expect(failures(3, LINES, solid)).toEqual([])
    expect(failures(4.5, ["--vxs-focus"], solid)).toEqual([])
    // A selected row lies on the surface under it.
    const selected = ["--vxs-main", "--vxs-sidebar"].map((name) => hex(over(read("--vxs-row-selected"), read(name))))
    expect(failures(7, TEXT, selected)).toEqual([])
    // Nothing shows through the sidebar that text would have to stand out from.
    expect(read("--vxs-sidebar-fill")).toBe(read("--vxs-sidebar"))
  })

  test("keeps the order of the text steps", () => {
    document.documentElement.dataset.vectorHighContrast = "true"
    const steps = [...TEXT, "--vxs-text-disabled"].map((name) => contrast(read(name), read("--vxs-main")))
    expect(steps).toEqual(steps.toSorted((a, b) => b - a))
    expect(new Set(steps).size).toBe(steps.length)
  })

  test("leaves the track of meters and rings dark, so their fill stays clear of it", async () => {
    const fills = ["--vxs-accent", "--vxs-needs", "--vxs-failed", "--vxs-text-3"]
    const onTrack = () =>
      ["--vxs-main", "--vxs-raised"].flatMap((surface) => {
        const track = hex(over(read("--vxs-track"), read(surface)))
        return fills.map((name) => contrast(read(name), track))
      })
    const before = onTrack()
    document.documentElement.dataset.vectorHighContrast = "true"
    onTrack().forEach((ratio, index) => expect(ratio).toBeGreaterThanOrEqual(before[index]!))
    // Each of them is drawn with that token.
    const drawn = await Promise.all(
      [
        ["footer/account-popover.css", /\[role="meter"\] \{[^}]*background: var\(--vxs-track\)/],
        ["footer/account-popover.css", /\[data-part="days"\] > span \{[^}]*background: var\(--vxs-track\)/],
        ["glyphs.tsx", /<circle[^>]*stroke="var\(--vxs-track\)"/],
        ["../composer/chips.css", /\[data-part="track"\] \{[^}]*stroke: var\(--vxs-track\)/],
        ["../composer/chips.css", /\[data-vxs-part="ring-track"\] \{[^}]*stroke: var\(--vxs-track\)/],
      ].map(async ([file, rule]) =>
        new RegExp(rule!).test(await Bun.file(path.join(SOURCE, "signature/sidebar", String(file))).text()),
      ),
    )
    expect(drawn).toEqual([true, true, true, true, true])
  })

  test("the keyboard's place gets a wider ring, and a line on a menu's row", () => {
    expect(read("--vxs-focus-width")).toBe("2px")
    expect(read("--vxs-menu-active-shadow")).toBe("none")
    document.documentElement.dataset.vectorHighContrast = "true"
    expect(read("--vxs-focus-width")).toBe("3px")
    expect(read("--vxs-menu-active-shadow")).toBe(read("--vxs-row-selected-shadow"))
  })

  test("every list that the arrow keys walk draws that line", async () => {
    const drawn = await Promise.all(
      [
        ["../ui/src/signature/recipes/menu.css", /box-shadow: var\(--vxs-menu-active-shadow\)/],
        ["src/signature/header/header.css", /branch-create"\]\[data-active\] \{[^}]*var\(--vxs-menu-active-shadow\)/],
        [
          "src/signature/composer/model-picker/model-picker.css",
          /\[data-nav="key"\][^{]*\[data-active\] \{[^}]*var\(--vxs-menu-active-shadow\)/,
        ],
      ].map(async ([file, rule]) =>
        new RegExp(rule!).test(await Bun.file(path.join(SOURCE, "..", String(file))).text()),
      ),
    )
    expect(drawn).toEqual([true, true, true])
  })

  test("a system that asks for more contrast gets the same values", async () => {
    const css = (await Bun.file(tokens).text()).replace(/\/\*[\s\S]*?\*\//g, "")
    const values = (pattern: RegExp) =>
      [...(pattern.exec(css)?.[1] ?? "").matchAll(/(--vxs-[\w-]+):\s*([^;]+);/g)].map(
        (match) => `${match[1]}: ${match[2].replace(/\s+/g, " ")}`,
      )
    const setting = values(/html\[data-shell="signature"\]\[data-vector-high-contrast="true"\]\s*\{([^}]*)\}/)
    expect(setting.length).toBeGreaterThan(TEXT.length + LINES.length)
    expect(values(/@media \(prefers-contrast: more\)\s*\{\s*html\[data-shell="signature"\]\s*\{([^}]*)\}/)).toEqual(
      setting,
    )
  })

  test("without it, the count beside a pane in the Panels menu reads on a row under the pointer", async () => {
    const css = await Bun.file(path.join(SOURCE, "signature/session/panel-host.css")).text()
    const rule = (selector: string) =>
      new RegExp(`${selector}[^{}]*\\[data-slot="count"\\]\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? ""
    const value = (block: string, name: string) => new RegExp(`(?:^|;)\\s*${name}:\\s*([^;]+)`).exec(block)?.[1] ?? ""
    const color = (block: string) => read(/^var\((--[\w-]+)\)$/.exec(value(block, "color"))?.[1] ?? "")
    const plain = rule(`data-kind="panes"\\], \\[data-vxs-panels-menu\\]\\)`)
    const pointed = rule(`\\[data-vxs-panels-menu\\]\\s*\\[data-vxs="menu-item"\\]\\[data-highlighted\\]`)
    // The count stands on a ground of its own, over the row's.
    const ground = (row: string) => hex(over(value(plain, "background"), row))
    const menu = read("--vxs-menu")
    expect(contrast(color(plain), ground(menu))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(color(pointed), ground(hex(over(read("--vxs-row-hover"), menu))))).toBeGreaterThanOrEqual(4.5)
  })

  test("turned off, it leaves the boards' colours as they are", () => {
    const names = [...TEXT, ...LINES, ...SURFACES, "--vxs-row-selected", "--vxs-focus"]
    const before = names.map((name) => read(name))
    document.documentElement.dataset.vectorHighContrast = "false"
    expect(names.map((name) => read(name))).toEqual(before)
    expect(read("--vxs-text-3")).toBe("#95929c")
    expect(read("--vxs-hairline")).toBe("rgba(255, 255, 255, 0.07)")
  })
})
