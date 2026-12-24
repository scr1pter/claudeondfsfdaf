import { base64Encode } from "@vectordevai/core/util/encode"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createMemo, createSignal, For, onCleanup, onMount } from "solid-js"
import { useLayout } from "@/context/layout"
import { displayName } from "@/pages/layout/helpers"
import { decode64 } from "@/utils/base64"
import { useFrameContext } from "../../frame/frame-context"
import type { PlaceProps } from "../../registry/places"
import { createClose } from "../automations/close"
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
  // Each repository picked is a step of its own for Back; Close leaves all of them.
  const close = createClose(ctx, (path) => /^\/place\/artifacts(?:[/?#]|$)/.test(path))
  let root: HTMLElement | undefined
  onMount(() => {
    // The page takes the focus, so Tab goes on from here and Escape is the page's.
    root?.focus({ preventScroll: true })
    // The preview, the search text and anything open over the page take Escape first.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      if (document.activeElement !== document.body && !root?.contains(document.activeElement)) return
      event.preventDefault()
      close.run()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })
  const [sources, setSources] = createSignal<readonly ArtifactSource[]>([])

  const projects = createMemo(() => layout.projects.list())
  const picked = () => projects().find((item) => item.worktree === decode64(props.rest))
  const shown = createMemo(() => sources().filter((source) => !picked() || source.root === picked()?.worktree))
  const label = () => {
    const item = picked()
    return item ? displayName(item) : ctx.t("vxs.artifacts.place.all")
  }

  return (
    <section
      ref={root}
      tabIndex={-1}
      data-vxs-part="artifacts-place"
      data-closing={close.hidden() ? "" : undefined}
      aria-label={ctx.t("vxs.artifacts.title")}
    >
      <VxsRouteHeader
        glyph={<VxsIcon name="artifact" size={16} />}
        title={ctx.t("vxs.artifacts.title")}
        closeLabel={ctx.t("vxs.artifacts.place.close")}
        closeTitle={`${ctx.t("vxs.artifacts.place.close")}  Esc`}
        onClose={close.run}
        windows={ctx.platform.os === "windows"}
      />
      <ArtifactFeeds
        ctx={ctx}
        notify={toast.notify}
        folders={projects().flatMap((item) =>
          foldersOf(item).map((directory) => ({ directory, root: item.worktree, project: displayName(item) })),
        )}
        onChange={setSources}
      />
      <div data-vxs-part="artifacts-place-body" inert={close.leaving()}>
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
      </div>
    </section>
  )
}
