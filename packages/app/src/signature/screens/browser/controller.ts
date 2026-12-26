// The Browser's state and actions, apart from how they are drawn: the view beside the chat (browser-pane.tsx), the
// full view (run-view.tsx, U21) and Inspect (inspect-view.tsx, U22A) all take this one object.
//
// The page is a native view that paints over everything the app draws, so nothing here is ever drawn over it: while a
// menu or the screenshots are open the view is hidden, and a blank tab hands it back to the desktop's own window,
// where Vector goes on working in it.
import type { PermissionRequest, QuestionRequest } from "@vectordevai/sdk/v2"
import { getFilename } from "@vectordevai/core/util/path"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLocation } from "@solidjs/router"
import {
  batch,
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { ImageAttachmentPart } from "@/context/prompt"
import { useCommand } from "@/context/command"
import { usePermission } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { useSettleMode } from "@/context/settle-mode"
import { useSync } from "@/context/sync"
import {
  browserAgentApi,
  type BrowserAgentInput,
  type BrowserAgentTab,
  isLocalBrowserUrl,
  type BrowserAutomationRun,
} from "@/features/browser-agent/types"
import { stopComputer } from "@/features/computer/stop-computer"
import { setOnboardingFlag } from "@/features/onboarding/onboarding-progress"
import { askEngine } from "@/features/zdr/ask"
import {
  openPanels,
  PREVIEW_PROBE_PORTS,
  PREVIEW_URL_STORAGE_PREFIX,
  probePreviewUrl,
} from "@/pages/session/preview-panel"
import { resolveBrowserAddress, selectUnambiguousPreviewUrl } from "@/utils/browser-address"
import { formatServerError } from "@/utils/server-errors"
import { stopSignal, stopWaits } from "@/utils/stop-signal"
import { showToast } from "@/utils/toast"
import { uuid } from "@/utils/uuid"
import { handFocus } from "../../frame/hand-focus"
import type { VxsKey } from "../../i18n"
import type { PanelContext } from "../../registry/context"
import { onlyReads } from "../../composer/asked-site"
import { addressParts, applyPage, browserPhase, failure, failureCode, pages, tabTitle } from "./browser-state"
import {
  askCopies,
  browserControl,
  browserRuns,
  onCopyAsks,
  setHeld,
  setRunCard,
  setTakenOver,
  surface,
} from "./control-store"
import { addLink, LINK_WAITS, takeLinks } from "./link-queue"
import { browserSteps, currentTurn, isBrowserTool, stepTime, typingNow, type BrowserStep } from "./steps"
import { addShot, takeShot } from "./shot-queue"
import { otherChat } from "./hand-over"
import { createDevServers } from "./use-dev-servers"
import type { ToChat } from "./to-chat"

/** The engine's own words for the question it asks when it hands the page over (engine tool/browser.ts). */
const HANDOFF = "Browser handoff"
const CONTINUE = "Continue"

export type BrowserController = ReturnType<typeof createBrowserController>

function readSaved(key: string) {
  try {
    return localStorage.getItem(key) ?? ""
  } catch {
    return ""
  }
}

/** Without an address it forgets the one it has. */
function save(key: string, url: string | undefined) {
  try {
    if (url) localStorage.setItem(key, url)
    if (!url) localStorage.removeItem(key)
  } catch {
    // Local convenience only.
  }
}

const typingInApp = () => {
  const active = document.activeElement
  return (
    active instanceof HTMLElement && active.matches("input, textarea, [contenteditable]:not([contenteditable=false])")
  )
}

export function createBrowserController(input: {
  ctx: PanelContext
  contextId: string
  sessionKey: string
  /** The chat card's own copy of the app: it shows the run and never takes the page from the window it floats in. */
  watching?: boolean
}) {
  const sdk = useSDK()
  const sync = useSync()
  const permission = usePermission()
  const settle = useSettleMode()
  const prompt = usePrompt()
  const command = useCommand()
  const location = useLocation()
  const dialog = useDialog()
  const platform = usePlatform()
  const t = input.ctx.t
  const api = input.watching ? undefined : browserAgentApi()
  const sessionID = input.ctx.session?.id
  const storageKey = `${PREVIEW_URL_STORAGE_PREFIX}${input.sessionKey}`

  let disposed = false
  const [state, setState] = createStore({
    tabs: [] as BrowserAgentTab[],
    /** A blank "New tab" of the panel's own is in front. The desktop has no such tab, and Vector's page goes on. */
    blank: false,
    back: false,
    forward: false,
    loading: false,
    attached: false,
    /** The browser was closed by hand or by Vector: nothing opens on its own after that. */
    closed: false,
    /** What stands over the page now: the pane's own menus, the screenshots, another menu of the app. */
    covers: {} as Record<string, boolean>,
    /** How much of the page's lower edge a toast takes. The page ends above it, and keeps the keyboard. */
    cut: 0,
    film: -1,
  })
  // Kept by id, so a tab the user has focused stays the same element when the list is read again.
  const setTabs = (tabs: BrowserAgentTab[]) => setState("tabs", reconcile(tabs, { key: "id" }))
  const [viewport, setViewport] = createSignal<HTMLElement>()

  // ---- What the session says ----
  const messages = createMemo(() => (sessionID ? (sync().data.message[sessionID] ?? []) : []))
  const turn = createMemo(() =>
    currentTurn(
      messages(),
      (id) => sync().data.part[id] ?? [],
      (text) => text === t("vxs.browser.giveBack.message"),
    ),
  )
  const working = () => (sessionID ? sync().data.session_working(sessionID) : false)
  const ask = createMemo((): PermissionRequest | undefined =>
    sessionID
      ? sync().data.permission[sessionID]?.find(
          (item) => item.permission.startsWith("browser_") && !permission.autoResponds(item, sdk().directory),
        )
      : undefined,
  )
  const handoff = createMemo((): QuestionRequest | undefined =>
    sessionID ? sync().data.question[sessionID]?.find((item) => item.questions[0]?.header === HANDOFF) : undefined,
  )
  const takenOver = () => {
    const under = browserControl(input.sessionKey).takenOver
    return under !== undefined && under === turn().user?.id
  }

  // ---- Tabs ----
  const open = createMemo(() => pages(state.tabs))
  const blank = () => state.blank || open().length === 0
  const front = createMemo(() => (blank() ? undefined : (open().find((tab) => tab.active) ?? open()[0])))
  /** The tab Vector acts on is always the desktop's front one. */
  const agentTab = createMemo(() => open().find((tab) => tab.active))
  /** The page on screen, which has no address yet while a new tab loads: what the Private switch is for. */
  const shown = createMemo(() => state.tabs.find((tab) => tab.active))
  /** Keeps where the page is, to open there next time. That page is a shared one, so a private one's is not kept. */
  const remember = () => {
    const tab = shown()
    if (tab?.private) return save(storageKey, undefined)
    // A blank tab says nothing of where the page was: at a new start there is one before the saved page opens.
    if (tab?.url) save(storageKey, tab.url)
  }
  const hidden = createMemo(() => !!shown()?.private)
  createEffect(on(hidden, remember, { defer: true }))

  const phase = createMemo(() => {
    const last = turn().tools.at(-1)
    return browserPhase({
      hasPage: input.watching ? turn().tools.some(isBrowserTool) : open().length > 0,
      working: working(),
      onBrowser: !!last && isBrowserTool(last),
      asking: !!ask(),
      takenOver: takenOver(),
      handedOff: !!handoff(),
    })
  })
  /** Vector's page is private, so the desktop refuses its commands there and the run stands still. */
  const held = () =>
    phase() === "driving" && !!(input.watching ? browserControl(input.sessionKey).held : shown()?.private)
  const drivingFront = () => phase() === "driving" && !blank() && !held()
  if (!input.watching)
    createEffect(
      on(
        () => !!shown()?.private,
        (now) => setHeld(input.sessionKey, now),
      ),
    )

  // ---- Steps ----
  // Kept by id too: the session's parts change many times a second while Vector writes.
  const [kept, setKept] = createStore({ steps: [] as BrowserStep[] })
  createRenderEffect(() => setKept("steps", reconcile(browserSteps(turn(), ask()?.tool?.callID), { key: "id" })))
  const steps = () => kept.steps
  const stepLabel = (step: BrowserStep) => [t(step.verb), step.target].filter(Boolean).join(" ")
  const time = (step: BrowserStep) => (step.running ? t("vxs.browser.steps.now") : stepTime(step.at))

  // ---- The screenshots at full size ----
  const openFilm = (index: number) => {
    // In the card there is no room for them: the window it floats in shows them.
    if (input.watching) return askCopies(input.sessionKey, { do: "film", index })
    if (state.film < 0) opener = document.activeElement
    cover("film", true)
    setState("film", index)
  }
  // Those pressed in the chat's own row (browser-group.tsx).
  if (!input.watching) {
    createEffect(() => {
      const id = takeShot(input.sessionKey)
      const index = id ? untrack(steps).findIndex((step) => step.id === id && step.shot) : -1
      if (index >= 0) untrack(() => openFilm(index))
    })
    onCleanup(
      onCopyAsks(input.sessionKey, (act) => {
        if (act.do === "shot" && (surface() === "browser" || browserRuns(input.sessionKey)))
          addShot(input.sessionKey, act.id)
      }),
    )
  }

  /** The one sentence that says who is using the page. */
  const who = createMemo(() => {
    const now = phase()
    if (now === "control") return t("vxs.browser.who.control")
    if (now === "waiting") {
      const request = ask()
      const url = typeof request?.metadata.url === "string" ? addressParts(request.metadata.url).host : ""
      return t("vxs.browser.who.waiting", {
        ask: t(request?.permission === "browser_external" ? "vxs.browser.ask.open" : "vxs.browser.ask.use", {
          host: url,
        }),
      })
    }
    if (now !== "driving") return ""
    if (held()) return t("vxs.browser.who.private")
    const tab = agentTab()
    if (blank() && tab) return t("vxs.browser.who.other", { title: tabTitle(tab) })
    const typing = typingNow(turn())
    const last = steps().at(-1)
    const step = typing ? t("vxs.browser.who.typing", typing) : last ? stepLabel(last) : ""
    return step ? t("vxs.browser.who.using", { step }) : t("vxs.browser.who.usingBare")
  })

  /** The same for a screen reader, which hears each change: who has the page, and not every step Vector takes. */
  const said = () => (phase() === "driving" && !held() && !blank() ? t("vxs.browser.who.usingBare") : who())

  /** The page Vector asks to open or to use, and the line under the steps that says so. */
  const askedHost = () => {
    const url = ask()?.metadata.url
    return typeof url === "string" ? addressParts(url).host : ""
  }
  const wanted = () => {
    const request = ask()
    if (request?.permission === "browser_external") return "waitingOpen"
    return request && onlyReads(request) ? "waitingRead" : "waitingUse"
  }
  const asks = () => {
    const host = askedHost()
    return host ? t(`vxs.browser.steps.${wanted()}`, { host }) : t("vxs.browser.run.waiting")
  }

  /** What the full view says over the page: the step Vector is on, or why it stands still. */
  const pill = createMemo(() => {
    const now = phase()
    if (now === "control") return { tone: "paused" as const, step: "", text: t("vxs.browser.pill.control") }
    if (now === "waiting") {
      const host = askedHost()
      return {
        tone: "waiting" as const,
        step: t("vxs.browser.pill.step", { n: steps().length + 1 }),
        text: host ? t(`vxs.browser.pill.${wanted()}`, { host }) : t("vxs.browser.run.waiting"),
      }
    }
    if (held()) return { tone: "paused" as const, step: "", text: t("vxs.browser.pill.private") }
    const last = steps().at(-1)
    if (now !== "driving" || !last) return undefined
    const typing = typingNow(turn())
    return {
      tone: "driving" as const,
      step: t("vxs.browser.pill.step", { n: steps().length }),
      text: typing ? t("vxs.browser.who.typing", typing) : stepLabel(last),
    }
  })

  // ---- The desktop ----
  const opening = { count: 0, auto: 0, told: false }
  const absorb = (report: BrowserAutomationRun | undefined) => {
    if (!report?.tabs) return
    // The list's addresses are redacted; the page event's is the one the page is really on.
    const known = state.tabs.find((tab) => tab.active)
    // Only private pages are left, and the desktop puts none of them in front by itself: a blank tab is, till one is
    // picked, or an address the user entered has its page.
    if (!opening.count && report.tabs.length > 0 && !report.tabs.some((tab) => tab.active)) setState("blank", true)
    setTabs(
      report.tabs.map((tab) =>
        tab.active &&
        known &&
        (tab.url ? addressParts(known.url).host === addressParts(tab.url).host : !known.id || known.id === tab.id)
          ? { ...tab, url: known.url }
          : tab,
      ),
    )
  }
  const send = (command: Omit<BrowserAgentInput, "contextId">) =>
    api
      ? api.runBrowserAgent({ ...command, contextId: input.contextId }).then((report) => {
          absorb(report)
          return report
        })
      : Promise.resolve(undefined)
  const quiet = (command: Omit<BrowserAgentInput, "contextId">) => send(command).catch(() => undefined)

  // One reading of the tabs at a time; what changes meanwhile is read once more after it.
  const listing = { now: false, again: false }
  const list = async (): Promise<void> => {
    if (listing.now) {
      listing.again = true
      return
    }
    listing.now = true
    listing.again = false
    await quiet({ command: "listTabs" })
    listing.now = false
    if (listing.again && !disposed) return list()
  }

  /** The device Inspect shows the page as. */
  let device: BrowserAgentInput["device"]
  const syncBounds = () => {
    const rect = viewport()?.getBoundingClientRect()
    if (!rect || blank() || !state.attached) return
    // Its answer is not read: before the first page has loaded it lists that tab with no address, and the panel would go
    // back to blank over the address the user just entered.
    void api
      ?.runBrowserAgent({
        contextId: input.contextId,
        command: "setBounds",
        bounds: { x: rect.x, y: rect.y, width: rect.width, height: Math.max(0, rect.height - state.cut) },
        ...(device ? { device } : {}),
      })
      .catch(() => undefined)
  }

  const failed = (key: VxsKey, error?: unknown) =>
    showToast({
      variant: "error",
      title: t(key),
      description: typeof error === "string" ? error : error ? formatServerError(error) : undefined,
    })

  /** A page that did not load. What the desktop says itself, such as that every tab is taken, is told as it is. */
  const openFailed = (url: string, error?: unknown) => {
    const code = typeof error === "number" ? error : failureCode(error instanceof Error ? error.message : String(error))
    failed(
      "vxs.browser.openFailed",
      code === undefined ? error : t(failure(code), { host: addressParts(url).host || url }),
    )
  }

  /**
   * Opens an address in front: in place of the page there, or in a tab of its own (a blank tab always becomes one).
   * `told`: a failure is said. `keys`: the user asked for the page just now, so it gets the keyboard, unless they have
   * gone on typing in the app since. `auto`: the panel opens it by itself.
   */
  const go = async (
    url: string,
    external: boolean,
    told: boolean,
    how: { own?: boolean; keys?: boolean; auto?: boolean } = {},
  ) => {
    // No page can be shown here without the desktop app, so a server's row opens it where it can be seen.
    if (!api) {
      globalThis.window?.open(url, "_blank", "noopener")
      return
    }
    const beside = (how.own || state.blank) && open().length > 0
    opening.count++
    opening.told = false
    if (how.auto) opening.auto++
    batch(() => {
      if (!beside) setTabs(applyPage(state.tabs, { url, title: "", loading: true }))
      setState({ blank: false, loading: true })
    })
    if (beside || !shown()?.private) save(storageKey, url)
    // Before the page opens, so the first one has its place when it is given the keyboard; and again once drawn.
    syncBounds()
    requestAnimationFrame(syncBounds)
    return send({
      command: beside ? "openTab" : "openUrl",
      url,
      allowExternal: external,
      focus: !!how.keys && !typingInApp(),
      auto: how.auto,
    })
      .then((report) => {
        // The page's own event has most often said why by now.
        if (told && report?.ok === false && !opening.told) openFailed(url, report.error)
        return report
      })
      .catch((error: unknown) => {
        if (told) openFailed(url, error)
        return undefined
      })
      .finally(() => {
        opening.count--
        if (how.auto) opening.auto--
        // It got no page, and still none is in front.
        batch(() => {
          setState("loading", false)
          if (!opening.count && state.attached && open().length > 0 && !shown()) setState("blank", true)
        })
      })
  }

  // ---- Control ----
  const abort = () => {
    if (!sessionID) return Promise.resolve(false)
    stopWaits(sessionID)
    stopComputer(platform, sessionID)
    return sdk()
      .client.session.abort({ sessionID })
      .then((result) => {
        if (!result.error) return true
        failed("vxs.browser.stop.failed", result.error)
        return false
      })
      .catch((error: unknown) => {
        failed("vxs.browser.stop.failed", error)
        return false
      })
  }

  // The engine has no pause: taking over stops the run and keeps the page, and "Give back" starts Vector again from
  // the page as the user leaves it.
  const [taking, setTaking] = createSignal(false)
  const stopFirst = async () => {
    const under = turn().user?.id
    if (!under) return false
    setTaking(true)
    setTakenOver(input.sessionKey, under)
    const attempt = ++pending.attempt
    const stopped = await abort()
    // Given up meanwhile (`mine`): what the panel shows is a later attempt's by now.
    if (attempt !== pending.attempt) return stopped
    setTaking(false)
    if (!stopped) setTakenOver(input.sessionKey, undefined)
    return stopped
  }
  // Asked for again while the run is still being stopped, it is the same stop: until that has worked nothing is the
  // user's yet, whatever the panel shows already.
  const pending: { stop?: Promise<boolean>; attempt: number } = { attempt: 0 }
  const takeOver = () => {
    if (pending.stop) return pending.stop
    const stop = stopFirst().finally(() => {
      if (pending.stop === stop) pending.stop = undefined
    })
    pending.stop = stop
    return stop
  }
  // Vector acts on the desktop's front tab, so a tab or an address the user picks while it drives would pull it along.
  // An engine that does not answer must not swallow what the user asked for: it is said, and the next try asks again.
  const mine = async (quietly = false) => {
    // Whether Vector drives is in the conversation, which can still be on its way.
    if (sessionID && working() && !sync().session.whole(sessionID))
      await Promise.race([
        sync()
          .session.sync(sessionID)
          .catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, LINK_WAITS)),
      ])
    if (!pending.stop && phase() !== "driving") return true
    const stop = takeOver()
    const free = await Promise.race([
      stop,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), LINK_WAITS)),
    ])
    if (free !== undefined) return free
    if (pending.stop !== stop) return false
    pending.stop = undefined
    pending.attempt++
    setTaking(false)
    setTakenOver(input.sessionKey, undefined)
    if (!quietly && !disposed) failed("vxs.browser.stop.failed")
    return false
  }

  // A link the user clicked in the chat (open-link.ts): the page is taken over first, as for any page the user picks,
  // and nothing stands before the new tab. What gets no tab here, with eight open say, opens in the default browser, or
  // wherever its asker says.
  const follow = async (link: ReturnType<typeof takeLinks>[number]) => {
    // One that cannot open here goes elsewhere, so nothing is said of it.
    if (!(await mine(true)) || disposed) return link.elsewhere()
    batch(() => {
      setState("covers", "film", false)
      setState("film", -1)
    })
    const before = open().map((tab) => tab.id)
    // Not waited for: a site that hangs must not hold the next link.
    void go(link.url, true, false, { own: true }).then((report) => {
      if (report?.ok) return
      // Its tab is there and in front, on a page that did not load: said here, not opened a second time.
      if (report?.tabs?.some((tab) => tab.url && !before.includes(tab.id))) return openFailed(link.url, report.error)
      link.elsewhere()
    })
  }
  // One after the other: a second click must not open its page while the first is still stopping the run.
  let line = Promise.resolve()
  createEffect(() => {
    // Until the desktop has said which pages are open, a link would replace the one in front.
    if (!api || !(state.attached || state.blank)) return
    takeLinks(input.contextId).forEach((link) => (line = line.then(() => follow(link))))
  })

  const [giving, setGiving] = createSignal(false)
  const giveBack = async () => {
    // A prompt sent while the run is still being stopped could be stopped with it.
    if (giving() || taking()) return
    setGiving(true)
    const question = handoff()
    const user = turn().user
    const client = sdk().client
    const ended = sessionID ? stopSignal(sessionID) : undefined
    // An answer goes to a run that has its mode; without a question a new one starts.
    if (!question && sessionID && user && !(await settle(sessionID))) return setGiving(false)
    const answer = question
      ? client.question.reply({ requestID: question.id, answers: [[CONTINUE]] })
      : sessionID && user
        ? askEngine(client, async () =>
            // Stopped or undone while it waited: the page stays the user's.
            ended?.aborted
              ? undefined
              : client.session.promptAsync({
                  sessionID,
                  agent: user.agent,
                  model: { providerID: user.model.providerID, modelID: user.model.modelID },
                  ...(user.model.variant ? { variant: user.model.variant } : {}),
                  parts: [{ type: "text", text: t("vxs.browser.giveBack.message") }],
                }),
          )
        : undefined
    await answer?.then(
      (result) => {
        if (result?.error) failed("vxs.browser.giveBack.failed", result.error)
      },
      (error: unknown) => failed("vxs.browser.giveBack.failed", error),
    )
    setGiving(false)
  }

  const stop = () => {
    if (takenOver() && !working()) {
      // A page on its way back to Vector is not given back after all.
      if (sessionID) stopWaits(sessionID)
      return setTakenOver(input.sessionKey, undefined)
    }
    void abort()
  }

  // The desktop lets no other task's Vector take the keyboard while the user has the page. It forgets this with the
  // panel, so it is told anew each time the page is attached.
  const told = { held: false }
  createEffect(
    on([() => state.attached, () => phase() === "control"] as const, ([attached, held]) => {
      if (!attached) told.held = false
      if (!attached || held === told.held) return
      told.held = held
      void quiet({ command: "setHeld", held })
    }),
  )

  // ---- The chat ----
  const chat = () =>
    otherChat({
      contextId: input.contextId,
      sessionKey: input.sessionKey,
      route: () => location.pathname,
      failed: () => failed("vxs.browser.send.failed"),
    })
  /** The page in front is private: Vector does not see it, and nothing of the browser goes into the message. */
  const unshared = () =>
    input.watching ? !!browserControl(input.sessionKey).held : state.tabs.some((tab) => tab.active && tab.private)
  /** The one place where something of the browser enters the message. Whether it did. */
  const give = (_way: ToChat, parts: readonly ImageAttachmentPart[], draft = prompt.capture()) => {
    if (unshared()) return false
    // It lies in the message box, so the full view's card shows it (board Browser B). The list of steps goes with its
    // buttons, so the keyboard goes along.
    if (browserRuns(input.sessionKey))
      handFocus(
        () => setRunCard(input.sessionKey, { minimized: false, tab: "chat" }),
        ['[data-component="prompt-input"]'],
      )
    const other = chat()
    if (other) parts.forEach(other.attach)
    if (other) return true
    draft.set([...draft.current(), ...parts], draft.cursor())
    // Shell mode runs a line and carries no files.
    draft.setShell(false)
    return true
  }
  /** Brings the user to the message, in the copy of the app that shows the chat. */
  const write = () => {
    const other = chat()
    if (other) return other.focus()
    command.trigger("input.focus")
  }
  /** `filename` without an ending gets the picture's own. */
  const attach = (way: ToChat, dataUrl: string, filename = "screenshot", draft = prompt.capture()) => {
    const mime = dataUrl.slice("data:".length).split(/[;,]/)[0] || "image/png"
    const ending = mime === "image/jpeg" ? "jpg" : (mime.split(/[/+]/)[1] ?? "png")
    const image: ImageAttachmentPart = {
      type: "image",
      id: uuid(),
      filename: /\.[a-z]+$/.test(filename) ? filename : `${filename}.${ending}`,
      mime,
      dataUrl,
    }
    if (!give(way, [image], draft)) return false
    // The chat card is in view as it is; the main window may be behind this one.
    if (surface() === "browser") write()
    return true
  }
  /** A picture of the page as it is now, or undefined once the user was told why there is none. */
  const shoot = () =>
    send({ command: "takeScreenshot" }).then(
      (report) => {
        // A view that has painted nothing yet comes back as a data URL with no picture in it.
        if (report && /^data:[^,]*,./.test(report.screenshotDataUrl)) return report.screenshotDataUrl
        return void failed("vxs.browser.shot.failed", report?.error)
      },
      (error: unknown) => void failed("vxs.browser.shot.failed", error),
    )
  const screenshot = async (filename?: string) => {
    if (unshared()) return
    // The session may change while the picture is made: it belongs to the message it was asked for.
    const draft = prompt.capture()
    const shot = await shoot()
    if (shot) attach("screenshot", shot, filename, draft)
  }

  // ---- Life ----
  const cover = (what: string, on: boolean) => setState("covers", what, on)
  const covered = createMemo(() => Object.values(state.covers).some(Boolean))
  const setCovered = (covered: boolean) =>
    void api?.runBrowserAgent({ contextId: "modal", command: "setVisible", visible: !covered }).catch(() => undefined)
  createEffect(
    on(
      () => [covered(), !!dialog.active] as const,
      ([hidden, modal]) => {
        // An open dialog hides the page itself (layout-new.tsx) and shows it again when it closes, also over the
        // screenshots: that has to be said after it.
        if (!modal) queueMicrotask(() => setCovered(covered()))
        else if (hidden) setCovered(true)
      },
      { defer: true },
    ),
  )

  createEffect(on(() => state.cut, syncBounds, { defer: true }))

  // The app that is running opens on its own: the page this session showed last, then the one dev server that answers.
  // Only this computer's own pages: another site opens when the user or Vector asks for it. Each address is opened once,
  // so a page that was closed, or that the desktop refused, stays closed.
  const opened = new Set<string>()
  const openOnce = (url: string) => {
    if (open().length > 0 || disposed || opened.has(url)) return
    opened.add(url)
    void go(url, false, false, { auto: true })
  }
  const detect = async () => {
    // A session elsewhere has its app there: what answers here is another one.
    if (open().length > 0 || state.closed || servers.elsewhere()) return
    const saved = readSaved(storageKey)
    const own = globalThis.location
    if (
      URL.canParse(saved) &&
      isLocalBrowserUrl(saved) &&
      new URL(saved).origin !== own?.origin &&
      !opened.has(saved) &&
      (await probePreviewUrl(saved))
    )
      return openOnce(saved)
    const results = await Promise.all(
      PREVIEW_PROBE_PORTS.filter((port) => String(port) !== own?.port).map(async (port) => ({
        candidate: `http://localhost:${port}`,
        ok: await probePreviewUrl(`http://localhost:${port}`),
      })),
    )
    const hit = selectUnambiguousPreviewUrl(results)
    if (hit) openOnce(hit)
  }

  const release = () => {
    if (!openPanels.has(input.contextId)) void quiet({ command: "detach" })
  }
  const attachPage = () =>
    send({ command: "attach" }).then(
      () => {
        // Closed while the attach was in flight: the desktop may have taken the detach first, so detach again.
        if (disposed) return release()
        if (state.blank && open().length > 0) return void quiet({ command: "detach" })
        setState("attached", true)
        syncBounds()
      },
      () => undefined,
    )
  onMount(() => {
    setOnboardingFlag("preview")
    if (!api) return
    openPanels.set(input.contextId, (openPanels.get(input.contextId) ?? 0) + 1)
    void attachPage().then(detect)
    const heard = new Set<string>()
    onCleanup(
      onCopyAsks(input.contextId, (act) => {
        // Only the copy the asker belongs to: a second main window may show this session's page too.
        if (act.do !== "link" || !(surface() === "browser" || browserRuns(input.sessionKey))) return
        if (Date.now() > act.until) return
        askCopies(input.contextId, { do: "linked", id: act.id })
        if (heard.has(act.id)) return
        heard.add(act.id)
        addLink(input.contextId, act.url, () => platform.openLink(act.url))
      }),
    )
    const stopPage = api.onBrowserAgentPageEvent?.((event) => {
      if (event.contextId !== input.contextId) return
      batch(() => {
        setState({ back: event.canGoBack, forward: event.canGoForward, loading: event.loading })
        if (event.url || event.tabId)
          setTabs(
            applyPage(state.tabs, { id: event.tabId, url: event.url, title: event.title, loading: event.loading }),
          )
      })
      if (event.crashed && !input.watching) failed("vxs.browser.crashed", t("vxs.browser.crashed.detail"))
      // What Vector does itself is in its steps, and nobody asked for a page that opens on its own.
      if ((event.refused || event.failed) && !input.watching && phase() !== "driving" && !opening.auto) {
        opening.told = true
        if (event.refused) showToast({ title: t(`vxs.browser.refused.${event.refused}`) })
        if (event.failed) openFailed(event.failed.url, event.failed.code)
      }
      if (event.url) remember()
      requestAnimationFrame(syncBounds)
    })
    // While a blank tab is in front the page events stop, and this is how the panel hears of Vector's tabs. A report
    // also takes the page's answered dialogs from Vector's next one, so the list is read only when a tab came or went.
    const stopActivity = api.onBrowserAgentActivity?.((event) => {
      if (event.contextId !== input.contextId) return
      if (event.closed) {
        setState({ tabs: [], blank: false, back: false, forward: false, loading: false, attached: false, closed: true })
        // The desktop forgot this panel with the browser. Without a new attach the next page would open out of sight.
        return void attachPage()
      }
      // Another window has the page now: a blank tab stands here, and choosing the page's tab takes it back.
      if (event.shown && event.here === false && state.attached) setState("blank", true)
      if (event.tabs !== state.tabs.length) return void list()
      if (event.url && !state.attached)
        setTabs(applyPage(state.tabs, { url: event.url, title: event.title, loading: event.busy }))
    })
    const stopZoom = globalThis.window?.api?.onZoomFactorChanged?.(() => syncBounds())
    const timer = setInterval(() => void detect(), 2_500)
    onCleanup(() => {
      disposed = true
      const left = (openPanels.get(input.contextId) ?? 1) - 1
      if (left > 0) openPanels.set(input.contextId, left)
      if (left <= 0) openPanels.delete(input.contextId)
      clearInterval(timer)
      stopPage?.()
      stopActivity?.()
      stopZoom?.()
      if (covered() && !dialog.active) setCovered(false)
      void quiet({ command: "detach" })
    })
  })

  // A blank tab in front gives the page back to the desktop's own window; leaving the blank tab takes it again.
  createEffect(
    on(
      () => state.blank && open().length > 0,
      (away) => {
        if (!api) return
        if (away) {
          setState("attached", false)
          return void quiet({ command: "detach" })
        }
        void attachPage()
      },
      { defer: true },
    ),
  )

  createEffect(() => {
    const el = viewport()
    if (!el) return
    const observer = new ResizeObserver(() => syncBounds())
    observer.observe(el)
    onCleanup(() => observer.disconnect())
  })
  createEffect(() => {
    if (!front()?.url) return
    requestAnimationFrame(syncBounds)
  })

  const history = async (command: "goBack" | "goForward" | "reload") => {
    if (await mine()) await quiet({ command })
  }
  const pick = async (tab: BrowserAgentTab) => {
    if (tab.active) return setState("blank", false)
    if (!(await mine())) return
    // With none in front the panel stays blank till the desktop has put this one there: it would find none again. The
    // list says so at once, while the switch itself answers only when the page does.
    const switched = quiet({ command: "switchTab", tabId: tab.id })
    if (!shown()) await quiet({ command: "listTabs" })
    setState("blank", false)
    await switched
  }
  // The page behind the blank tab, or the first one when the desktop has none in front.
  const leaveBlank = () => {
    const first = open()[0]
    if (first && !shown()) return void pick(first)
    setState("blank", false)
  }
  let opener: Element | null = null

  const servers = createDevServers({
    ctx: input.ctx,
    watch: () => !input.watching && (covered() || blank()),
    open: (url, keys) => void mine().then((ok) => (ok ? go(url, false, true, { keys }) : undefined)),
    // A server that answers a minute later must not take the page from Vector: its row says so, and the user opens it.
    ready: () => !!api && blank() && phase() !== "driving",
  })

  return {
    t,
    sessionKey: input.sessionKey,
    contextId: input.contextId,
    desktop: !!api,
    project: () => getFilename(sdk().directory),
    phase,
    who,
    said,
    pill,
    asks,
    held,
    typing: () => !!typingNow(turn()),
    working,
    // Tabs and the address
    tabs: open,
    front,
    blank,
    /** A blank tab stands beside the pages, or is all there is. */
    showBlank: blank,
    using: (tab: BrowserAgentTab) => phase() === "driving" && !held() && tab === agentTab(),
    title: tabTitle,
    back: () => state.back,
    forward: () => state.forward,
    loading: () => state.loading,
    setViewport,
    setDevice: (next: BrowserAgentInput["device"]) => {
      device = next
      syncBounds()
    },
    drivingFront,
    newTab: () => {
      if (open().length > 0) setState("blank", true)
    },
    closeBlank: leaveBlank,
    pick,
    closeTab: (tab: BrowserAgentTab) => {
      if (phase() === "driving" && tab === agentTab()) return
      void quiet({ command: "closeTab", tabId: tab.id })
    },
    /** False when the page could not be taken from Vector, so nothing was opened. */
    navigate: async (value: string) => {
      if (!(await mine())) return false
      await go(resolveBrowserAddress(value), true, true, { keys: true })
      return true
    },
    goBack: () => void history("goBack"),
    goForward: () => void history("goForward"),
    reload: () => void history("reload"),
    private: () => !blank() && !!shown()?.private,
    /** Only the user's own switch: the desktop takes it from this panel and from nobody else. */
    share: (on: boolean) => {
      if (blank()) return
      // Without a name the desktop takes the page in front.
      const tab = shown() ?? { id: "" }
      void send({ command: "setShared", shared: on, ...(tab.id ? { tabId: tab.id } : {}) }).then(
        (report) => (report?.ok === false ? failed("vxs.browser.shared.failed", report.error) : undefined),
        (error: unknown) => failed("vxs.browser.shared.failed", error),
      )
    },
    // Control
    takeOver: () => void takeOver(),
    giveBack: () => void giveBack(),
    /** The page is changing hands, so it cannot be given back yet. */
    giving: () => giving() || taking(),
    showAgentTab: () => setState("blank", false),
    /** Vector has a page behind the blank tab. With only private ones left it has none. */
    vectorsPage: () => !!agentTab(),
    stop,
    // Steps
    steps,
    stepLabel,
    stepTime: time,
    film: () => state.film,
    openFilm,
    closeFilm: () => {
      cover("film", false)
      setState("film", -1)
    },
    /** Back to the step the screenshots were opened from. */
    leaveFilm: () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
      // In the full view a picture that was sent took the list of steps away with it.
      if (document.activeElement === document.body && browserRuns(input.sessionKey)) write()
    },
    unshared,
    give,
    attach,
    write,
    otherChat: chat,
    shoot,
    screenshot: (filename?: string) => void screenshot(filename),
    cover,
    /** Ends the page this far above its place's lower edge, for a toast to stand there. */
    cut: (by: number) => setState("cut", by),
    cutBy: () => state.cut,
    /**
     * A menu or the screenshots stand over the page. A toast does not count: Esc still stops the run under one. Nor do
     * the menus of the rest of the app, which Esc asks about by itself: here they count until they have faded out.
     */
    menuOver: () => Object.entries(state.covers).some(([what, on]) => on && what !== "toast" && what !== "other"),
    /** Something of the app stands over the page. */
    covered,
    /** Where the page is drawn, for what must know whether it lies over it. */
    viewport,
    servers,
  }
}
