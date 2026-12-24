// What the engine is working on, and whether this person owns it: shared by today's Agents page and the Signature
// Playbooks page. Saving any of these settings reloads the engine, so both ask first while something is working.
import { createResource } from "solid-js"
import type { Config } from "@vectordevai/sdk/v2/client"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { helperLabel, isInternalSession } from "@/utils/internal-sessions"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { ownerFromStatus } from "./subagent-limits"
import { commandRoots, runningWork, type RunningWork } from "./subagent-switches"

/** `settled`: owner() is unknown while the check runs, instead of holding the whole page back until it answers. */
export function useRunningWork(options?: { settled?: boolean }) {
  const serverSync = useServerSync()
  const serverSDK = useServerSDK()
  const language = useLanguage()
  const capabilities = () => serverSync().capabilities()
  const [ownerCheck] = createResource(
    () => (capabilities().subagentLimits ? serverSDK() : undefined),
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
  )
  const owner = () => {
    if (!options?.settled) return ownerCheck()?.owner
    return ownerCheck.state === "ready" || ownerCheck.state === "refreshing" ? ownerCheck.latest?.owner : undefined
  }
  // Saving reloads every folder, which stops its background commands too (5.H). They run while their conversation is
  // idle, so the statuses miss them: an engine with backgroundShells is asked for each recent conversation's commands.
  const runningCommands = async () => {
    if (!capabilities().backgroundShells) return 0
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
  const currentWork = async (): Promise<RunningWork> => ({
    ...runningWork(serverSync().session.data.session_status, (sessionID) => {
      const session = serverSync().session.get(sessionID)
      return isInternalSession(session) ? helperLabel(session?.internal ?? "") : undefined
    }),
    commands: await runningCommands(),
  })
  const saveConfig = async (patch: Config) => {
    await serverSync()
      .updateConfig(patch)
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: "Could not save your change",
          description: formatServerError(error, language.t),
        }),
      )
  }
  return { capabilities, ownerCheck, owner, currentWork, saveConfig }
}
