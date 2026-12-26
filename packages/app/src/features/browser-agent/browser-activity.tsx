import { For, Show, createMemo, createSignal, onMount } from "solid-js"
import { IconButton } from "@vectordevai/ui/icon-button"
import { useLanguage } from "@/context/language"
import { OPEN_PREVIEW, activityLabel, applyActivity, keepClosed, stopBrowser, visibleActivity } from "./activity"
import { browserAgentApi, type BrowserAgentActivity, type BrowserAgentApi } from "./types"

/**
 * Kept while the app runs: another page and back does not bring a closed indicator again, and a browser that closes
 * while another page shows takes its mark along, so the next one says so again.
 */
const [open, setOpen] = createSignal<ReadonlyMap<string, BrowserAgentActivity>>(new Map())
const [closed, setClosed] = createSignal<ReadonlySet<string>>(new Set())
const heard = new WeakSet<BrowserAgentApi>()

function hear(api: BrowserAgentApi | undefined) {
  if (!api?.onBrowserAgentActivity || heard.has(api)) return
  heard.add(api)
  api.onBrowserAgentActivity((event) => {
    setOpen((current) => applyActivity(current, event))
    setClosed((current) => keepClosed(current, event))
  })
}

/**
 * The indicator that the agent drives a browser no Preview shows: Preview closed, or a helper's browser, which no
 * Preview shows. "Show" opens Preview on the session's own browser; "Stop" closes the browser, its tabs and their
 * pages; "x" puts only the indicator away. The desktop announces every agent browser's activity to every main window; elsewhere this shows nothing.
 */
export function BrowserActivity(props: {
  sessionID?: string
  parentOf: (sessionID: string) => string | undefined
  /** Takes the keyboard once "x" put the last indicator away. */
  focusAfter?: () => void
}) {
  const language = useLanguage()
  const closers = new Map<string, HTMLButtonElement>()
  onMount(() => hear(browserAgentApi()))
  const items = createMemo(() =>
    props.sessionID
      ? visibleActivity(open(), props.sessionID, props.parentOf).filter(
          (item) => !closed().has(item.activity.contextId),
        )
      : [],
  )
  // Rows are kept by browser: news of one draws none anew, so the keyboard stays on the button it is on.
  const ids = createMemo(() => items().map((item) => item.activity.contextId))
  const stop = (contextId: string) => void stopBrowser(browserAgentApi(), contextId)
  // The indicator goes with the button that has the keyboard: the one after it takes it, else the one before.
  const close = (contextId: string) => {
    const at = ids().indexOf(contextId)
    const next = closers.get(ids()[at + 1] ?? ids()[at - 1] ?? "")
    setClosed((current) => new Set([...current, contextId]))
    if (next) return next.focus()
    props.focusAfter?.()
  }
  return (
    <Show when={items().length > 0}>
      <div
        data-component="browser-activity"
        role="status"
        class="pointer-events-none absolute top-2 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1"
      >
        <For each={ids()}>
          {(id) => (
            <Show when={items().find((item) => item.activity.contextId === id)}>
              {(item) => (
                <div class="pointer-events-auto flex max-w-[min(32rem,90vw)] items-center gap-2 rounded-full border border-border-weak-base bg-background-base px-3 py-1 text-12-regular text-text-base shadow-sm">
                  <span
                    class="size-1.5 shrink-0 rounded-full bg-icon-success-base"
                    classList={{ "animate-pulse": item().activity.busy }}
                  />
                  <span class="shrink-0">
                    {language.t(item().own ? "browser.activity.own" : "browser.activity.helper")}
                  </span>
                  <Show when={activityLabel(item().activity)}>
                    {(label) => (
                      <span class="min-w-0 truncate text-text-weak" title={item().activity.url}>
                        {label()}
                      </span>
                    )}
                  </Show>
                  <Show when={item().own}>
                    <button
                      type="button"
                      class="shrink-0 text-text-interactive-base hover:underline"
                      onClick={() => globalThis.window?.dispatchEvent(new CustomEvent(OPEN_PREVIEW))}
                    >
                      {language.t("browser.activity.show")}
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="shrink-0 text-text-critical-base hover:underline"
                    onClick={() => stop(id)}
                  >
                    {language.t("browser.activity.stop")}
                  </button>
                  <IconButton
                    icon="close-small"
                    variant="ghost"
                    class="-mr-1.5 h-5 w-5 shrink-0"
                    ref={(button: HTMLButtonElement) => closers.set(id, button)}
                    onClick={() => close(id)}
                    aria-label={language.t("common.dismiss")}
                  />
                </div>
              )}
            </Show>
          )}
        </For>
      </div>
    </Show>
  )
}
