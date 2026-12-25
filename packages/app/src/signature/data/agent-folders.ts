// The repository of each agent that works in a plain copy, as from a repository with uncommitted changes. A copy has no
// git of its own, so the engine cannot tell whose it is; the desktop's records can.
import type { Session } from "@vectordevai/sdk/v2/client"
import { pathKey } from "@/utils/path-key"
import { createSignal } from "solid-js"

type AgentRecord = { isolation: string; isolatedPath: string; sourcePath: string; runtime: string; mergeState: string }

const [folders, setFolders] = createSignal<ReadonlyMap<string, { folder: string; repository: string }>>(new Map())

/** The folder of a merged or discarded agent is deleted. */
export function noteAgentFolders(records: readonly AgentRecord[]) {
  const next = new Map(folders())
  records
    .filter((record) => record.isolation === "copy" && record.runtime === "vector")
    .forEach((record) => {
      const key = pathKey(record.isolatedPath)
      if (record.mergeState === "merged" || record.mergeState === "discarded") return void next.delete(key)
      next.set(key, { folder: record.isolatedPath, repository: record.sourcePath })
    })
  const same = next.size === folders().size && [...next.keys()].every((key) => folders().has(key))
  if (!same) setFolders(next)
}

export const agentFolders = (repository: string) =>
  [...folders().values()].filter((item) => pathKey(item.repository) === pathKey(repository)).map((item) => item.folder)

export const agentRepository = (folder: string) => folders().get(pathKey(folder))?.repository

/** An agent's own session says which repository it works for. Its folder is always called "workspace". */
export function agentSource(session: Pick<Session, "metadata"> | undefined) {
  const written = session?.metadata?.vector
  if (!written || typeof written !== "object" || !("sourcePath" in written)) return
  return typeof written.sourcePath === "string" ? written.sourcePath : undefined
}
