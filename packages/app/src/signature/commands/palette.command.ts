// ⌘K and ⌘P (U23). Today's `file.open` exists only inside a session; under the same id the shell has it everywhere, so
// a shortcut the person recorded for it counts here too. ⌘⇧P asks for the same palette in context/command.tsx.
import { openDoor } from "../frame/doors"
import { defineCommand } from "../registry/commands"

export default defineCommand({
  id: "file.open",
  title: "vxs.palette.command",
  group: "vxs.frame.group.navigation",
  keybind: "mod+k,mod+p",
  override: true,
  run: () => openDoor("palette"),
})
