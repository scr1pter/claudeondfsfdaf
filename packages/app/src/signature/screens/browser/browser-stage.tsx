// What the browser needs of the session around it, whether or not its panel is open: the browser's own window, and
// the two second copies of the app that show one part of a session each. Draws nothing itself.
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useCommand } from "@/context/command"
import { usePrompt } from "@/context/prompt"
import { useSDK } from "@/context/sdk"
import { openSources } from "@/features/research/report-card"
import { OPEN_SOURCES, type OpenSources } from "@/features/research/research-model"
import { useSessionLayout } from "@/pages/session/session-layout"
import { handleNotificationClick } from "@/utils/notification-click"
import { useSignature } from "../../flag"
import { useFrameContext } from "../../frame/frame-context"
import { AFTER_CLOSE, handFocus } from "../../frame/hand-focus"
import type { PanelContext } from "../../registry/context"
import { askCopies, browserRuns, onCopyAsks, setBrowserView, surface } from "./control-store"
import { createBrowserController } from "./controller"
import { browserWindowApi } from "./desktop-window"
import { focusAsk } from "./focus-ask"
import { RunCardParts } from "./run-card"
import { onHanded } from "./hand-over"

/** The tasks whose browser is in a window of its own, and those whose tabs came back while another task was shown. */
const [windows, setWindows] = createStore<Record<string, "open" | "back" | undefined>>({})
const [reviews, setReviews] = createSignal<string>()
let listening = false

export const inOwnWindow = (contextId: string) => windows[contextId] === "open"

function listen() {
  const api = browserWindowApi()
  if (listening || !api || surface()) return
  listening = true
  api.onChange((event) => setWindows(event.contextId, event.open ? "open" : "back"))
  api.onShow((event) => {
    if (event.href) return handleNotificationClick(event.href)
    setReviews(event.contextId)
  })
  void api.list().then(
    (list) => list.forEach((id) => setWindows(id, "open")),
    () => undefined,
  )
}

export function BrowserStage() {
  const signature = useSignature()
  const layout = useSessionLayout()
  return (
    <Show when={signature() && layout.params.id} keyed>
      {(id) => (
        <Show when={surface()} fallback={<Main contextId={id} />}>
          {(kind) => (
            <Show when={kind() === "chat"} fallback={<OwnWindow />}>
              <ChatCard contextId={id} />
            </Show>
          )}
        </Show>
      )}
    </Show>
  )
}

/** Puts what the browser's own copy hands over into this copy's message. */
function takeHanded(contextId: string, to: "card" | "window") {
  const prompt = usePrompt()
  const command = useCommand()
  onCleanup(
    onHanded(contextId, (asked) => asked === to && (to === "card" || inOwnWindow(contextId)), {
      attach: (part) => {
        const draft = prompt.capture()
        draft.set([...draft.current(), part], draft.cursor())
        // Shell mode runs a line and carries no files.
        command.trigger("prompt.mode.normal")
      },
      write: () => command.trigger("input.focus"),
    }),
  )
}

function Main(props: { contextId: string }) {
  takeHanded(props.contextId, "window")
  const layout = useSessionLayout()
  const key = layout.sessionKey()
  listen()
  const beside = () => {
    layout.view().reviewPanel.open()
    void layout.tabs().open("preview")
    layout.tabs().setActive("preview")
  }
  createEffect(
    on(
      () => windows[props.contextId],
      (now) => {
        if (now === "open") {
          // The chat fills the stage; the page is in its own window.
          setBrowserView(key, "beside")
          if (layout.tabs().active() !== "preview") return
          layout.tabs().close("preview")
          // "Open in a window" goes with the panel, which drops the focus.
          handFocus(layout.view().reviewPanel.close, AFTER_CLOSE, true)
        }
        if (now !== "back") return
        setWindows(props.contextId, undefined)
        // Said too when the chat card over the full view kept crashing: there is no chat but the one beside it.
        setBrowserView(key, "beside")
        beside()
      },
    ),
  )
  createEffect(() => {
    if (reviews() !== props.contextId) return
    setReviews(undefined)
    focusAsk()
  })
  onCleanup(
    onCopyAsks(key, (act) => {
      // Only the window the card floats in: a second main window may show this session too.
      // Review is the session page's own: it also knows which file was asked for.
      if (act.do !== "pane" || act.pane === "review" || !browserRuns(key)) return
      if (act.sources) return openSources(act.sources)
      layout.view().reviewPanel.open()
      void layout.tabs().open(act.pane)
      layout.tabs().setActive(act.pane)
    }),
  )
  // Another pane, or a closed panel, ends the full view: the page comes back beside the chat.
  createEffect(() => {
    if (!browserRuns(key)) return
    if (layout.view().reviewPanel.opened() && layout.tabs().active() === "preview") return
    setBrowserView(key, "beside")
  })
  return null
}

/** The browser's own window shows its pane and nothing else, whatever this copy's saved layout says. */
function OwnWindow() {
  const layout = useSessionLayout()
  createEffect(() => {
    if (!layout.view().reviewPanel.opened()) layout.view().reviewPanel.open()
    if (layout.tabs().active() === "preview") return
    void layout.tabs().open("preview")
    layout.tabs().setActive("preview")
  })
  return null
}

/** The chat card shows the conversation and nothing else. */
function ChatCard(props: { contextId: string }) {
  takeHanded(props.contextId, "card")
  const layout = useSessionLayout()
  const frame = useFrameContext()
  const sdk = useSDK()
  const key = layout.sessionKey()
  createEffect(() => {
    if (layout.view().reviewPanel.opened()) layout.view().reviewPanel.close()
    if (layout.view().terminal.opened()) layout.view().terminal.close()
  })
  const sources = (event: Event) =>
    askCopies(key, { do: "pane", pane: "sources", sources: (event as CustomEvent<OpenSources>).detail })
  window.addEventListener(OPEN_SOURCES, sources)
  onCleanup(() => window.removeEventListener(OPEN_SOURCES, sources))
  const ctx: PanelContext = { ...frame, session: { id: props.contextId, directory: sdk().directory } }
  const browser = createBrowserController({ ctx, contextId: props.contextId, sessionKey: key, watching: true })
  onCleanup(onCopyAsks(key, (act) => (act.do === "review" ? focusAsk() : undefined)))
  return (
    <RunCardParts
      browser={browser}
      onDrag={(dx, dy) => askCopies(key, { do: "drag", dx, dy })}
      onDrop={(dx, dy) => askCopies(key, { do: "drop", dx, dy })}
    />
  )
}
