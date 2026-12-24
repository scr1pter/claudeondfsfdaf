// The Settings frame: the route header, the navigation and the page (Settings-General shell=route). The page comes
// from the address, /place/settings/<page>/<section>; with a section the page opens scrolled to it.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { useIsRouting, useLocation } from "@solidjs/router"
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show, Suspense } from "solid-js"
import { Dynamic } from "solid-js/web"
import { resolveRouteServer, useServer } from "@/context/server"
import { decode64 } from "@/utils/base64"
import { signatureSample } from "../data/sample"
import { useFrameContext } from "../frame/frame-context"
import { settingsPages } from "../registry/load.glob"
import { parsePlacePath, placeHref } from "../registry/places"
import { visibleSettingsPages } from "../registry/settings-pages"
import { canBack, historyBack } from "../sidebar/top/history"
import { refreshSettingsFacts } from "./facts"
import { SettingsNav } from "./nav"
import { SettingsPage } from "./parts"
import { parseSettingsRest, settingsCatalogue } from "./search-index"

/** Anything open over the page takes Escape first. */
const OVER = '[role="dialog"], [role="alertdialog"], [data-vxs="menu"], [data-vxs="popover"]'

/**
 * After Close the focus goes back to what had it when Settings opened. That is often gone (it was in the session, which
 * is built again): then the message box takes it, as soon as it is there. Never takes it from anything else.
 */
function returnFocus(opener: Element | null) {
  const started = performance.now()
  const timer = setInterval(() => {
    const free = !document.activeElement || document.activeElement === document.body
    const kept = opener instanceof HTMLElement && opener !== document.body && opener.isConnected
    const target = kept ? opener : document.querySelector<HTMLElement>('[data-component="prompt-input"]')
    if (free) target?.focus({ preventScroll: true })
    if (!free || target || performance.now() - started > 3000) clearInterval(timer)
  }, 50)
}

export function SettingsShell(props: { rest: string }) {
  const opener = document.activeElement
  const ctx = useFrameContext()
  const location = useLocation()
  const routing = useIsRouting()
  const hairline = createScrolledHairline()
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
  const [closing, setClosing] = createSignal(false)
  const server = useServer()

  // Close goes back past every Settings page that was opened, one step of the app's own history at a time, so Back and
  // Forward stay in step with it. Settings opened by address has nothing before it: Home. A step that goes nowhere
  // ends at Home too, or the closed page would stay on screen; one still on its way (a slow page, a busy computer) is
  // waited for.
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  const home = () => ctx.navigate("/")
  const arrive = () => {
    if (!routing()) return home()
    stuck.timer = setTimeout(arrive, 100)
  }
  const step = () => {
    clearTimeout(stuck.timer)
    if (!canBack()) return home()
    stuck.timer = setTimeout(arrive, 500)
    historyBack(ctx.trigger)
  }
  const close = () => {
    if (closing()) return
    setClosing(true)
    step()
  }
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (!closing()) return
    // The server of the session behind Settings may have been deleted on the Servers page. A tick later, when the
    // address is the one that was gone back to.
    setTimeout(() => {
      const routed = decode64(/^\/server\/([^/]+)/.exec(location.pathname)?.[1])
      if (routed && !resolveRouteServer(server.list, routed)) home()
    })
    returnFocus(opener)
  })
  createEffect(
    on(
      () => location.pathname + location.search + location.hash,
      () => {
        if (closing() && parsePlacePath(location.pathname)?.id === "settings") step()
      },
      { defer: true },
    ),
  )

  onMount(() => {
    refreshSettingsFacts()
    // Opened with nothing focused (a shortcut, a link): the page takes the focus, so Tab goes on from here.
    if (document.activeElement === document.body) content()?.focus({ preventScroll: true })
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
        <SettingsNav page={page()} onPick={pick} />
        <div
          data-vxs-settings="content"
          data-page={page()}
          tabIndex={-1}
          ref={setContent}
          onScroll={hairline.onScroll}
        >
          {/* A page nobody has built yet shows its title (development builds only: elsewhere its row opens today's dialog). */}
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
