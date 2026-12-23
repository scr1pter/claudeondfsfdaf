import type { Artifact } from "@vectordevai/schema/artifact"
import { readsQuickly } from "@vectordevai/session-ui/markdown-trial"
import { createStore } from "solid-js/store"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import type { PanelContext } from "../../registry/context"
import { createBodyLoader } from "./artifact-body"
import { titleOf } from "./artifacts-model"
import { useArtifactActions, useSessionTarget, type Notify } from "./use-artifact-actions"
import { heldArtifacts, useArtifacts } from "./use-artifacts"

/**
 * One project's artifacts with everything a row or a preview needs. Call it under that project's SDKProvider. The pane
 * has one, the full screen one per open project (`project` is its name there).
 */
export function useArtifactSource(input: { ctx: PanelContext; notify: Notify; project?: string }) {
  const sdk = useSDK()
  const sync = useSync()
  // The pane reads the list its session already keeps; the full screen has one per project.
  const held = input.project === undefined ? heldArtifacts() : undefined
  held?.ask()
  const artifacts = held ?? useArtifacts(input.ctx)
  // Titles found in the files themselves. A name the person gave wins.
  const [headings, setHeadings] = createStore<Record<string, string>>({})
  const title = (item: Artifact.Info) => artifacts.title(item) ?? headings[item.id] ?? item.title
  const loader = createBodyLoader({
    readsQuickly: (text, signal) => readsQuickly(text, { signal }),
    client: () => sdk().client,
    part: (messageID, partID) => sync().data.part[messageID]?.find((part) => part.id === partID),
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
    target: input.project === undefined ? useSessionTarget() : undefined,
  })
  return {
    directory: sdk().directory,
    // A project can be renamed while its artifacts are on screen.
    get project() {
      return input.project
    },
    artifacts,
    loader,
    actions,
    title,
  }
}

export type ArtifactSource = ReturnType<typeof useArtifactSource>
