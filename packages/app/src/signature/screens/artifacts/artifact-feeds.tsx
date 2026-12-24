import { createMemo, For, onCleanup } from "solid-js"
import { SDKProvider } from "@/context/sdk"
import type { PanelContext } from "../../registry/context"
import type { Notify } from "./use-artifact-actions"
import { useArtifactSource, type ArtifactSource } from "./use-artifact-source"

/** A folder to list: a repository's own, or a worktree of it. `root` is the same for all of one repository. */
export type Folder = { directory: string; root: string; project: string }

/** Holds the artifacts of folders other than the open session's, each under its own SDK. It draws nothing. */
export function ArtifactFeeds(props: {
  ctx: PanelContext
  notify: Notify
  folders: readonly Folder[]
  onChange(update: (list: readonly ArtifactSource[]) => readonly ArtifactSource[]): void
}) {
  const known = createMemo(() => new Map(props.folders.map((folder) => [folder.directory, folder])))
  // By directory: the folders are made anew whenever their project changes.
  return (
    <For each={[...known().keys()]}>
      {(directory) => (
        <SDKProvider directory={directory}>
          <Feed
            ctx={props.ctx}
            notify={props.notify}
            folder={known().get(directory) ?? { directory, root: directory, project: "" }}
            onChange={props.onChange}
          />
        </SDKProvider>
      )}
    </For>
  )
}

function Feed(props: { folder: Folder } & Omit<Parameters<typeof ArtifactFeeds>[0], "folders">) {
  const source = useArtifactSource({
    // The open session is not in this folder.
    ctx: { ...props.ctx, session: undefined },
    notify: props.notify,
    get folder() {
      return props.folder
    },
  })
  props.onChange((list) => [...list, source])
  onCleanup(() => props.onChange((list) => list.filter((item) => item !== source)))
  return null
}
