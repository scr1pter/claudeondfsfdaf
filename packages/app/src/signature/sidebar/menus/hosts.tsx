// The Hosts menu (FRAME 3.7, 3.10; More 334-357): with three hosts or more the host row is a switcher. One host at a
// time or all of them, each with what runs and what needs you there; then Pair a phone and Add server.
import { useDialog } from "@vectordevai/ui/context/dialog"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { Show, type JSX } from "solid-js"
import { openDoor } from "../../frame/doors"
import { useFrameContext } from "../../frame/frame-context"
import { handFocus } from "../../frame/hand-focus"
import { settingsShown } from "../../settings/facts"
import { CloudGlyph, DiamondGlyph } from "../glyphs"
import { LaptopGlyph, RunningMark, ServerGlyph } from "../tree/glyphs"
import type { Tree, TreeHost } from "../tree/use-tree"
import { Keyed } from "../tree/keyed"

export const HostGlyph = (props: { kind: TreeHost["kind"] }) => (
  <Show when={props.kind !== "computer"} fallback={<LaptopGlyph />}>
    <Show when={props.kind === "cloud"} fallback={<ServerGlyph />}>
      <CloudGlyph size={14} />
    </Show>
  </Show>
)

export function HostsMenu(props: {
  tree: Tree
  anchor: () => HTMLElement | undefined
  /** The host row's own content; the row is the menu's trigger. */
  children: JSX.Element
  title: string
}) {
  const ctx = useFrameContext()
  const dialog = useDialog()
  const words = (host: TreeHost) => {
    if (host.note) return `${host.name}, ${host.note}`
    return [
      host.name,
      ctx.t(host.online ? "vxs.tree.hosts.ready" : "vxs.tree.hosts.offline"),
      ...(host.running ? [ctx.t("vxs.tree.hosts.running", { count: host.running })] : []),
      ...(host.needs ? [ctx.t("vxs.tree.hosts.needs", { count: host.needs })] : []),
    ].join(", ")
  }

  return (
    <VxsMenu
      placement="bottom-start"
      gutter={4}
      shift={0}
      flip={false}
      getAnchorRect={() => props.anchor()?.getBoundingClientRect()}
    >
      <VxsMenuTrigger data-component="vxs-tree-host" title={props.title}>
        {props.children}
      </VxsMenuTrigger>
      <VxsMenuContent width={280} label={ctx.t("vxs.tree.hosts")} data-vxs-sidebar-menu="hosts">
        <VxsMenuRadioGroup
          value={props.tree.hostChoice()}
          onChange={(key) =>
            // Another host has a row of its own, so the one this menu closes back to is gone.
            handFocus(() => props.tree.setHost(key), ['[data-component="vxs-tree-host"][aria-haspopup]'], true)
          }
        >
          <Keyed each={props.tree.hosts()} by={(host) => host.key}>
            {(host) => (
              <VxsMenuRadioItem
                value={host().key}
                aria-label={words(host())}
                title={words(host())}
                icon={<HostGlyph kind={host().kind} />}
                meta={
                  <Show when={host().running || host().needs}>
                    <span aria-hidden="true" data-vxs-part="menu-counts">
                      <Show when={host().running}>
                        <span data-vxs-part="menu-count">
                          <span data-slot="mark">
                            <RunningMark size={10} />
                          </span>
                          {host().running}
                        </span>
                      </Show>
                      <Show when={host().needs}>
                        <span data-vxs-part="menu-count" data-kind="needs">
                          <span data-slot="mark">
                            <DiamondGlyph size={10} />
                          </span>
                          {host().needs}
                        </span>
                      </Show>
                    </span>
                  </Show>
                }
              >
                <span data-vxs-part="menu-host">
                  <span data-slot="name">{host().name}</span>
                  <span
                    aria-hidden="true"
                    data-vxs-part="tree-dot"
                    data-offline={host().online && !host().idle ? undefined : ""}
                  />
                  <Show when={!host().online}>
                    <span data-slot="offline">{ctx.t("vxs.tree.host.offline")}</span>
                  </Show>
                </span>
              </VxsMenuRadioItem>
            )}
          </Keyed>
          <VxsMenuSeparator />
          <VxsMenuRadioItem value="all" inset>
            {ctx.t("vxs.tree.hosts.all")}
          </VxsMenuRadioItem>
        </VxsMenuRadioGroup>
        {/* Only where Settings has its Remote page: the desktop, on an account that may use it. */}
        <Show when={settingsShown("remote")}>
          <VxsMenuItem
            inset
            aria-haspopup="dialog"
            onSelect={() => openDoor("settings", { rest: "remote" }, ctx.bridge.open.settings)}
          >
            {ctx.t("vxs.tree.hosts.pair")}
          </VxsMenuItem>
        </Show>
        <VxsMenuItem
          inset
          aria-haspopup="dialog"
          onSelect={() =>
            openDoor("settings", { rest: "servers" }, async () => {
              const { DialogSelectServer } = await import("@/components/dialog-select-server")
              dialog.show(() => <DialogSelectServer />)
            })
          }
        >
          {ctx.t("vxs.tree.hosts.add")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}
