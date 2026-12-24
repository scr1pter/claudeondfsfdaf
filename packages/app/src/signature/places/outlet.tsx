// The one route for every place: /place/:id/*rest (app.tsx). Draws the place inside the stage, under the ROUTE header
// when the place asks for it. An unknown id, or the flag off, goes back to Home, but only once the settings have loaded:
// before that the flag reads as off, and a place opened by its address or by a reload would be sent away.
//
// Escape presses the place's own Close button when nothing in the place took the key first (escape.ts), and once a
// place is closed the focus goes back to where it was.
import { VxsRouteHeader, VxsRouteHeaderFrame } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Navigate, useLocation, useParams } from "@solidjs/router"
import { createComputed, createEffect, on, onCleanup, onMount, Show, type ComponentProps } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useSignature } from "../flag"
import { useFrameContext } from "../frame/frame-context"
import { useShellSidebar } from "../frame/stores"
import { LivePill } from "../header/live-popover"
import { places } from "../registry/load.glob"
import { canBack, historyBack } from "../sidebar/top/history"
import { onLeftoverEscape } from "./escape"
import { returnFocus } from "./return-focus"

export function PlaceOutlet() {
  const params = useParams<{ id: string; rest?: string }>()
  const settings = useSettings()
  const signature = useSignature()
  const language = useLanguage()
  const platform = usePlatform()
  const sidebar = useShellSidebar()
  const ctx = useFrameContext()
  const location = useLocation()
  const place = () => places.get(params.id)
  let root: HTMLDivElement | undefined

  // Only a place that was closed gives the focus back. A link that leads on from it says itself where the focus goes.
  let closing: string | undefined
  createComputed(
    on(
      () => place()?.id,
      (id) => {
        const opener = document.activeElement
        closing = undefined
        onCleanup(() => closing === id && returnFocus(opener))
      },
    ),
  )
  const step = () => (canBack() ? historyBack(ctx.trigger) : ctx.navigate("/"))
  const close = () => {
    const button = root?.querySelector<HTMLElement>('[data-vxs="route-header"] [data-vxs="route-close"]')
    if (button) return button.click()
    closing = place()?.id
    step()
  }
  // A place without a Close button of its own can have opened more than one page: all of them are stepped over.
  createEffect(
    on(
      () => location.pathname + location.search,
      () => closing && closing === place()?.id && !root?.querySelector('[data-vxs="route-close"]') && step(),
      { defer: true },
    ),
  )
  onMount(() => onCleanup(onLeftoverEscape(() => root, close)))

  return (
    <Show when={settings.ready()}>
      <Show when={signature() && place()} fallback={<Navigate href="/" />}>
        {(def) => (
          <VxsRouteHeaderFrame.Provider
            value={{ sidebar: sidebar.mode, live: (header) => <LivePill anchor={header} /> }}
          >
            <div
              ref={root}
              data-vxs-place={def().id}
              onClick={(event) => {
                if (event.target.closest('[data-vxs="route-close"]')) closing = def().id
              }}
            >
              <Show when={def().header === "route"}>
                <VxsRouteHeader
                  title={language.t(def().title)}
                  subtitle={def().subtitle ? language.t(def().subtitle!) : undefined}
                  glyph={<VxsIcon name={def().glyph as ComponentProps<typeof VxsIcon>["name"]} size={16} />}
                  windows={platform.os === "windows"}
                />
              </Show>
              <div data-vxs-part="place-body">
                <Dynamic component={def().component} id={def().id} rest={params.rest ?? ""} />
              </div>
            </div>
          </VxsRouteHeaderFrame.Provider>
        )}
      </Show>
    </Show>
  )
}
