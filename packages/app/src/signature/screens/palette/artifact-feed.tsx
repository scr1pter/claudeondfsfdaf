// Gives the search palette what Vector made in every open repository, the way the Artifacts screen reads it: without
// what the person removed there, and under the names they gave. Mounted while there is something typed; draws nothing.
import { createMemo, For } from "solid-js"
import { useLayout } from "@/context/layout"
import { SDKProvider } from "@/context/sdk"
import { legacySessionHref } from "@/utils/session-route"
import { provideArtifacts } from "../../data/artifacts"
import { useFrameContext } from "../../frame/frame-context"
import { openInSession } from "../artifacts/open"
import { useArtifacts } from "../artifacts/use-artifacts"

export function ArtifactFeed() {
  const layout = useLayout()
  // By directory: the project objects are made anew whenever one of them changes.
  const directories = createMemo(() => [...new Set(layout.projects.list().flatMap((item) => [item.worktree, ...(item.sandboxes ?? [])]))], undefined, {
    equals: (a, b) => a.length === b.length && a.every((item, index) => item === b[index]),
  })
  return (
    <For each={directories()}>
      {(directory) => (
        <SDKProvider directory={directory}>
          <Feed directory={directory} />
        </SDKProvider>
      )}
    </For>
  )
}

function Feed(props: { directory: string }) {
  const ctx = useFrameContext()
  // No session: the whole repository's list.
  const source = useArtifacts(ctx)
  const read = () =>
    source.items("project").map((item) => ({
      id: item.id,
      kind: item.kind,
      title: source.title(item) ?? item.title,
      session: source.sessionTitle(item.sessionID),
      updated: item.updated,
      open: () =>
        openInSession(ctx, {
          href: legacySessionHref(props.directory, item.sessionID),
          sessionID: item.sessionID,
          id: item.id,
        }),
    }))
  provideArtifacts(read, () => source.state() === "loading")
  return null
}
