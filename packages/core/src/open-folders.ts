export * as OpenFolders from "./open-folders"

import { WorkTree } from "./util/work-tree"

/*
 * The folders this process has open: each instance's and location's folder, the checkout around it, and the one a linked
 * checkout belongs to, by real path. An agent may write in every one of them, whichever Vector works in at the moment,
 * so what the engine does outside the sandbox reads this rather than the one folder at hand. A folder stays here once it
 * was open: what a command left in it is there still.
 */
const opened = new Set<string>()
const linked = new Map<string, string>()

export function add(folder: string) {
  WorkTree.around(folder).forEach((place) => opened.add(place))
  const top = WorkTree.root(WorkTree.real(folder))
  const own = top === undefined ? undefined : WorkTree.gitFolder(top)
  const shared = own === undefined ? undefined : WorkTree.sharedFolder(own)
  if (top !== undefined && shared !== undefined && !linked.has(top)) linked.set(top, shared)
}

/** The Git folder a linked checkout at `place`, a real path, shared when it was first open here, also once it is gone. */
export function sharedBy(place: string) {
  return linked.get(place)
}

export function all(): readonly string[] {
  return [...opened]
}
