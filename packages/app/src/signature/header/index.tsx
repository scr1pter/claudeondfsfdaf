// Header row 1 (FRAME 4): 44 tall, left padding by sidebar mode (frame/sidebar-store.ts), the room of the frame's Show sidebar,
// Back and Forward while the sidebar is hidden (3.11; frame/hidden-chrome.tsx draws them), then the route's own parts.
// A session draws its title, chips and toolbar (row1.tsx); New session and places draw a plain title. The Live pill
// sits before the toolbar whenever the sidebar is not expanded. session.tsx, new-session.tsx and home.tsx render
// <SignatureHeader/>; row 2 lives in the transcript (row2.tsx).
import { createEffect, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useFrameContext } from "../frame/frame-context"
import { headerPaddingLeft } from "../frame/sidebar-store"
import { WalkthroughAutoStart } from "../screens/walkthrough/auto-start"
import { LivePill } from "./live-popover"
import { SessionChips, SessionTitle, SessionTools } from "./row1"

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
  const [state, setState] = createStore({ scrolled: false })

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
      style={{ "padding-left": headerPaddingLeft(ctx.sidebar.mode()) }}
    >
      <Show when={ctx.sidebar.mode() === "hidden"}>
        <span data-vxs-part="header-sidebar-room" />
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
        <SessionChips child />
      </Show>
      <span data-vxs-part="header-spacer" />
      <LivePill anchor={() => ref} />
      <Show when={props.kind === "session"}>
        <SessionTools />
        <WalkthroughAutoStart />
      </Show>
      {props.children}
    </header>
  )
}
