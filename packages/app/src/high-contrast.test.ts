import { afterEach, beforeEach, describe, expect, test } from "bun:test"

// Settings → Accessibility → High contrast mode stamps html[data-vector-high-contrast="true"] (context/settings.tsx).
// The real stylesheet is loaded into happy-dom, and the page's own inline custom properties are set as the settings
// effect sets them, so this reads what the app would paint.
const css = await Bun.file(new URL("./vector-premium.css", import.meta.url)).text()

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
]
const LINES = ["--vx-line", "--vx-line-strong", "--border-weak-base", "--border-base"]
// The dark surfaces text sits on, and the session view's own background (vector-premium.css, [data-vector-session-route]).
const SURFACES = [
  "--vx-canvas",
  "--vx-stage",
  "--vx-sidebar",
  "--vx-surface",
  "--vx-surface-raised",
  "--vx-control-hover",
]
const SESSION_BACKGROUND = "#16151b"

beforeEach(() => {
  const style = document.createElement("style")
  style.dataset.highContrastTest = ""
  style.textContent = css
  document.head.append(style)
  const root = document.documentElement
  root.style.setProperty("--vector-workspace-bg", "#1d1d1f")
  root.style.setProperty("--vector-sidebar-bg", "#242428")
  root.style.setProperty("--vector-chat-bg", "#202024")
})
afterEach(() => {
  document.head.querySelector("style[data-high-contrast-test]")?.remove()
  document.documentElement.removeAttribute("data-vector-high-contrast")
  document.documentElement.removeAttribute("style")
})

const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

function rgba(value: string) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const number = Number.parseInt(hex[1], 16)
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255, 1]
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(value)
  if (!fn) throw new Error(`Not a color: ${value}`)
  const parts = fn[1].split(",").map((part) => Number(part.trim()))
  return [parts[0], parts[1], parts[2], parts[3] ?? 1]
}

// A translucent line as it shows over the surface under it.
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

function contrast(color: string, surface: string) {
  const lighter = luminance(over(color, surface))
  const darker = luminance(over(surface, surface))
  return (Math.max(lighter, darker) + 0.05) / (Math.min(lighter, darker) + 0.05)
}

const surfaces = () => [...SURFACES.map(read), SESSION_BACKGROUND]

describe("High contrast mode", () => {
  test("raises every text color to at least 7:1 and every border to at least 3:1 on Vector's surfaces", () => {
    document.documentElement.dataset.vectorHighContrast = "true"
    for (const surface of surfaces()) {
      for (const name of TEXT)
        expect({ name, surface, ratio: contrast(read(name), surface) >= 7 }).toEqual({ name, surface, ratio: true })
      for (const name of LINES)
        expect({ name, surface, ratio: contrast(read(name), surface) >= 3 }).toEqual({ name, surface, ratio: true })
    }
  })

  test("turned off, it leaves Vector's own colors as they are", () => {
    const before = Object.fromEntries([...TEXT, ...LINES, ...SURFACES].map((name) => [name, read(name)]))
    document.documentElement.dataset.vectorHighContrast = "false"
    expect(Object.fromEntries([...TEXT, ...LINES, ...SURFACES].map((name) => [name, read(name)]))).toEqual(before)
    expect(read("--vx-text")).toBe("#ebe7ee")
    expect(read("--vx-text-muted")).toBe("#837c8a")
  })
})
