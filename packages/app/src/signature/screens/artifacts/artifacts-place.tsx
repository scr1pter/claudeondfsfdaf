import { base64Encode } from "@vectordevai/core/util/encode"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, createSignal, For, onCleanup } from "solid-js"
import { useLayout } from "@/context/layout"
import { SDKProvider } from "@/context/sdk"
import { displayName } from "@/pages/layout/helpers"
import { decode64 } from "@/utils/base64"
import { useFrameContext } from "../../frame/frame-context"
import type { FrameContext } from "../../registry/context"
import type { PlaceProps } from "../../registry/places"
import { Chevron } from "./artifact-glyph"
import { ArtifactsView, createToast } from "./artifacts-pane"
import type { Notify } from "./use-artifact-actions"
import { useArtifactSource, type ArtifactSource } from "./use-artifact-source"

const ALL = "all"

/**
 * What Vector made in every open project. One project can be picked, and is then in the address
 * (`/place/artifacts/<directory>`), so Back and Forward keep it.
 */
export function ArtifactsPlace(props: PlaceProps) {
  const ctx = useFrameContext()
  const layout = useLayout()
  const toast = createToast()
  const [sources, setSources] = createSignal<readonly ArtifactSource[]>([])

  const projects = createMemo(() => layout.projects.list())
  const picked = () => projects().find((item) => item.worktree === decode64(props.rest))
  const shown = createMemo(() => sources().filter((source) => !picked() || source.directory === picked()?.worktree))
  const label = () => {
    const item = picked()
    return item ? displayName(item) : ctx.t("vxs.artifacts.place.all")
  }
  // By directory: the project objects are made anew whenever one of them changes.
  const directories = createMemo(() => projects().map((item) => item.worktree), undefined, {
    equals: (a, b) => a.length === b.length && a.every((item, index) => item === b[index]),
  })

  return (
    <>
      <For each={directories()}>
        {(directory) => (
          <SDKProvider directory={directory}>
            <Feed
              ctx={ctx}
              notify={toast.notify}
              project={displayName(projects().find((item) => item.worktree === directory) ?? { worktree: directory })}
              onSource={(source) => {
                setSources((list) => [...list, source])
                onCleanup(() => setSources((list) => list.filter((item) => item !== source)))
              }}
            />
          </SDKProvider>
        )}
      </For>
      <ArtifactsView
        ctx={ctx}
        sources={shown()}
        toast={toast}
        place={{
          chip: (
            <VxsMenu placement="bottom-start">
              <VxsMenuTrigger
                as="button"
                type="button"
                data-part="type"
                aria-label={ctx.t("vxs.artifacts.place.project", { name: label() })}
              >
                {label()}
                <span aria-hidden="true">
                  <Chevron />
                </span>
              </VxsMenuTrigger>
              <VxsMenuContent width={220} label={ctx.t("vxs.artifacts.place.projects")}>
                <VxsMenuRadioGroup
                  value={picked()?.worktree ?? ALL}
                  onChange={(value) => ctx.openPlace(props.id, value === ALL ? "" : base64Encode(value))}
                >
                  <VxsMenuRadioItem value={ALL}>{ctx.t("vxs.artifacts.place.all")}</VxsMenuRadioItem>
                  <For each={projects()}>
                    {(item) => <VxsMenuRadioItem value={item.worktree}>{displayName(item)}</VxsMenuRadioItem>}
                  </For>
                </VxsMenuRadioGroup>
              </VxsMenuContent>
            </VxsMenu>
          ),
        }}
      />
    </>
  )
}

/** Holds one project's artifacts under that project's SDK. It draws nothing. */
function Feed(props: { ctx: FrameContext; notify: Notify; project: string; onSource(source: ArtifactSource): void }) {
  props.onSource(
    useArtifactSource({
      ctx: props.ctx,
      notify: props.notify,
      get project() {
        return props.project
      },
    }),
  )
  return null
}
