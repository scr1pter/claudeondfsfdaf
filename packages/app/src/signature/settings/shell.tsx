// The Settings frame: the route header, the navigation and the page (Settings-General shell=route). The page comes
// from the address, /place/settings/<page>/<section>; with a section the page opens scrolled to it.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { createEffect, createSignal, on, onCleanup, onMount, Show, Suspense } from "solid-js"
import { Dynamic } from "solid-js/web"
import { useServer } from "@/context/server"
import { useFrameContext } from "../frame/frame-context"
import { settingsPages } from "../registry/load.glob"
import { parsePlacePath, placeHref } from "../registry/places"
import { canBack, historyBack } from "../sidebar/top/history"
import { SettingsNav } from "./nav"
import { SettingsPage } from "./parts"
import { parseSettingsRest, settingsCatalogue, settingsRow } from "./search-index"

/** The repository a page's own settings are about (Memory, Repository trust, GitHub): the one used last. */
export function useSettingsRepository() {
  const server = useServer()
  return () => server.projects.last()
}

/** Anything open over the page takes Escape first. */
const OVER = '[role="dialog"], [role="alertdialog"], [data-vxs="menu"], [data-vxs="popover"]'

export function SettingsShell(props: { rest: string }) {
  const ctx = useFrameContext()
  const hairline = createScrolledHairline()
  const target = () => parseSettingsRest(props.rest)
  // An address with a page that does not exist opens General.
  const page = () => {
    const id = target().page
    return settingsPages.get(id) || settingsCatalogue.some((entry) => entry.id === id) ? id : "general"
  }
  const definition = () => settingsPages.get(page())
  const row = () => {
    const id = settingsRow(page())
    return settingsPages.get(id) ?? settingsCatalogue.find((entry) => entry.id === id)
  }
  const [content, setContent] = createSignal<HTMLElement>()
  const [closing, setClosing] = createSignal(false)

  // Close goes back past every Settings page that was opened, one step of the app's own history at a time, so Back and
  // Forward stay in step with it. Settings opened by address has nothing before it: Home.
  const step = () => (canBack() ? historyBack(ctx.trigger) : ctx.navigate("/"))
  const close = () => {
    if (closing()) return
    setClosing(true)
    step()
  }
  createEffect(
    on(
      ctx.pathname,
      (pathname) => {
        if (closing() && parsePlacePath(pathname)?.id === "settings") step()
      },
      { defer: true },
    ),
  )

  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (document.querySelector(OVER)) return
      event.preventDefault()
      close()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })

  // A new page starts at its top; a section in the address scrolls to its heading, which takes the focus and is marked
  // for a moment.
  createEffect(
    on([page, () => target().section, content], ([, section, scroller]) => {
      if (!scroller) return
      scroller.scrollTop = 0
      if (!section) return
      const timers: { frame?: number; mark?: ReturnType<typeof setTimeout> } = {}
      timers.frame = requestAnimationFrame(() => {
        const found = [...scroller.querySelectorAll<HTMLElement>("[data-section]")].find(
          (element) => element.dataset.section === section,
        )
        if (!found) return
        found.scrollIntoView({ block: "start" })
        found.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true })
        found.dataset.found = ""
        timers.mark = setTimeout(() => delete found.dataset.found, 1600)
      })
      onCleanup(() => {
        if (timers.frame) cancelAnimationFrame(timers.frame)
        clearTimeout(timers.mark)
      })
    }),
  )

  return (
    <section
      data-vxs-settings="root"
      data-closing={closing() ? "" : undefined}
      aria-label={ctx.t("vxs.settings.title")}
    >
      <VxsRouteHeader
        glyph={<VxsIcon name="gear" size={14} />}
        title={ctx.t("vxs.settings.title")}
        subtitle={row() ? ctx.t(row()!.group) : undefined}
        scrolled={hairline.scrolled()}
        closeLabel={ctx.t("vxs.settings.close")}
        closeTitle={`${ctx.t("vxs.settings.close")}  Esc`}
        onClose={close}
        windows={ctx.platform.desktop && ctx.platform.os === "windows"}
      />
      <div data-vxs-settings="body">
        <SettingsNav page={page()} onPick={(id) => id !== page() && ctx.navigate(placeHref("settings", id))} />
        <div data-vxs-settings="content" data-page={page()} ref={setContent} onScroll={hairline.onScroll}>
          {/* A page nobody has built yet shows its title (development builds only: the navigation lists no such page). */}
          <Show
            when={definition()}
            keyed
            fallback={<Show when={row()}>{(entry) => <SettingsPage title={ctx.t(entry().label)} />}</Show>}
          >
            {(def) => (
              <Suspense>
                <Dynamic component={def.component} />
              </Suspense>
            )}
          </Show>
        </div>
      </div>
    </section>
  )
}
