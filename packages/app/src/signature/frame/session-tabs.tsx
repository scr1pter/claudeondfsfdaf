// The strip above the stage with a tab for each open session (context/tabs, the same list today's titlebar shows).
// The sidebar stays the main way to move; this is for the few sessions kept open. Drawn only when Settings asks.
import { useLocation, useNavigate, useParams } from "@solidjs/router"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { tabHref, tabKey, useTabs, type SessionTab } from "@/context/tabs"
import { useFrameContext } from "./frame-context"
import { useShellSidebar } from "./stores"
import { useShellSessionTabs } from "./tabs-store"
import "./session-tabs.css"

export function SessionTabs() {
  const strip = useShellSessionTabs()
  // The stage is in the document only once the layout around this component is.
  const [stage, setStage] = createSignal<Element>()
  onMount(() => queueMicrotask(() => setStage(document.querySelector("[data-vxs-stage]") ?? undefined)))
  return (
    <Show when={strip.shown() && stage()}>
      {(mount) => (
        <Portal mount={mount()}>
          <Strip stage={mount()} />
        </Portal>
      )}
    </Show>
  )
}

function Strip(props: { stage: Element }) {
  const ctx = useFrameContext()
  const tabs = useTabs()
  const server = useServer()
  const sync = useServerSync()
  const params = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const sidebar = useShellSidebar()
  const list = createMemo(() => tabs.store.filter((tab): tab is SessionTab => tab.type === "session"))
  // The strip is the window's first row then, so the header under it leaves no room for the window's buttons (frame.css).
  createEffect(() => {
    if (!list().length) return
    const stage = props.stage
    stage.setAttribute("data-vxs-tabbed", "")
    onCleanup(() => stage.removeAttribute("data-vxs-tabbed"))
  })
  // As the titlebar matches a route to its tab: the session itself, or the one that launched the helper shown.
  const current = createMemo(() => {
    const own = list().find((tab) => tabHref(tab) === location.pathname)
    if (own) return own
    const parentID = params.id ? sync().session.get(params.id)?.parentID : undefined
    return list().find((tab) => tab.server === server.key && tab.sessionId === parentID)
  })
  const active = (tab: SessionTab) => current() === tab
  const title = (tab: SessionTab) =>
    (tab.server === server.key ? sync().session.get(tab.sessionId)?.title : undefined) ??
    ctx.t("vxs.frame.tabs.untitled")

  const close = (tab: SessionTab) => {
    // The one in front moves to its neighbour on the strip first; then, like any other, its tab is taken away.
    if (active(tab)) {
      const index = list().indexOf(tab)
      const next = list()[index + 1] ?? list()[index - 1]
      if (next) tabs.select(next)
      if (!next) navigate("/")
    }
    tabs.removeSessions({ server: tab.server, directory: "", sessionIDs: [tab.sessionId] })
  }

  return (
    <Show when={list().length > 0}>
      <nav
        data-vxs-session-tabs
        data-clear-chrome={sidebar.mode() === "hidden" ? "" : undefined}
        data-beside-rail={sidebar.mode() === "rail" ? "" : undefined}
        aria-label={ctx.t("vxs.frame.tabs")}
      >
        <For each={list()}>
          {(tab) => (
            <div data-part="tab" data-active={active(tab) ? "" : undefined} data-key={tabKey(tab)}>
              <button
                type="button"
                data-part="open"
                aria-current={active(tab) ? "page" : undefined}
                title={title(tab)}
                onClick={() => tabs.select(tab)}
              >
                {title(tab)}
              </button>
              <button
                type="button"
                data-part="close"
                aria-label={ctx.t("vxs.frame.tabs.close", { title: title(tab) })}
                onClick={() => close(tab)}
              >
                ×
              </button>
            </div>
          )}
        </For>
      </nav>
    </Show>
  )
}
