import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { SettingsNotificationsV2 } from "./notifications"

// Settings → Notifications on happy-dom: the real page and its shared rows, compiled with the installed Solid preset as
// the General page's test does, against settings held in signals. Only the contexts, the sample player and the design
// system's switch, select and icon are replaced. This is not browser acceptance.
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

const previews: (string | undefined)[] = []
let Notifications: typeof SettingsNotificationsV2
let settings: ReturnType<typeof createSettings>
const cleanups: (() => void)[] = []

/** The preferences the page reads and writes, with the defaults context/settings.tsx gives a new install. */
function createSettings() {
  const value = <T,>(initial: T) => {
    const [get, set] = solid.createSignal(initial)
    return { get, set: (next: T) => void set(() => next) }
  }
  const agent = value(true)
  const permissions = value(true)
  const errors = value(false)
  const soundEffects = value(true)
  const sounds = {
    agentEnabled: value(true),
    agent: value("staplebops-01"),
    permissionsEnabled: value(true),
    permissions: value("staplebops-02"),
    errorsEnabled: value(true),
    errors: value("nope-03"),
  }
  // As context/settings.tsx does: Sound effects gates every category's sound.
  const gated = (enabled: { get: () => boolean }) => () => enabled.get() && soundEffects.get()
  return {
    state: { permissions, soundEffects, sounds },
    context: {
      notifications: {
        agent: agent.get,
        setAgent: agent.set,
        permissions: permissions.get,
        setPermissions: permissions.set,
        errors: errors.get,
        setErrors: errors.set,
        soundEffects: soundEffects.get,
        setSoundEffects: soundEffects.set,
        event: () => true,
        setEvent: () => {},
        quietHours: () => null,
        setQuietHours: () => {},
      },
      sounds: {
        agentEnabled: gated(sounds.agentEnabled),
        setAgentEnabled: sounds.agentEnabled.set,
        agent: sounds.agent.get,
        setAgent: sounds.agent.set,
        permissionsEnabled: gated(sounds.permissionsEnabled),
        setPermissionsEnabled: sounds.permissionsEnabled.set,
        permissions: sounds.permissions.get,
        setPermissions: sounds.permissions.set,
        errorsEnabled: gated(sounds.errorsEnabled),
        setErrorsEnabled: sounds.errorsEnabled.set,
        errors: sounds.errors.get,
        setErrors: sounds.errors.set,
      },
    },
  }
}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "notifications page Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]settings-v2[\\/](notifications|parts[\\/]page)\.tsx$/ }, async (args) => ({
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
  const sound = await import("@/utils/sound")
  mock.module("@/utils/sound", () => ({ ...sound, previewSound: (id: string | undefined) => previews.push(id) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "desktop" }) }))
  mock.module("@/context/settings", () => ({ useSettings: () => settings.context }))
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
  Notifications = (await import("./notifications")).SettingsNotificationsV2
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  previews.length = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount() {
  settings = createSettings()
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => solid.createComponent(Notifications, {}), host))
  const row = (title: string) =>
    [...host.querySelectorAll(".settings-v2-row-modern")].find(
      (item) => item.querySelector(".settings-v2-row-title")?.textContent === title,
    )
  return {
    host,
    row,
    toggle: (title: string) => row(title)?.querySelector<HTMLButtonElement>('[role="switch"]') ?? undefined,
    select: (title: string) => row(title)?.querySelector("select") ?? undefined,
    choose(title: string, value: string) {
      const select = row(title)!.querySelector("select")!
      select.value = value
      select.dispatchEvent(new Event("change"))
    },
  }
}

const PERMISSION_NOTIFICATIONS = "settings.notifications.advanced.permissions.title"
const AGENT_SOUND = "settings.notifications.advanced.sound.agent"
const PERMISSION_SOUND = "settings.notifications.advanced.sound.permissions"
const ERROR_SOUND = "settings.notifications.advanced.sound.errors"

describe("Settings → Notifications → Advanced", () => {
  test("Permission notifications shows the saved preference and turns it off", () => {
    const page = mount()
    expect(page.host.textContent).toContain("settings.notifications.advanced.title")
    expect(page.row(PERMISSION_NOTIFICATIONS)?.textContent).toContain(
      "settings.general.notifications.permissions.description",
    )
    expect(page.toggle(PERMISSION_NOTIFICATIONS)?.getAttribute("aria-checked")).toBe("true")
    page.toggle(PERMISSION_NOTIFICATIONS)!.click()
    expect(settings.state.permissions.get()).toBe(false)
    expect(page.toggle(PERMISSION_NOTIFICATIONS)?.getAttribute("aria-checked")).toBe("false")
  })

  test("each alert shows the sound it plays, and choosing another saves it and plays a sample", () => {
    const page = mount()
    expect(page.select(AGENT_SOUND)?.value).toBe("staplebops-01")
    expect(page.select(PERMISSION_SOUND)?.value).toBe("staplebops-02")
    expect(page.select(ERROR_SOUND)?.value).toBe("nope-03")
    const labels = [...page.select(ERROR_SOUND)!.options].map((option) => option.textContent)
    expect(labels[0]).toBe("sound.option.none")
    expect(labels).toContain("sound.option.yup06")
    page.choose(PERMISSION_SOUND, "yup-02")
    expect(settings.state.sounds.permissions.get()).toBe("yup-02")
    expect(settings.state.sounds.permissionsEnabled.get()).toBe(true)
    expect(page.select(PERMISSION_SOUND)?.value).toBe("yup-02")
    expect(previews).toEqual(["yup-02"])
  })

  test("None silences one alert and keeps the others; choosing a sound again turns it back on", () => {
    const page = mount()
    page.choose(ERROR_SOUND, "none")
    expect(settings.state.sounds.errorsEnabled.get()).toBe(false)
    expect(settings.state.sounds.errors.get()).toBe("nope-03")
    expect(page.select(ERROR_SOUND)?.value).toBe("none")
    expect(settings.state.sounds.agentEnabled.get()).toBe(true)
    expect(settings.state.sounds.permissionsEnabled.get()).toBe(true)
    page.choose(ERROR_SOUND, "alert-04")
    expect(settings.state.sounds.errorsEnabled.get()).toBe(true)
    expect(settings.state.sounds.errors.get()).toBe("alert-04")
    expect(previews).toEqual([undefined, "alert-04"])
  })

  test("with Sound effects off, the page says no alert plays a sound instead of offering choices", () => {
    const page = mount()
    page.toggle("Sound effects")!.click()
    expect(settings.state.soundEffects.get()).toBe(false)
    expect(page.row(AGENT_SOUND)).toBeUndefined()
    expect(page.host.textContent).toContain("settings.notifications.advanced.soundsOff")
    expect(settings.state.sounds.agentEnabled.get()).toBe(true)
    page.toggle("Sound effects")!.click()
    expect(page.select(AGENT_SOUND)?.value).toBe("staplebops-01")
  })
})
