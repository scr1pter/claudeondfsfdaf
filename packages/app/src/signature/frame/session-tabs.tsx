// The strip above the stage with a tab for each open session (context/tabs, the same list today's titlebar shows).
// The sidebar stays the main way to move; this is for the few sessions kept open. Drawn only when Settings asks.
import { useParams } from "@solidjs/router"
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { useServer } from "@/context/server"
import { useServerSync } from "@/context/server-sync"
import { tabKey, useTabs, type SessionTab } from "@/context/tabs"
import { useFrameContext } from "./frame-context"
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
          <Strip />
        </Portal>
      )}
    </Show>
  )
}

function Strip() {
  const ctx = useFrameContext()
  const tabs = useTabs()
  const server = useServer()
  const sync = useServerSync()
  const params = useParams()
  const list = createMemo(() => tabs.store.filter((tab): tab is SessionTab => tab.type === "session"))
  const active = (tab: SessionTab) => tab.server === server.key && tab.sessionId === params.id
  const title = (tab: SessionTab) =>
    (tab.server === server.key ? sync().session.get(tab.sessionId)?.title : undefined) ??
    ctx.t("vxs.frame.tabs.untitled")

  const close = (tab: SessionTab) => {
    // The one in front moves to its neighbour; closing another one leaves the page where it is.
    if (active(tab)) return tabs.removeSessionTab(tab)
    tabs.removeSessions({ server: tab.server, directory: "", sessionIDs: [tab.sessionId] })
  }

  return (
    <Show when={list().length > 0}>
      <nav data-vxs-session-tabs aria-label={ctx.t("vxs.frame.tabs")}>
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
