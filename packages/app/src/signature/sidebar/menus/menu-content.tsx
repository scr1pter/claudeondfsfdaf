// The menu recipe's surface for the sidebar's menus, created only once the menu is open. The recipe builds its
// content before its own portal mounts, so a menu opened after the page loads starts with no element to focus: arrow
// keys highlight nothing, Tab walks out of the open menu, and focus is not handed back to the row on close (FRAME
// 3.2). Kobalte's portal creates its children on open, which is what its focus handling expects.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { VxsMenuContent, type VxsMenuContentProps } from "@vectordevai/ui/signature/recipes/menu"

export function SidebarMenuContent(props: Omit<VxsMenuContentProps, "portal">) {
  return (
    <DropdownMenu.Portal>
      <VxsMenuContent {...props} portal={false} />
    </DropdownMenu.Portal>
  )
}
