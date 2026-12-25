// The Settings frame: the navigation, in the sidebar's place, and the page (Settings-General shell=takeover). It takes
// the whole window (frame/window-cover.ts). The page comes from the address, /place/settings/<page>/<section>; with a
// section the page opens scrolled to it.
import { useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show, Suspense } from "solid-js"
import { Dynamic } from "solid-js/web"
import { resolveRouteServer, useServer } from "@/context/server"
import { decode64 } from "@/utils/base64"
import { signatureSample } from "../data/sample"
import { useFrameContext } from "../frame/frame-context"
import { provideCoverLeave } from "../frame/window-cover"
import { createLeave } from "../places/leave"
import { PartBoundary } from "../places/part-boundary"
import { settingsPages } from "../registry/load.glob"
import { placeHref } from "../registry/places"
import { visibleSettingsPages } from "../registry/settings-pages"
import { refreshSettingsFacts } from "./facts"
import { SettingsNav } from "./nav"
import { keepFocus } from "./pages/keep-focus"
import { SettingsPage } from "./parts"
import { parseSettingsRest, settingsCatalogue } from "./search-index"
import { SettingsServerGate } from "./server-scope"

const DIALOG = '[role="dialog"], [role="alertdialog"], [data-dialog-layer]'

export function SettingsShell(props: { rest: string }) {
  const ctx = useFrameContext()
  const location = useLocation()
  const target = () => parseSettingsRest(props.rest)
  // An address with a page that does not exist, that this build does not have yet or that this person does not have,
  // opens General. Zero data retention opens anyway: the page says itself why the engine does not have it.
  // A memo: a fact that arrives later must not start the page that is already open again.
  const page = createMemo(() => {
    const id = target().page
    const def = settingsPages.get(id)
    if (def) return id === "zdr" || visibleSettingsPages([def], ctx).length ? id : "general"
    return import.meta.env.DEV && settingsCatalogue.some((entry) => entry.id === id) ? id : "general"
  })
  const definition = () => settingsPages.get(page())
  const row = () => definition() ?? settingsCatalogue.find((entry) => entry.id === page())
  // A page nobody has built yet still opens in today's dialog, over this one. The boards' sample shows its empty page.
  const pick = (id: string) => {
    if (id === page()) return
    if (!settingsPages.get(id) && !signatureSample().settings) return ctx.bridge.open.settings(id)
    ctx.navigate(placeHref("settings", id))
  }
  const [content, setContent] = createSignal<HTMLElement>()
  // On every page a button may go when it is pressed (Remove, Clear, Vote): the keyboard goes on in its section.
  const hold = (element: HTMLElement) => {
    setContent(element)
    keepFocus(element)
  }
  const { leaving: closing, run: close } = createLeave(ctx, "settings")
  const server = useServer()
  onCleanup(provideCoverLeave(close))
  onCleanup(() => {
    if (!closing()) return
    // The server of the session behind Settings may have been deleted on the Servers page. A tick later, when the
    // address is the one that was gone back to.
    setTimeout(() => {
      const routed = decode64(/^\/server\/([^/]+)/.exec(location.pathname)?.[1])
      if (routed && !resolveRouteServer(server.list, routed)) ctx.navigate("/")
    })
  })

  onMount(() => {
    refreshSettingsFacts()
    // The page takes the focus, so Tab goes on from here. What opened Settings (the sidebar's gear, the message box) is
    // off the screen now. An open dialog keeps it.
    if (document.activeElement?.closest(DIALOG)) return
    content()?.focus({ preventScroll: true })
  })

  // A new page starts at its top; a section in the address scrolls to its heading, which takes the focus and is marked
  // for a moment.
  createEffect(
    on([page, () => target().section, content], ([, section, scroller]) => {
      if (!scroller) return
      scroller.scrollTop = 0
      if (!section) return
      const show = () => {
        const found = [...scroller.querySelectorAll<HTMLElement>("[data-section]")].find(
          (element) => element.dataset.section === section,
        )
        if (!found) return false
        found.scrollIntoView({ block: "start" })
        found.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true })
        found.dataset.found = ""
        const mark = setTimeout(() => delete found.dataset.found, 1600)
        ends.push(() => {
          clearTimeout(mark)
          delete found.dataset.found
        })
        return true
      }
      const ends: (() => void)[] = []
      onCleanup(() => ends.forEach((end) => end()))
      // A page that still loads, or waits for the desktop app's answer, has no such heading yet: look again on every
      // change until it is there or the person moves on, so the page never jumps under someone who is using it.
      const observer = new MutationObserver(() => show() && stop())
      const moves = ["wheel", "touchmove", "pointerdown", "keydown"] as const
      const stop = () => {
        observer.disconnect()
        moves.forEach((name) => window.removeEventListener(name, stop, true))
      }
      const frame = requestAnimationFrame(() => {
        if (show()) return
        observer.observe(scroller, { childList: true, subtree: true, attributeFilter: ["data-section"] })
        moves.forEach((name) => window.addEventListener(name, stop, { capture: true, passive: true }))
      })
      ends.push(() => {
        cancelAnimationFrame(frame)
        stop()
      })
    }),
  )

  // A button that opens another page goes with its own page: the keyboard goes on in the new one.
  createEffect(
    on(
      page,
      () => {
        const frame = requestAnimationFrame(() => {
          if (document.activeElement && document.activeElement !== document.body) return
          content()?.focus({ preventScroll: true })
        })
        onCleanup(() => cancelAnimationFrame(frame))
      },
      { defer: true },
    ),
  )

  return (
    <section
      data-vxs-settings="root"
      data-closing={closing() ? "" : undefined}
      aria-label={ctx.t("vxs.settings.title")}
    >
      {/* The window is dragged by its first 44 px. It comes first: the controls after it opt out. */}
      <div data-vxs-settings="drag" aria-hidden="true" />
      <SettingsNav page={page()} onPick={pick} onBack={close} />
      <div data-vxs-settings="body">
        <div data-vxs-settings="content" data-page={page()} tabIndex={-1} ref={hold}>
          {/* A page nobody has built yet shows its title (development builds only: elsewhere its row opens today's dialog). */}
          <Show
            when={definition()}
            keyed
            fallback={<Show when={row()}>{(entry) => <SettingsPage title={ctx.t(entry().label)} />}</Show>}
          >
            {(def) => (
              <PartBoundary kind="page">
                <Suspense>
                  <SettingsServerGate page={def.id}>
                    <Dynamic component={def.component} />
                  </SettingsServerGate>
                </Suspense>
              </PartBoundary>
            )}
          </Show>
        </div>
      </div>
    </section>
  )
}
