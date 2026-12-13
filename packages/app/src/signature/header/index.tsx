// Header row 1 (FRAME 4): 44 tall, left padding 20 / 26 / 78 by sidebar mode, the Show sidebar group when the sidebar
// is hidden (3.11), then the route's own parts. A session draws its title, chips and toolbar (row1.tsx); New session
// and places draw a plain title. The Live pill sits before the toolbar whenever the sidebar is not expanded.
// session.tsx, new-session.tsx and home.tsx render <SignatureHeader/>; row 2 lives in the transcript (row2.tsx).
import { useLocation } from "@solidjs/router"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { createEffect, on, onCleanup, onMount, Show, untrack, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useFrameContext } from "../frame/frame-context"
import { headerPaddingLeft } from "../frame/sidebar-store"
import { BackGlyph, ForwardGlyph, HideSidebarGlyph } from "../sidebar/glyphs"
import { shortcut } from "../sidebar/keys"
import { canBack, canForward, followHistory, historyBack, historyForward } from "../sidebar/top/history"
import { LivePill } from "./live-popover"
import { SessionTitle, SessionTools } from "./row1"

export type SignatureHeaderProps = {
  kind: "session" | "new" | "place"
  title?: string
  project?: string
  /** Right side (toolbar) content. */
  children?: JSX.Element
}

export function SignatureHeader(props: SignatureHeaderProps) {
  let ref: HTMLElement | undefined
  let scroller: HTMLElement | undefined
  const ctx = useFrameContext()
  const location = useLocation()
  const [state, setState] = createStore({ scrolled: false })

  // The hidden sidebar takes its chrome row, and the row's history follower, off the page: the group below is the
  // same three buttons (FRAME 3.11), so it follows history in the row's place and Forward stays dimmed until there
  // is somewhere to go. One follower at a time: the row follows while the sidebar is expanded.
  createEffect(() => {
    if (ctx.sidebar.mode() !== "hidden") return
    const current = `${location.pathname}${location.search}${location.hash}`
    untrack(() => followHistory(current))
  })

  // The hairline under row 1 appears once the transcript has scrolled (FRAME 4.1). Scroll events do not bubble, so
  // this listens in the capture phase and only reads the scroller that holds row 2.
  onMount(() => {
    const onScroll = (event: Event) => {
      if (props.kind !== "session" || !(event.target instanceof HTMLElement)) return
      if (!scroller?.isConnected) {
        if (!event.target.querySelector("[data-vxs-row2]")) return
        scroller = event.target
      }
      if (event.target !== scroller) return
      setState("scrolled", scroller.scrollTop > 0)
    }
    document.addEventListener("scroll", onScroll, { capture: true, passive: true })
    onCleanup(() => document.removeEventListener("scroll", onScroll, { capture: true }))
  })
  createEffect(
    on(
      () => props.title,
      () => setState("scrolled", (scroller?.isConnected && scroller.scrollTop > 0) || false),
      { defer: true },
    ),
  )

  return (
    <header
      ref={ref}
      data-vxs-header
      data-vector-session-header={props.kind === "session" ? "" : undefined}
      data-kind={props.kind}
      data-sidebar={ctx.sidebar.mode()}
      data-scrolled={state.scrolled ? "" : undefined}
      style={{ "padding-left": `${headerPaddingLeft(ctx.sidebar.mode())}px` }}
    >
      <Show when={ctx.sidebar.mode() === "hidden"}>
        <div data-vxs-part="header-sidebar-group">
          <VxsIconButton
            size={28}
            label={ctx.t("vxs.frame.sidebar.show")}
            title={`${ctx.t("vxs.frame.sidebar.show")}  ${shortcut(ctx, "⌘B", "Ctrl+B")}`}
            onClick={() => ctx.sidebar.toggle()}
          >
            <HideSidebarGlyph />
          </VxsIconButton>
          <VxsIconButton
            size={28}
            label={ctx.t("vxs.frame.back")}
            title={`${ctx.t("vxs.frame.back")}  ${shortcut(ctx, "⌘[", "Ctrl+[")}`}
            disabled={!canBack()}
            onClick={() => historyBack(ctx.trigger)}
          >
            <BackGlyph />
          </VxsIconButton>
          <VxsIconButton
            size={28}
            label={ctx.t("vxs.frame.forward")}
            title={`${ctx.t("vxs.frame.forward")}  ${shortcut(ctx, "⌘]", "Ctrl+]")}`}
            disabled={!canForward()}
            onClick={() => historyForward(ctx.trigger)}
          >
            <ForwardGlyph />
          </VxsIconButton>
        </div>
      </Show>
      <Show
        when={props.kind === "session"}
        fallback={
          <Show
            when={props.kind === "new"}
            fallback={
              <div data-vxs-part="header-title-group">
                <span data-vxs-part="header-title">{props.title}</span>
                <Show when={props.project}>
                  <span data-vxs-part="header-project">{props.project}</span>
                </Show>
              </div>
            }
          >
            <span data-vxs-part="header-new">{ctx.t("vxs.frame.newSession")}</span>
          </Show>
        }
      >
        <SessionTitle title={props.title} project={props.project} />
      </Show>
      <span data-vxs-part="header-spacer" />
      <LivePill anchor={() => ref} />
      <Show when={props.kind === "session"}>
        <SessionTools />
      </Show>
      {props.children}
    </header>
  )
}
