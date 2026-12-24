// The one route for every place: /place/:id/*rest (app.tsx). Draws the place inside the stage, under the ROUTE header
// when the place asks for it. An unknown id, or the flag off, goes back to Home, but only once the settings have loaded:
// before that the flag reads as off, and a place opened by its address or by a reload would be sent away.
//
// Escape presses the place's own Close button when nothing in the place took the key first (escape.ts). A place without
// one is left in the way the others are (leave.ts).
import { VxsRouteHeader, VxsRouteHeaderFrame } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { Navigate, useParams } from "@solidjs/router"
import { createMemo, on, onCleanup, onMount, Show, type ComponentProps } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useSignature } from "../flag"
import { useFrameContext } from "../frame/frame-context"
import { useShellSidebar } from "../frame/stores"
import { LivePill } from "../header/live-popover"
import { places } from "../registry/load.glob"
import { onLeftoverEscape } from "./escape"
import { createLeave } from "./leave"

export function PlaceOutlet() {
  const params = useParams<{ id: string; rest?: string }>()
  const settings = useSettings()
  const signature = useSignature()
  const language = useLanguage()
  const platform = usePlatform()
  const sidebar = useShellSidebar()
  const ctx = useFrameContext()
  const place = () => places.get(params.id)
  let root: HTMLDivElement | undefined

  const leave = createMemo(
    on(
      () => place()?.id,
      (id) => (id ? createLeave(ctx, id) : undefined),
    ),
  )
  const close = () => {
    if (leave()?.leaving()) return
    const button = root?.querySelector<HTMLElement>('[data-vxs="route-header"] [data-vxs="route-close"]')
    if (button) return button.click()
    leave()?.run()
  }
  onMount(() => onCleanup(onLeftoverEscape(() => root, close)))

  return (
    <Show when={settings.ready()}>
      <Show when={signature() && place()} fallback={<Navigate href="/" />}>
        {(def) => (
          <VxsRouteHeaderFrame.Provider
            value={{ sidebar: sidebar.mode, live: (header) => <LivePill anchor={header} /> }}
          >
            <div ref={root} data-vxs-place={def().id}>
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
