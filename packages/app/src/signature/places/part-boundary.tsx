// One page, place or pane that fails stays one: what is around it (the navigation, the chat, the sidebar) goes on, and
// it can be drawn anew. The error is reported as the app's own error page reports it (app.tsx, pages/error.tsx).
import * as Sentry from "@sentry/solid"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, ErrorBoundary, on, onCleanup, onMount, Show, type ParentProps } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { formatError } from "@/pages/error"
import { crashDetails, safely } from "../screens/startup/startup-model"
import { focusIsFree } from "../screens/startup/startup-screen"
import "./part-boundary.css"

type Part = {
  kind: "page" | "pane"
  /** What is shown: another one starts afresh, not on this one's error. */
  name?: string
  /** The way out, where nothing else on screen leads away. */
  onLeave?: () => void
}

export function PartBoundary(props: ParentProps<Part>) {
  return (
    <ErrorBoundary
      fallback={(error, reset) => {
        createEffect(on(() => props.name, reset, { defer: true }))
        return <PartError kind={props.kind} onLeave={props.onLeave} error={error} onRetry={reset} />
      }}
    >
      {props.children}
    </ErrorBoundary>
  )
}

function PartError(props: Omit<Part, "name"> & { error: unknown; onRetry: () => void }) {
  const language = useLanguage()
  const platform = usePlatform()
  const [copied, setCopied] = createSignal(false)
  const refs: { root?: HTMLDivElement; again?: HTMLButtonElement; timer?: ReturnType<typeof setTimeout> } = {}
  const details = crashDetails(() => formatError(props.error, language.t), language.t("vxs.startup.unreadable"))
  safely(() => Sentry.captureException(props.error), undefined)

  onMount(() => {
    void platform
      .recordFatalRendererError?.({
        error: details,
        url: location.href,
        version: platform.version,
        platform: platform.platform,
        os: platform.os,
      })
      .catch(() => undefined)
    // The part that failed took the focus with it.
    if (focusIsFree()) refs.again?.focus({ preventScroll: true })
  })
  onCleanup(() => clearTimeout(refs.timer))

  const retry = () => {
    // The button goes with this message: the part's own surroundings take the keyboard, or the button of the next try.
    const around = refs.root?.closest<HTMLElement>('[tabindex="-1"], [role="tabpanel"]')
    props.onRetry()
    if (!focusIsFree()) return
    around?.focus({ preventScroll: true })
  }
  const copy = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(details))
      .then(() => {
        setCopied(true)
        clearTimeout(refs.timer)
        refs.timer = setTimeout(() => setCopied(false), 2000)
      })
      .catch(() => undefined)

  return (
    <div data-vxs-part-error={props.kind} ref={refs.root}>
      <p role="alert">{language.t(props.kind === "pane" ? "vxs.frame.failed.pane" : "vxs.frame.failed.page")}</p>
      <div data-part="actions">
        <VxsButton ref={refs.again} kind="secondary" onClick={retry}>
          {language.t("vxs.frame.failed.again")}
        </VxsButton>
        <VxsButton kind="ghost" onClick={copy}>
          {language.t(copied() ? "vxs.startup.copied" : "vxs.startup.copyDetails")}
        </VxsButton>
        <Show when={props.onLeave}>
          {(leave) => (
            <VxsButton kind="ghost" onClick={() => leave()()}>
              {language.t("vxs.frame.failed.leave")}
            </VxsButton>
          )}
        </Show>
      </div>
    </div>
  )
}
