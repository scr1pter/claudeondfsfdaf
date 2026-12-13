// The Switch-branch popover's rows (FRAME 4.4), without the app. Today's picker rules decide which branches match a
// search and which name a search would create (components/session/branch-picker-rows.ts); the board lists the
// branches in the engine's own order with a check on the current one, where today's picker lifts it to the top.
import { branchPickerRows, type BranchOption } from "@/components/session/branch-picker-rows"

export function branchRows(branches: readonly BranchOption[], search: string) {
  const rows = branchPickerRows(branches, search)
  return { branches: branches.filter((branch) => rows.branches.includes(branch)), create: rows.create }
}
