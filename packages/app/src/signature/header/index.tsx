// Header row 1 (FRAME 4): 44 tall, left padding 20 / 26 / 78 by sidebar mode, the Show sidebar group when the sidebar
// is hidden (3.11), then the route's contents. Session routes draw row1.tsx (title, Live pill, branch, status, tools,
// Panels) and keep today's [data-vector-session-header] hook; New session draws "New session", the Live pill and
// Terminal; places draw their title and their own toolbar. Row 2 lives in the timeline (row2.tsx).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { Match, Show, Switch, type JSX } from "solid-js"
import { useSessionHeaderState } from "@/components/session/use-session-header-state"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { headerPaddingLeft } from "../frame/sidebar-store"
import { useShellSidebar } from "../frame/stores"
import { LivePill } from "./live-popover"
import { SessionRow1, TerminalButton } from "./row1"
import { transcriptScrolled } from "./row2"

export type SignatureHeaderProps = {
  kind: "session" | "new" | "place"
  title?: string
  project?: string
  /** Right side (toolbar) content. */
  children?: JSX.Element
}

function SessionContents() {
  const state = useSessionHeaderState()
  return <SessionRow1 state={state} />
}

function NewContents() {
  const language = useLanguage()
  const command = useCommand()
  return (
    <>
      <span data-vxs-part="header-new">{language.t("vxs.frame.newSession")}</span>
      <span data-vxs-part="header-spacer" />
      <LivePill />
      <TerminalButton pressed={false} onClick={() => command.trigger("terminal.toggle")} />
    </>
  )
}

export function SignatureHeader(props: SignatureHeaderProps) {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  const command = useCommand()
  const show = () => language.t("vxs.frame.sidebar.show")

  return (
    <header
      data-vxs-header
      data-kind={props.kind}
      data-sidebar={sidebar.mode()}
      data-scrolled={props.kind === "session" && transcriptScrolled() ? "" : undefined}
      data-vector-session-header={props.kind === "session" ? "" : undefined}
      style={{ "padding-left": `${headerPaddingLeft(sidebar.mode())}px` }}
    >
      <Show when={sidebar.mode() === "hidden"}>
        <div data-vxs-part="header-sidebar-group">
          <VxsIconButton
            size={28}
            iconSize={16}
            name="sidebar-show"
            label={show()}
            title={`${show()}  ⌘B`}
            onClick={() => sidebar.toggle()}
          />
          <VxsIconButton
            size={28}
            name="chevron-left"
            label={language.t("vxs.frame.back")}
            title={`${language.t("vxs.frame.back")}  ⌘[`}
            onClick={() => command.trigger("common.goBack")}
          />
          <VxsIconButton
            size={28}
            name="chevron-right"
            label={language.t("vxs.frame.forward")}
            title={`${language.t("vxs.frame.forward")}  ⌘]`}
            onClick={() => command.trigger("common.goForward")}
          />
        </div>
      </Show>
      <Switch>
        <Match when={props.kind === "session"}>
          <SessionContents />
        </Match>
        <Match when={props.kind === "new"}>
          <NewContents />
        </Match>
        <Match when={props.kind === "place"}>
          <div data-vxs-part="header-title-group">
            <span data-vxs-part="header-title">{props.title}</span>
            <Show when={props.project}>
              <span data-vxs-part="header-project">{props.project}</span>
            </Show>
          </div>
          <span data-vxs-part="header-spacer" />
          {props.children}
        </Match>
      </Switch>
    </header>
  )
}
