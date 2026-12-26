// Where a draft's first message will run: the rules for its repository and worktree, apart from the tab store.
type Place = { server: string; directory: string; worktree?: string }

/** What a draft's tab becomes. A worktree belongs to one repository; "create" makes one in whichever is chosen. */
export function updatedDraft<Draft extends Place>(tab: Draft, patch: Partial<Draft>): Draft {
  const moved =
    (patch.directory !== undefined && patch.directory !== tab.directory) ||
    (patch.server !== undefined && patch.server !== tab.server)
  return {
    ...tab,
    ...(moved && tab.worktree !== "create" ? { worktree: undefined } : {}),
    ...patch,
  }
}

/**
 * What "Local checkout" stands for: the folder that was opened (undefined, no choice of its own), or the repository's
 * own folder when a worktree of it was opened. A folder inside the repository is opened as it is.
 */
export function localCheckout(input: { opened: string; root: string | undefined; worktrees: readonly string[] }) {
  if (input.root === undefined) return undefined
  if (input.root === input.opened) return "main"
  return input.worktrees.includes(input.opened) ? input.root : undefined
}

/** Whether a draft is still in the repository it was sent from, so what was made there is still its own. */
export function sameRepository(tab: Place | undefined, from: Place) {
  return tab?.server === from.server && tab.directory === from.directory
}
