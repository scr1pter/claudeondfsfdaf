// What a page file may import besides the parts. Page files load at start, so this file must not import the shell or
// the navigation, which load when Settings opens.
import type { Accessor } from "solid-js"
import { useServer } from "@/context/server"
import { useFrameContext } from "../frame/frame-context"

/**
 * The repository a page's own settings are about (Repository trust, GitHub): the one of the task Settings was
 * opened from; with no task, the one used last. None while an open task's repository is not known: never another one.
 */
export function useSettingsRepository() {
  const bridge = useFrameContext().bridge
  const server = useServer()
  return () => {
    const elsewhere = bridge.elsewhere()
    // Only inside that server's scope: once it was removed, the same path on the window's server is another folder.
    if (elsewhere) return elsewhere.server === server.key ? elsewhere.repository : undefined
    return bridge.repository() ?? (bridge.taskOpen() ? undefined : bridge.lastRepository())
  }
}

/** The folder that task runs in, on the server in use for the page; undefined with no task. */
export function useTaskDirectory() {
  const bridge = useFrameContext().bridge
  const server = useServer()
  return () => {
    const elsewhere = bridge.elsewhere()
    if (elsewhere) return elsewhere.server === server.key ? elsewhere.directory : undefined
    return bridge.sessionDirectory()
  }
}

/**
 * The folder that task runs in, which may be an agent's own workspace; else the repository (Permissions, Memory). While the
 * folder of such a workspace is not known there is none, and `state` says why: never another folder in its place.
 */
export function useSettingsFolder() {
  const bridge = useFrameContext().bridge
  const repository = useSettingsRepository()
  const directory = useTaskDirectory()
  return {
    folder: () => (bridge.sessionDirectoryState() === "known" ? (directory() ?? repository()) : undefined),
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
