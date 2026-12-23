// What a page file may import besides the parts. Page files load at start, so this file must not import the shell or
// the navigation, which load when Settings opens.
import type { Accessor } from "solid-js"
import { useServer } from "@/context/server"

/** The repository a page's own settings are about (Memory, Repository trust, GitHub): the one used last. */
export function useSettingsRepository() {
  const server = useServer()
  return () => server.projects.last()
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
