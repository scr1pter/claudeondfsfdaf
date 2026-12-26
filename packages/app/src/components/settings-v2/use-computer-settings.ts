import { createMemo, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { ComputerOnboarding } from "@/features/computer/onboarding-model"
import { requestComposerPrompt } from "@/utils/composer-handoff"
import { createComputerSettings, type AppResult } from "./computer-controller"
import { ComputerSettings } from "./computer-model"

type Key = Parameters<ReturnType<typeof useLanguage>["t"]>[0]

export const PERMISSION_STATUS = {
  granted: "computer.status.granted",
  denied: "computer.status.denied",
  unknown: "computer.status.unknown",
  "reset-after-update": "computer.status.resetAfterUpdate",
} as const satisfies Record<Computer.PermissionsView["rows"][number]["status"], Key>

/**
 * What the Hands Settings page holds and does, for both looks of the page. It reads permissions on open, on window
 * focus and on Check again, never on a timer (D6b.7).
 */
export function useComputerSettings(
  computer: Computer.ComputerPlatform,
  /** `browse`: the search for an app to block lists every app before anything is typed. */
  options: { browse?: boolean } = {},
) {
  const language = useLanguage()
  const dialog = useDialog()
  const controller = createComputerSettings(computer)
  const [store, setStore] = createStore({
    state: controller.state,
    recording: false,
    chord: undefined as "keys" | "reserved" | undefined,
    confirming: false,
    blocking: false,
    query: "",
    results: undefined as AppResult[] | undefined,
  })
  const ui = { mounted: true, timer: undefined as ReturnType<typeof setTimeout> | undefined }
  onMount(() => {
    const unsubscribe = controller.subscribe((state) => setStore("state", state))
    void controller.start()
    onCleanup(unsubscribe)
  })
  onCleanup(() => {
    ui.mounted = false
    clearTimeout(ui.timer)
    controller.dispose()
  })

  const t = (key: Key, params?: Record<string, string | number>) => language.t(key, { name: Hands.NAME, ...params })
  const settings = () => store.state.settings
  const os = () => ComputerSettings.platformOf(store.state.backend)
  const busy = () => store.state.loading || store.state.saving
  const locked = (field: keyof Computer.ComputerPrefs) => {
    const current = settings()
    return !current || ComputerSettings.locked(field, current)
  }
  const pill = createMemo(() => ComputerSettings.status(store.state, computer.supported))
  const effective = createMemo(() => {
    const current = settings()
    return current && ComputerSettings.effective(current)
  })
  const rows = createMemo(() => ComputerOnboarding.rowsFor(store.state.permissions, settings()?.prefs ?? {}))
  const always = createMemo(() => ComputerSettings.alwaysRows(settings()?.always ?? []))
  const company = createMemo(() => {
    const current = settings()
    return current && ComputerSettings.companyRows(current.policy)
  })
  const blocked = createMemo(() => {
    const current = settings()
    return current && ComputerSettings.blockedRows(current, store.state.status)
  })
  const retention = createMemo(() => ComputerSettings.retentionOptions(settings()?.policy.maxRetentionDays))
  const date = (at: number) => new Intl.DateTimeFormat(language.intl(), { dateStyle: "medium" }).format(at)

  const use = async (next: boolean) => {
    if (!next) return void controller.setPrefs({ enabled: false })
    // Only onboarding's Finish turns Hands on (D6a.1). It replaces the Settings dialog, as every dialog.show does.
    const { showComputerOnboarding } = await import("@/features/computer/onboarding")
    if (!ui.mounted) return
    showComputerOnboarding(dialog, {
      computer,
      onTry: (text) => requestComposerPrompt({ text, send: false, mention: "computer" }),
    })
  }
  const record = (event: KeyboardEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const result = ComputerSettings.recordChord(event, os())
    if (result.type === "pending") return
    if (result.type === "cancel") return setStore({ recording: false, chord: undefined })
    if (result.type === "invalid") return setStore("chord", result.reason)
    setStore({ recording: false, chord: undefined })
    if (result.accelerator !== settings()?.prefs.stopChord) void controller.setPrefs({ stopChord: result.accelerator })
  }
  const search = (query: string) => {
    setStore("query", query)
    clearTimeout(ui.timer)
    controller.cancelSearch()
    if (!query.trim() && !options.browse) return setStore("results", undefined)
    ui.timer = setTimeout(() => {
      void controller.searchApps(query.trim() || undefined).then((results) => {
        if (results && ui.mounted) setStore("results", results)
      })
    }, 150)
  }
  const closeSearch = () => {
    clearTimeout(ui.timer)
    controller.cancelSearch()
    setStore({ blocking: false, query: "", results: undefined })
  }
  const remove = () => {
    setStore("confirming", false)
    void controller.deleteScreenshots()
  }

  return {
    controller,
    store,
    setStore,
    t,
    settings,
    os,
    busy,
    locked,
    pill,
    effective,
    rows,
    always,
    company,
    blocked,
    retention,
    date,
    use,
    record,
    search,
    closeSearch,
    remove,
  }
}
