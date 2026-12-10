// Placeholder (U07): the chrome row only, so the sidebar can be hidden. U08 replaces this file with the chrome row
// (Hide, Back, Forward, Agent | Editor), the six verbs and the Live strip (FRAME 3.1-3.4).
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { useLanguage } from "@/context/language"
import { useShellSidebar } from "../../frame/stores"

export function SidebarTop() {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  return (
    <div data-vxs-part="sidebar-chrome">
      <VxsIconButton
        size={28}
        iconSize={16}
        name="sidebar-hide"
        label={language.t("vxs.frame.sidebar.hide")}
        title={`${language.t("vxs.frame.sidebar.hide")}  ⌘B`}
        onClick={() => sidebar.toggle()}
      />
    </div>
  )
}
