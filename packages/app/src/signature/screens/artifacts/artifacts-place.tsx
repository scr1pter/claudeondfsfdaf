import { base64Encode } from "@vectordevai/core/util/encode"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createMemo, createSignal, For } from "solid-js"
import { useLayout } from "@/context/layout"
import { displayName } from "@/pages/layout/helpers"
import { decode64 } from "@/utils/base64"
import { useFrameContext } from "../../frame/frame-context"
import type { PlaceProps } from "../../registry/places"
import { ArtifactFeeds } from "./artifact-feeds"
import { Chevron } from "./artifact-glyph"
import { ArtifactsView, createToast } from "./artifacts-pane"
import type { ArtifactSource } from "./use-artifact-source"
import { foldersOf } from "./use-artifacts"

const ALL = "all"

/**
 * What Vector made in every open project and its worktrees. One project can be picked, and is then in the address
 * (`/place/artifacts/<directory>`), so Back and Forward keep it.
 */
export function ArtifactsPlace(props: PlaceProps) {
  const ctx = useFrameContext()
  const layout = useLayout()
  const toast = createToast()
  const [sources, setSources] = createSignal<readonly ArtifactSource[]>([])

  const projects = createMemo(() => layout.projects.list())
  const picked = () => projects().find((item) => item.worktree === decode64(props.rest))
  const shown = createMemo(() => sources().filter((source) => !picked() || source.root === picked()?.worktree))
  const label = () => {
    const item = picked()
    return item ? displayName(item) : ctx.t("vxs.artifacts.place.all")
  }

  return (
    <>
      <ArtifactFeeds
        ctx={ctx}
        notify={toast.notify}
        folders={projects().flatMap((item) =>
          foldersOf(item).map((directory) => ({ directory, root: item.worktree, project: displayName(item) })),
        )}
        onChange={setSources}
      />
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
