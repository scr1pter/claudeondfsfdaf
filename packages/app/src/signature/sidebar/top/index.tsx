// The top of the expanded sidebar (FRAME 3.1-3.4): the chrome row, the six verbs with the More menu, the Live strip.
import { useServerSync } from "@/context/server-sync"
import { useSavedAccounts } from "../../data/saved-accounts"
import { provideSidebarFacts } from "../../data/sidebar-facts"
import { SidebarChromeRow } from "./chrome-row"
import { SidebarLiveStrip } from "./live-strip"
import { SidebarVerbs } from "./verbs"
import type { Tree } from "../tree/use-tree"

export function SidebarTop(props: { tree: Tree }) {
  const serverSync = useServerSync()
  const saved = useSavedAccounts()
  // The connected workspace is on when the engine says so (More › Connected tools).
  provideSidebarFacts(() => ({
    connected: serverSync().capabilities().connections ? true : undefined,
    accounts: saved.accounts().length > 0 ? true : undefined,
  }))

  return (
    <>
      <SidebarChromeRow />
      <SidebarVerbs />
      <SidebarLiveStrip tree={props.tree} />
    </>
  )
}
