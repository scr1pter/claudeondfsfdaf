// Placeholder (U07): the collapsed rail's traffic-light spacer and Show sidebar. The rail unit replaces this file with
// the board's four buttons, attention tiles, account and Settings (FRAME 3.12).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { useLanguage } from "@/context/language"
import { useShellSidebar } from "../frame/stores"

export function SidebarRail() {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  return (
    <>
      <div data-vxs-part="rail-spacer" />
      <div data-vxs-part="rail-group">
        <VxsIconButton
          data-vxs-rail-button
          iconSize={16}
          name="sidebar-show"
          label={language.t("vxs.frame.sidebar.show")}
          title={`${language.t("vxs.frame.sidebar.show")}  ⌘B`}
          onClick={() => sidebar.toggle()}
        />
      </div>
    </>
  )
}
