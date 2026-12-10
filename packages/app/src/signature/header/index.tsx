// Placeholder (U07): header row 1's frame (FRAME 4): 44 tall, left padding 20 / 26 / 78 by sidebar mode, the Show
// sidebar group when the sidebar is hidden (3.11) and a plain title. U10 replaces the inside with row1.tsx, row2.tsx
// and the session menu; session.tsx and new-session.tsx keep rendering <SignatureHeader/>.
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { Show, type JSX } from "solid-js"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { headerPaddingLeft } from "../frame/sidebar-store"
import { useShellSidebar } from "../frame/stores"

export type SignatureHeaderProps = {
  kind: "session" | "new" | "place"
  title?: string
  project?: string
  /** Right side (toolbar) content. */
  children?: JSX.Element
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
        <span data-vxs-part="header-new">{language.t("vxs.frame.newSession")}</span>
      </Show>
      <span data-vxs-part="header-spacer" />
      {props.children}
    </header>
  )
}
