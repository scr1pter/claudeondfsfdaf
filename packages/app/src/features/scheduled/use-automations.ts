// The automations this computer keeps, and what a person can do with them, whichever design draws them. One caller per
// window is enough: it reads the desktop scheduler again on a timer and whenever the window gets the focus.
import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"
import { useModels } from "@/context/models"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { ServerConnection, serverName } from "@/context/server"
import { connectedProviders } from "@/hooks/use-providers"
import { useHomeServer } from "@/pages/home-data"
import { showToast } from "@/utils/toast"
import { automationModel, chatHeld, heldWords } from "./automation-model"
import { automationsApi, automationsServer, type AutomationSession } from "./automations-api"
import type { AutomationInput, AutomationRecord } from "./schedule-model"

export function useAutomations(input: {
  /** The automations screen is on: read more often. */
  open: Accessor<boolean>
  /** Reads what should make the list be read again at once, such as the repository on screen. */
  watch?: () => void
  /** The repositories offered are those of the server the runs happen on, and not of the one Home shows. */
  here?: boolean
}) {
  const models = useModels()
  const global = useGlobal()
  const home = useHomeServer(input.here ? () => automationsServer(global.servers.list()) : undefined)
  const language = useLanguage()
  const [automations, setAutomations] = createSignal<AutomationRecord[]>([])
  const [automationsError, setAutomationsError] = createSignal("")
  // Nothing scheduled and not read yet are both an empty list; a screen must not say the first for the second.
  const [loaded, setLoaded] = createSignal(false)
  let automationRefresh = 0

  async function refreshAutomations() {
    const api = automationsApi()
    if (!api) return
    const refresh = ++automationRefresh
    // Home is the global automation surface. Passing no scope is deliberate:
    // changing the selected repository must not hide schedules elsewhere.
    const next = await api.list(undefined).catch((error: unknown) => {
      if (refresh === automationRefresh) {
        setAutomationsError(
          `Vector could not refresh automations: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      return undefined
    })
    if (!next || refresh !== automationRefresh) return
    setAutomations(next)
    setAutomationsError("")
    setLoaded(true)
  }

  createEffect(() => {
    if (!automationsApi()) return
    input.watch?.()
    void refreshAutomations()
    // The summary line reads "next run in 2 hours", so it has to keep being
    // recomputed or it silently freezes on a home screen left open all day.
    // Slow cadence when the panel is closed, since nothing else is watching.
    const timer = setInterval(() => void refreshAutomations(), input.open() ? 10_000 : 60_000)
    const focus = () => void refreshAutomations()
    globalThis.window?.addEventListener("focus", focus)
    onCleanup(() => {
      clearInterval(timer)
      globalThis.window?.removeEventListener("focus", focus)
    })
  })

  // Every run happens on this computer's own engine, whichever server the app has selected. The repositories offered are
  // those of the server Home shows, unless the caller offers this computer's.
  const engine = () => {
    const from = home.focusedServer()
    const here = automationsServer(global.servers.list())
    return here && (!from || ServerConnection.key(from) === ServerConnection.key(here)) ? here : undefined
  }

  /** The model an automation in this folder would run on, once the folder's models are read. */
  const modelIn = (directory: string) => {
    const here = engine()
    if (!here) return undefined
    const [project] = global.ensureServerCtx(here).sync.child(directory, { bootstrap: false })
    if (!models.ready() || !project.provider_loaded) return undefined
    return automationModel(models.recent.list(), connectedProviders(project.provider))
  }

  /** Why no run can continue this session, once its folder's models are read. */
  const heldIn = (chat: AutomationSession) => {
    const here = engine()
    if (!here) return undefined
    const [project] = global.ensureServerCtx(here).sync.child(chat.directory, { bootstrap: false })
    return project.provider_loaded ? chatHeld(chat, connectedProviders(project.provider), language.t) : undefined
  }

  /** `sessions`: those it can continue, with their models. */
  async function createAutomation(input: AutomationInput, sessions: readonly AutomationSession[] = []) {
    const api = automationsApi()
    if (!api) return false
    const here = engine()
    if (!here) {
      const from = home.focusedServer()
      showToast({
        variant: "error",
        title: "Automations run only on this computer",
        description: from
          ? `Nothing was scheduled: this repository is on ${serverName(from)}. Switch to this computer, then choose one of its repositories.`
          : "Nothing was scheduled.",
      })
      return false
    }
    const chats = input.targets.flatMap((target) => sessions.find((item) => item.id === target.sessionId) ?? [])
    // A session's folder need not have been open: its models are read before they are judged.
    await Promise.all(
      chats
        .filter((chat) => chat.model)
        .map((chat) => global.ensureServerCtx(here).sync.providersSettled(chat.directory)),
    )
    const stopped = chats.map(heldIn).find((words) => words)
    if (stopped) {
      showToast({ variant: "error", title: "Nothing was scheduled", description: stopped })
      return false
    }
    // Only a run that opens a session needs a model: one that continues a session uses the session's own.
    const fresh = input.targets.find((target) => !target.sessionId)
    if (fresh) {
      await models.ready.promise
      // The run happens in this project, whose own settings can close a provider the rest of the app offers.
      await global.ensureServerCtx(here).sync.providersSettled(fresh.directory)
    }
    const choice = fresh && modelIn(fresh.directory)
    if (fresh && !choice) {
      showToast({
        variant: "error",
        title: "Vector could not read this repository’s models",
        description: "Nothing was scheduled. Check that the repository’s folder is still there, then try again.",
      })
      return false
    }
    const recent = choice?.model
    if (choice && !recent) {
      showToast({
        variant: "error",
        title: "Choose a model first",
        description:
          heldWords(choice, language.t) ??
          "Start or open a session and choose the model Vector should use for unattended runs.",
      })
      return false
    }
    return api
      .create({
        ...input,
        model: recent && {
          providerID: recent.providerID,
          id: recent.modelID,
          variant: models.variant.get(recent),
        },
      })
      .then(async () => {
        await refreshAutomations()
        return true
      })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: "Could not create that automation",
          description: error instanceof Error ? error.message : String(error),
        })
        return false
      })
  }

  function toggleAutomationPause(id: string, paused: boolean) {
    const api = automationsApi()
    if (!api) return
    // Older desktop builds expose only cancel, which can pause but cannot put a
    // cancelled automation back on its schedule. Saying so beats a Resume button
    // that quietly does nothing.
    if (!api.setPaused) {
      if (!paused) {
        showToast({
          variant: "error",
          title: "Resuming needs a newer Vector",
          description: "This build can pause an automation but cannot re-arm it. Update Vector to resume it.",
        })
        return
      }
      void Promise.resolve(api.cancel(id))
        .then(() => refreshAutomations())
        .catch((error: unknown) => {
          showToast({
            variant: "error",
            title: "Could not pause that automation",
            description: error instanceof Error ? error.message : String(error),
          })
        })
      return
    }
    void api
      .setPaused(id, paused)
      .then(() => refreshAutomations())
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: `Could not ${paused ? "pause" : "resume"} that automation`,
          description: error instanceof Error ? error.message : String(error),
        })
      })
  }

  function deleteAutomation(id: string) {
    const api = automationsApi()
    if (!api) return
    void api
      .remove(id)
      .then(setAutomations)
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: "Could not delete that automation",
          description: error instanceof Error ? error.message : String(error),
        })
      })
  }

  return {
    records: automations,
    error: automationsError,
    loaded,
    modelIn,
    heldIn,
    create: createAutomation,
    togglePause: toggleAutomationPause,
    remove: deleteAutomation,
  }
}
