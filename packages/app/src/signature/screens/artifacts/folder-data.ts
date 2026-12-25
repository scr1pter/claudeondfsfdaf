import { createMemo } from "solid-js"
import { useSDK } from "@/context/sdk"
import { useServerSync } from "@/context/server-sync"

/**
 * What this window already holds of the folder under the nearest SDKProvider. It only reads: useSync would start the
 * folder in the engine with all its MCP servers, for each worktree and each project on the full screen.
 */
export function useFolderData() {
  const sdk = useSDK()
  const serverSync = useServerSync()
  const store = createMemo(() => serverSync().child(sdk().directory, { bootstrap: false })[0])
  const shared = () => serverSync().session
  return {
    sessions: () => store().session,
    message: (sessionID: string) => shared().data.message[sessionID],
    part: (messageID: string) => shared().data.part[messageID],
    /** The sessions at work in every folder, helper sessions included. */
    status: () => shared().data.session_status,
    folderOf: (sessionID: string) => shared().get(sessionID)?.directory,
  }
}
