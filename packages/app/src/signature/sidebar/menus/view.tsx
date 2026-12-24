// A host's "View" (FRAME 3.7, 3.10; More 359-394): Group by, Sort projects, Second line and Density as submenus, Show
// archived, Mark all read, the status legend, Host settings and, on a remote server, Disconnect.
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  VxsMenu,
  VxsMenuCheckboxItem,
  VxsMenuContent,
  VxsMenuGroup,
  VxsMenuHeading,
  VxsMenuInfoRow,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuSub,
  VxsMenuSubContent,
  VxsMenuSubTrigger,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createUniqueId, For, Show, type JSX } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { DiamondGlyph } from "../glyphs"
import { FailedGlyph, PausedGlyph, QueuedGlyph, ReadyGlyph, RunningMark, StoppedGlyph } from "../tree/glyphs"
import type { ViewOptions } from "../tree/model"
import type { Tree } from "../tree/use-tree"

const choices: { [K in "group" | "sort" | "line" | "density"]: readonly ViewOptions[K][] } = {
  group: ["project", "status", "recent"],
  sort: ["manual", "recent"],
  line: ["attention", "all"],
  density: ["compact", "default", "comfortable"],
}
const options = ["group", "sort", "line", "density"] as const

const legend: { mark: string; label: VxsKey; glyph: () => JSX.Element }[] = [
  { mark: "running", label: "vxs.tree.state.running", glyph: () => <RunningMark size={12} /> },
  { mark: "needs", label: "vxs.tree.state.needs", glyph: () => <DiamondGlyph /> },
  { mark: "failed", label: "vxs.tree.state.failed", glyph: FailedGlyph },
  { mark: "ready", label: "vxs.tree.state.ready", glyph: ReadyGlyph },
  { mark: "queued", label: "vxs.tree.view.legend.queued", glyph: QueuedGlyph },
  { mark: "paused", label: "vxs.tree.view.legend.paused", glyph: PausedGlyph },
  { mark: "stopped", label: "vxs.tree.view.legend.stopped", glyph: StoppedGlyph },
  { mark: "unread", label: "vxs.tree.view.legend.unread", glyph: () => <span data-slot="dot" /> },
]

export function ViewMenu(props: {
  tree: Tree
  host: string
  remote: boolean
  anchor: () => HTMLElement | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const ctx = useFrameContext()
  const dialog = useDialog()
  const legendId = createUniqueId()
  const name = (option: (typeof options)[number], value: string) => ctx.t(`vxs.tree.view.${option}.${value}` as VxsKey)

  return (
    <VxsMenu
      placement="right-start"
      gutter={-4}
      shift={0}
      flip={false}
      getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <VxsMenuTrigger data-component="vxs-tree-view" title={ctx.t("vxs.tree.host.viewTitle")}>
        {ctx.t("vxs.tree.host.view")}
      </VxsMenuTrigger>
      <VxsMenuContent width={248} label={ctx.t("vxs.tree.host.viewTitle")} data-vxs-sidebar-menu="view">
        <For each={options}>
          {(option) => (
            <VxsMenuSub>
              <VxsMenuSubTrigger value={name(option, props.tree.view()[option])}>
                {ctx.t(`vxs.tree.view.${option}`)}
              </VxsMenuSubTrigger>
              <VxsMenuSubContent width={200} label={ctx.t(`vxs.tree.view.${option}`)} data-vxs-sidebar-menu="view-sub">
                <VxsMenuRadioGroup
                  value={props.tree.view()[option]}
                  onChange={(value) => props.tree.setView({ [option]: value })}
                >
                  <For each={choices[option]}>
                    {(value) => <VxsMenuRadioItem value={value}>{name(option, value)}</VxsMenuRadioItem>}
                  </For>
                </VxsMenuRadioGroup>
              </VxsMenuSubContent>
            </VxsMenuSub>
          )}
        </For>
        <VxsMenuSeparator />
        <VxsMenuCheckboxItem
          checked={props.tree.view().archived}
          onChange={(archived: boolean) => props.tree.setView({ archived })}
        >
          {ctx.t("vxs.tree.view.archived")}
        </VxsMenuCheckboxItem>
        <VxsMenuItem onSelect={() => props.tree.markAllRead(props.host)}>{ctx.t("vxs.tree.view.read")}</VxsMenuItem>
        {/* It is tall: near the foot of the window it moves up as far as it has to, and never opens upwards. */}
        <VxsMenuSub flip="left-start" overflowPadding={14}>
          <VxsMenuSubTrigger>{ctx.t("vxs.tree.view.legend")}</VxsMenuSubTrigger>
          <VxsMenuSubContent
            width={216}
            label={ctx.t("vxs.tree.view.legend")}
            data-vxs-sidebar-menu="legend"
            aria-describedby={legendId}
          >
            {/* Its rows are no menu items, so a screen reader hears them as what describes the menu. */}
            <VxsMenuGroup>
              <VxsMenuHeading>{ctx.t("vxs.tree.view.legend.heading")}</VxsMenuHeading>
              <div id={legendId}>
                <For each={legend}>
                  {(item) => (
                    <VxsMenuInfoRow icon={<span data-vxs-legend={item.mark}>{item.glyph()}</span>}>
                      {ctx.t(item.label)}
                    </VxsMenuInfoRow>
                  )}
                </For>
              </div>
            </VxsMenuGroup>
          </VxsMenuSubContent>
        </VxsMenuSub>
        <VxsMenuSeparator />
        <VxsMenuItem title={ctx.t("vxs.tree.view.settingsTitle")} onSelect={() => ctx.bridge.open.settings("servers")}>
          {ctx.t("vxs.tree.view.settings")}
        </VxsMenuItem>
        <Show when={props.remote}>
          <VxsMenuItem
            title={ctx.t("vxs.tree.view.disconnectTitle")}
            onSelect={async () => {
              // The server list is where a server is left for another one.
              const { DialogSelectServer } = await import("@/components/dialog-select-server")
              dialog.show(() => <DialogSelectServer />)
            }}
          >
            {ctx.t("vxs.tree.view.disconnect")}
          </VxsMenuItem>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}
