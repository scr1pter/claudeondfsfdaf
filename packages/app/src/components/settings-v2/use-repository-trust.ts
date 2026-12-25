// Repository trust as Settings reads and changes it, for both designs' pages: the folders to show with the engine's
// answer for each, and what one folder's card does.
import type { ProjectTrustStatus, VectorClient } from "@vectordevai/sdk/v2/client"
import { getFilename } from "@vectordevai/core/util/path"
import { createMemo, createResource, createSignal } from "solid-js"
import { useGlobal } from "@/context/global"
import { useProjectTrust } from "@/context/project-trust"
import { projectTrustStatus } from "@/context/project-trust-policy"
import { ServerConnection, useServer } from "@/context/server"
import type { ServerScope } from "@/utils/server-scope"
import {
  currentTrustEntries,
  projectTrustFolders,
  projectTrustRefusal,
  projectTrustSummary,
  uniqueTrustWorkspaces,
  type ProjectTrustFolder,
} from "./project-trust-model"

export type TrustEntry = ProjectTrustFolder & {
  client: VectorClient
  scope: ServerScope
  status?: ProjectTrustStatus
}

export function useTrustFolders(props: { repositoryPath?: string; sessionDirectory?: string }) {
  const global = useGlobal()
  const server = useServer()
  const trust = useProjectTrust()
  const folders = createMemo(() => projectTrustFolders(props.sessionDirectory, props.repositoryPath))
  const [entries] = createResource(
    () => {
      const conn = server.current
      if (!conn || folders().length === 0) return false
      return { sdk: global.ensureServerCtx(conn).sdk, folders: folders(), version: trust.version() }
    },
    (input) =>
      Promise.all(
        input.folders.map((folder) => {
          const client = input.sdk.createClient({ directory: folder.path })
          return client.config.trust
            .get()
            .then((result) => projectTrustStatus(result.data))
            .catch(() => undefined)
            .then((status) => ({ ...folder, client, scope: input.sdk.scope, status }))
        }),
      ).then(uniqueTrustWorkspaces),
  )

  // The last answers while they are read again, as long as they are this server's and these folders'. `state` is asked
  // first: reading an answer that was never there suspends the page.
  const current = createMemo(() => {
    const conn = server.current
    return currentTrustEntries(
      entries.state === "ready" || entries.state === "refreshing" ? entries.latest : undefined,
      conn && server.scope(ServerConnection.key(conn)),
      folders(),
    )
  })

  return { folders, entries, current }
}

/** `approve` and `revoke` resolve to whether it took; when it did not, `error` says why. */
export function useTrustEntry(props: { entry: TrustEntry }) {
  const trust = useProjectTrust()
  const [error, setError] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const path = () => props.entry.status?.workspace ?? props.entry.path
  const name = () => getFilename(path()) || "This repository"
  const summary = () => projectTrustSummary(props.entry.status, name())
  // Only the owner may withdraw trust, as only the owner may give it.
  const revocable = () => props.entry.status?.trusted === true && props.entry.status.approvable

  const approve = async () => {
    if (busy()) return false
    setBusy(true)
    setError("")
    const status = await trust.approve(props.entry.client, props.entry.scope, props.entry.status?.fingerprint)
    setBusy(false)
    if (!status?.trusted) setError(projectTrustRefusal(status, name()))
    return !!status?.trusted
  }

  const revoke = async () => {
    if (busy()) return false
    setBusy(true)
    setError("")
    const status = await trust.revoke(props.entry.client, props.entry.scope)
    setBusy(false)
    if (!status || status.trusted) setError(`Vector could not stop trusting ${name()}. Try again in a moment.`)
    return !!status && !status.trusted
  }

  return { busy, error, path, name, summary, revocable, approve, revoke }
}
