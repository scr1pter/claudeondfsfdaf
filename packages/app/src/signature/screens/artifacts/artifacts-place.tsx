import { base64Encode } from "@vectordevai/core/util/encode"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { For, Show } from "solid-js"
import { useLayout } from "@/context/layout"
import { SDKProvider } from "@/context/sdk"
import { useServer } from "@/context/server"
import { displayName } from "@/pages/layout/helpers"
import { decode64 } from "@/utils/base64"
import { useFrameContext } from "../../frame/frame-context"
import type { PlaceProps } from "../../registry/places"
import { Chevron } from "./artifact-glyph"
import { ArtifactsPane } from "./artifacts-pane"

/** The project is in the address (`/place/artifacts/<directory>`), so Back and Forward keep it. */
export function ArtifactsPlace(props: PlaceProps) {
  const ctx = useFrameContext()
  const layout = useLayout()
  const server = useServer()
  const project = () => {
    const known = layout.projects.list()
    return (
      known.find((item) => item.worktree === decode64(props.rest)) ??
      known.find((item) => item.worktree === server.projects.last()) ??
      known[0]
    )
  }
  const name = () => {
    const item = project()
    return item ? displayName(item) : ""
  }

  return (
    <Show
      when={project()?.worktree}
      keyed
      fallback={
        <div data-vxs-screen="artifacts" data-place="">
          <div data-part="empty">
            <div data-part="title">{ctx.t("vxs.artifacts.empty")}</div>
            <div data-part="line">{ctx.t("vxs.artifacts.empty.detail")}</div>
          </div>
        </div>
      }
    >
      {(directory) => (
        <SDKProvider directory={directory}>
          <ArtifactsPane
            ctx={ctx}
            place={{
              key: `place:${directory}`,
              project: (
                <VxsMenu placement="bottom-start">
                  <VxsMenuTrigger
                    as="button"
                    type="button"
                    data-part="type"
                    aria-label={ctx.t("vxs.artifacts.place.project", { name: name() })}
                  >
                    {name()}
                    <span aria-hidden="true">
                      <Chevron />
                    </span>
                  </VxsMenuTrigger>
                  <VxsMenuContent width={220} label={ctx.t("vxs.artifacts.place.projects")}>
                    <VxsMenuRadioGroup
                      value={directory}
                      onChange={(value) => ctx.openPlace(props.id, base64Encode(value))}
                    >
                      <For each={layout.projects.list()}>
                        {(item) => <VxsMenuRadioItem value={item.worktree}>{displayName(item)}</VxsMenuRadioItem>}
                      </For>
                    </VxsMenuRadioGroup>
                  </VxsMenuContent>
                </VxsMenu>
              ),
            }}
          />
        </SDKProvider>
      )}
    </Show>
  )
}
