// What a page file may import besides the parts. Page files load at start, so this file must not import the shell or
// the navigation, which load when Settings opens.
import type { Accessor } from "solid-js"
import { useFrameContext } from "../frame/frame-context"

/**
 * The repository a page's own settings are about (Memory, Repository trust, GitHub): the one of the task Settings was
 * opened from, else the one used last.
 */
export function useSettingsRepository() {
  const bridge = useFrameContext().bridge
  return () => bridge.repository() ?? bridge.lastRepository()
}

/**
 * The folder that task runs in, which may be an agent's own workspace; else the repository (Permissions). While the
 * folder of such a workspace is not known there is none, and `state` says why: never another folder in its place.
 */
export function useSettingsFolder() {
  const bridge = useFrameContext().bridge
  return {
    folder: () => {
      if (bridge.sessionDirectoryState() !== "known") return undefined
      return bridge.sessionDirectory() ?? bridge.repository() ?? bridge.lastRepository()
    },
    state: bridge.sessionDirectoryState,
  }
}

type UseCount = () => Accessor<number | undefined>

export const settingsCounts = new Map<string, UseCount>()

/**
 * The number at the right end of a page's row (Memory's new items). Call it once in the page file, outside the
 * component: the navigation runs `useCount` while Settings is open, so the number shows on every page. Nothing is
 * drawn for 0 or undefined.
 */
export function provideSettingsCount(page: string, useCount: UseCount) {
  settingsCounts.set(page, useCount)
}
