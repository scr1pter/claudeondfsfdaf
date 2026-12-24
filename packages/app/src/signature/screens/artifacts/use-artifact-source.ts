import type { Artifact } from "@vectordevai/schema/artifact"
import { readsQuickly } from "@vectordevai/session-ui/markdown-trial"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import type { PanelContext } from "../../registry/context"
import type { Folder } from "./artifact-feeds"
import { createBodyLoader } from "./artifact-body"
import { useFolderData } from "./folder-data"
import { titleOf } from "./artifacts-model"
import { useArtifactActions, useSessionTarget, type Notify } from "./use-artifact-actions"
import { heldArtifacts, useArtifacts } from "./use-artifacts"

/**
 * One folder's artifacts with everything a row or a preview needs. Call it under that folder's SDKProvider. The pane's
 * first is its session's own; `folder` says which any other is (artifact-feeds.tsx).
 */
export function useArtifactSource(input: { ctx: PanelContext; notify: Notify; folder?: Folder }) {
  const sdk = useSDK()
  const data = useFolderData()
  // The pane reads the list its session already keeps.
  const held = input.folder === undefined ? heldArtifacts() : undefined
  held?.ask()
  const artifacts = held ?? useArtifacts(input.ctx)
  // Titles found in the files themselves. A name the person gave wins.
  const [headings, setHeadings] = createStore<Record<string, string>>({})
  const title = (item: Artifact.Info) => artifacts.title(item) ?? headings[item.id] ?? item.title
  const loader = createBodyLoader({
    readsQuickly: (text, signal) => readsQuickly(text, { signal }),
    client: () => sdk().client,
    part: (messageID, partID) => data.part(messageID)?.find((part) => part.id === partID),
    text: (item, text) => {
      const found = titleOf(item.kind, text)
      if (found) setHeadings(item.id, found)
    },
  })
  const actions = useArtifactActions({
    ctx: input.ctx,
    loader,
    title,
    notify: input.notify,
    target: input.folder === undefined ? useSessionTarget() : undefined,
  })
  return {
    directory: sdk().directory,
    // A project can be renamed while its artifacts are on screen.
    get project() {
      return input.folder?.project
    },
    get root() {
      return input.folder?.root
    },
    artifacts,
    loader,
    actions,
    title,
  }
}

export type ArtifactSource = ReturnType<typeof useArtifactSource>
