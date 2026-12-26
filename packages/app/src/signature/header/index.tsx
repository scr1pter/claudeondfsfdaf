// Header row 1 (FRAME 4): 44 tall, left padding by sidebar mode (frame/sidebar-store.ts), the room of the frame's Show sidebar,
// Back and Forward while the sidebar is hidden (3.11; frame/hidden-chrome.tsx draws them), then the route's own parts.
// A session draws its title, chips and toolbar (row1.tsx); New session and places draw a plain title. The Live pill
// sits before the toolbar whenever the sidebar is not expanded. session.tsx, new-session.tsx and home.tsx render
// <SignatureHeader/>. The transcript puts its menu beside a session's title (row2.tsx).
import { onCleanup, onMount, Show, type JSX } from "solid-js"
import { useFrameContext } from "../frame/frame-context"
import { headerPaddingLeft } from "../frame/sidebar-store"
import { WalkthroughAutoStart } from "../screens/walkthrough/auto-start"
import { LivePill } from "./live-popover"
import { headerRoom, setHeaderRoom } from "./room"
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
  let menu: HTMLElement | undefined
  const ctx = useFrameContext()
  onMount(() => {
    if (!menu) return
    setHeaderRoom(menu)
    // The next session's header may stand there before this one goes.
    onCleanup(() => headerRoom() === menu && setHeaderRoom(undefined))
  })

  return (
    <header
      ref={ref}
      data-vxs-header
      data-vector-session-header={props.kind === "session" ? "" : undefined}
      data-kind={props.kind}
      data-sidebar={ctx.sidebar.mode()}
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
        <span ref={menu} data-vxs-part="header-menu" />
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
