import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import { setTelemetryEnabled, telemetryEnabled } from "@/features/privacy/telemetry"
import type { SettingsGeneralV2 } from "./general"

// Settings → General and Accessibility on happy-dom: the real page and its shared rows, compiled with the installed
// Solid preset as the usage page's test does, against a recording platform. Only the contexts, the shell picker and
// the design system's switch, select, button and icon are replaced. This is not browser acceptance.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const contexts: { platform: object } = { platform: { platform: "web" } }
const [showStatus, setShowStatus] = solid.createSignal(false)
let General: typeof SettingsGeneralV2
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "general page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]settings-v2[\\/](general|parts[\\/]page)\.tsx$/ }, async (args) => ({
        contents:
          babel.transformSync(await Bun.file(args.path).text(), {
            filename: args.path,
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["typescript", "jsx"] },
            presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
          })?.code ?? "",
        loader: "ts",
      }))
    },
  })
  const off = () => false
  const set = () => {}
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => contexts.platform }))
  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => ({ capabilities: () => ({}), globalConfig: () => undefined }),
  }))
  mock.module("@/context/settings", () => ({
    useSettings: () => ({
      resetAll: set,
      general: {
        followup: () => "steer",
        setFollowup: set,
        stopScope: () => "turn",
        setStopScope: set,
        autoModelRouting: off,
        setAutoModelRouting: set,
        llmJudge: off,
        setLlmJudge: set,
        judgeScope: () => "thorough",
        setJudgeScope: set,
        secondOpinion: off,
        setSecondOpinion: set,
        codeReview: off,
        setCodeReview: set,
        showStatus,
        setShowStatus,
      },
      accessibility: {
        uiScale: () => 1,
        setUIScale: set,
        highContrast: off,
        setHighContrast: set,
        focusIndicators: off,
        setFocusIndicators: set,
        largerClickTargets: off,
        setLargerClickTargets: set,
      },
      appearance: { reduceAnimations: off, setReduceAnimations: set },
    }),
  }))
  mock.module("./shell-picker", () => ({
    useShellPicker: () => ({ options: () => [], selected: () => ({ id: "default", label: "Default" }), select: set }),
  }))
  mock.module("@vectordevai/ui/icon", () => ({ Icon: () => null }))
  mock.module("@vectordevai/ui/v2/switch-v2", () => ({
    Switch: (props: { checked: boolean; onChange: (value: boolean) => void }) => {
      const button = document.createElement("button")
      button.type = "button"
      button.setAttribute("role", "switch")
      solid.createRenderEffect(() => button.setAttribute("aria-checked", String(props.checked)))
      button.addEventListener("click", () => props.onChange(!props.checked))
      return button
    },
  }))
  mock.module("@vectordevai/ui/v2/select-v2", () => ({
    SelectV2: (props: {
      options: { value: string; label: string }[]
      current?: { value: string }
      onSelect: (option: { value: string; label: string } | undefined) => void
    }) => {
      const select = document.createElement("select")
      for (const option of props.options) {
        const item = document.createElement("option")
        item.value = option.value
        item.textContent = option.label
        select.append(item)
      }
      solid.createRenderEffect(() => (select.value = props.current?.value ?? ""))
      select.addEventListener("change", () =>
        props.onSelect(props.options.find((option) => option.value === select.value)),
      )
      return select
    },
  }))
  mock.module("@vectordevai/ui/v2/button-v2", () => ({
    ButtonV2: (props: { onClick?: () => void; children?: JSX.Element }) => {
      const button = document.createElement("button")
      button.type = "button"
      button.addEventListener("click", () => props.onClick?.())
      web.insert(button, () => props.children)
      return button
    },
  }))
  General = (await import("./general")).SettingsGeneralV2
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount(platform: object, section: "general" | "accessibility") {
  contexts.platform = platform
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => solid.createComponent(General, { section }), host))
  const row = (title: string) =>
    [...host.querySelectorAll(".settings-v2-row-modern")].find(
      (item) => item.querySelector(".settings-v2-row-title")?.textContent === title,
    )
  return {
    host,
    row,
    toggle: (title: string) => row(title)?.querySelector<HTMLButtonElement>('[role="switch"]') ?? undefined,
  }
}

async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 200 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 1))
  expect(done()).toBe(true)
}

const PINCH = "settings.general.row.pinchZoom.title"

describe("Settings → Accessibility", () => {
  test("the desktop shows Pinch to zoom with its saved value, and turning it on saves it", async () => {
    const saved: boolean[] = []
    const read = Promise.resolve(false)
    const page = mount(
      {
        platform: "desktop",
        os: "linux",
        getPinchZoomEnabled: () => read,
        setPinchZoomEnabled: async (enabled: boolean) => {
          saved.push(enabled)
        },
      },
      "accessibility",
    )
    await until(() => Boolean(page.toggle(PINCH)))
    await read
    expect(page.row(PINCH)?.textContent).toContain("settings.general.row.pinchZoom.description")
    expect(page.toggle(PINCH)?.getAttribute("aria-checked")).toBe("false")
    page.toggle(PINCH)!.click()
    await until(() => saved.length === 1)
    expect(saved).toEqual([true])
    expect(page.toggle(PINCH)?.getAttribute("aria-checked")).toBe("true")
  })

  test("a setting the desktop could not save switches back", async () => {
    const saved: boolean[] = []
    const page = mount(
      {
        platform: "desktop",
        getPinchZoomEnabled: async () => true,
        setPinchZoomEnabled: async (enabled: boolean) => {
          saved.push(enabled)
          throw new Error("store is read-only")
        },
      },
      "accessibility",
    )
    await until(() => page.toggle(PINCH)?.getAttribute("aria-checked") === "true")
    page.toggle(PINCH)!.click()
    // The switch turns off at once and asks the desktop to save that; the refusal arrives later and turns it back on.
    expect(saved).toEqual([false])
    expect(page.toggle(PINCH)?.getAttribute("aria-checked")).toBe("false")
    await until(() => page.toggle(PINCH)?.getAttribute("aria-checked") === "true")
  })

  test("the web app, which cannot zoom natively, has no Pinch to zoom row", async () => {
    const page = mount({ platform: "web" }, "accessibility")
    await until(() => page.host.textContent?.includes("Display and motion") === true)
    expect(page.row(PINCH)).toBeUndefined()
  })
})

describe("Settings → General: restoring the defaults", () => {
  test("turns crash diagnostics off, on the page and on the device, and says the preferences are restored", () => {
    const title = "Share crash diagnostics"
    setTelemetryEnabled(true)
    cleanups.push(() => localStorage.clear())
    const page = mount({ platform: "web" }, "general")
    expect(page.toggle(title)?.getAttribute("aria-checked")).toBe("true")
    ;[...page.host.querySelectorAll("button")]
      .find((button) => button.textContent === "Restore default settings")!
      .click()
    expect(page.toggle(title)?.getAttribute("aria-checked")).toBe("false")
    expect(telemetryEnabled()).toBe(false)
    expect(page.host.textContent).toContain("Vector preferences restored.")
  })
})

describe("Settings → General: the session header", () => {
  // The header hides its Status button until this is on, and no other page offers the switch.
  test("Server status shows the header's Status button, off until the user turns it on", () => {
    const title = "settings.general.row.showStatus.title"
    cleanups.push(() => setShowStatus(false))
    const page = mount({ platform: "web" }, "general")
    expect(page.row(title)?.textContent).toContain("settings.general.row.showStatus.description")
    expect(page.toggle(title)?.getAttribute("aria-checked")).toBe("false")
    page.toggle(title)!.click()
    expect(showStatus()).toBe(true)
    expect(page.toggle(title)?.getAttribute("aria-checked")).toBe("true")
  })
})

const BACKGROUND = "settings.general.background.row.title"

describe("Settings → General: what Vector does when its last window closes", () => {
  function desktop(read: Promise<string | undefined>, save: (mode: string) => Promise<void>) {
    return { platform: "desktop", os: "windows", getBackgroundMode: () => read, setBackgroundMode: save }
  }
  const select = (page: ReturnType<typeof mount>) => page.row(BACKGROUND)?.querySelector("select") ?? undefined
  const choose = (page: ReturnType<typeof mount>, mode: string) => {
    select(page)!.value = mode
    select(page)!.dispatchEvent(new Event("change"))
  }

  test("the desktop shows the saved choice with what it does, and choosing Never saves it and says so", async () => {
    const saved: string[] = []
    const read = Promise.resolve("always")
    const page = mount(
      desktop(read, async (mode) => {
        saved.push(mode)
      }),
      "general",
    )
    await until(() => Boolean(select(page)))
    await read
    expect(page.host.textContent).toContain("settings.general.background.title")
    expect([...select(page)!.options].map((option) => option.textContent)).toEqual([
      "settings.general.background.option.auto",
      "settings.general.background.option.always",
      "settings.general.background.option.never",
    ])
    await until(() => select(page)?.value === "always")
    expect(page.row(BACKGROUND)?.textContent).toContain("settings.general.background.always.description")
    choose(page, "never")
    await until(() => saved.length === 1)
    expect(saved).toEqual(["never"])
    expect(select(page)?.value).toBe("never")
    expect(page.row(BACKGROUND)?.textContent).toContain("settings.general.background.never.description")
  })

  test("a choice the desktop could not save goes back and says why", async () => {
    const read = Promise.resolve("auto")
    const page = mount(
      desktop(read, async () => {
        throw new Error("store is read-only")
      }),
      "general",
    )
    await until(() => Boolean(select(page)))
    await read
    choose(page, "always")
    await until(
      () => page.host.querySelector('[role="status"]')?.textContent === "settings.general.background.saveFailed",
    )
    expect(select(page)?.value).toBe("auto")
    expect(page.row(BACKGROUND)?.textContent).toContain("settings.general.background.auto.description")
  })

  // Without a tray, Vector quits or stays as it did before background mode whatever the choice, and each choice's
  // description promises a tray, so main answers no choice and the card stays away.
  test("a desktop whose tray could not start has no Background card", async () => {
    const read = Promise.resolve(undefined)
    const page = mount(
      desktop(read, async () => {}),
      "general",
    )
    await until(() => page.host.textContent?.includes("Terminal") === true)
    await read
    // The card waits for main's answer, so give its render a turn after the read.
    await new Promise((resolve) => setTimeout(resolve, 1))
    expect(page.row(BACKGROUND)).toBeUndefined()
    expect(page.host.textContent).not.toContain("settings.general.background.title")
  })

  test("the web app, which has no window to keep running, has no Background card", async () => {
    const page = mount({ platform: "web" }, "general")
    await until(() => page.host.textContent?.includes("Terminal") === true)
    expect(page.row(BACKGROUND)).toBeUndefined()
    expect(page.host.textContent).not.toContain("settings.general.background.title")
  })
})
