// What Settings → Agents reads from the server before it saves, shared by today's page and the Signature pages.
import { createResource } from "solid-js"
import { useServerSync } from "@/context/server-sync"
import { useServerSDK } from "@/context/server-sdk"
import { helperLabel, isInternalSession } from "@/utils/internal-sessions"
import { ownerFromStatus } from "./subagent-limits"
import { commandRoots, runningWork, type RunningWork } from "./subagent-switches"

/** What a save would stop: chats and helpers that are working, and background commands. */
export function useCurrentWork() {
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  // Saving reloads every folder, which stops its background commands too (5.H). They run while their conversation is
  // idle, so the statuses miss them: an engine with backgroundShells is asked for each recent conversation's commands.
  const runningCommands = async () => {
    if (!serverSync().capabilities().backgroundShells) return 0
    const roots = commandRoots(
      serverSync().session.data.session_status,
      (sessionID) => serverSync().session.get(sessionID),
      (session) => isInternalSession(session),
    )
    const signal = AbortSignal.timeout(3_000)
    const counts = await Promise.all(
      roots.map((session) =>
        serverSDK()
          .client.experimental.task.list(
            { sessionID: session.id, directory: session.directory, active: "true", limit: "1", shells: "true" },
            { throwOnError: false, signal },
          )
          .then((result) => (result.data?.shells ?? []).filter((shell) => shell.status === "running").length)
          .catch(() => 0),
      ),
    )
    return counts.reduce((sum, count) => sum + count, 0)
  }
  return async (): Promise<RunningWork> => ({
    ...runningWork(serverSync().session.data.session_status, (sessionID) => {
      const session = serverSync().session.get(sessionID)
      return isInternalSession(session) ? helperLabel(session?.internal ?? "") : undefined
    }),
    commands: await runningCommands(),
  })
}

/**
 * Only the owner may change the global config, and a guest is refused the owner-only saved workflows route, which
 * tells the two apart.
 */
export function createOwnerCheck() {
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  return createResource(
    () => (serverSync().capabilities().subagentLimits ? serverSDK() : undefined),
    (sdk) =>
      sdk.client.experimental.workflow
        .saved(undefined, { throwOnError: false })
        .then((result) => ({
          sdk,
          owner: ownerFromStatus(result.response?.status) ?? false,
          // The staged review settings need positive authorization evidence;
          // an error or malformed response is never proof of ownership.
          provedOwner: result.response?.status === 200 && Array.isArray(result.data?.workflows),
        }))
        .catch(() => ({ sdk, owner: false, provedOwner: false })),
  )[0]
}
