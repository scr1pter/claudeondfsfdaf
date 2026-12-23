export * as OpenFolders from "./open-folders"

import { WorkTree } from "./util/work-tree"

/*
 * The folders this process has open: each instance's and location's folder, the checkout around it, and the one a linked
 * checkout belongs to, by real path. An agent may write in every one of them, whichever Vector works in at the moment,
 * so what the engine does outside the sandbox reads this rather than the one folder at hand. A folder stays here once it
 * was open: what a command left in it is there still.
 */
const opened = new Set<string>()

export function add(folder: string) {
  WorkTree.around(folder).forEach((place) => opened.add(place))
}

export function all(): readonly string[] {
  return [...opened]
}
