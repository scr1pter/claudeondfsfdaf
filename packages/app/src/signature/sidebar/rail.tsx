// The collapsed rail (FRAME 3.12; Chat 348-383): Show sidebar, New session, Search, Live and Vectorscope, then one
// tile per session that needs you, runs or is unread, and the account and Settings at the foot. The tiles come from
// the tree's data (tree/use-tree.ts), in the order the tree lists them.
import { For, Match, Show, Switch } from "solid-js"
import { sidebarFacts } from "../data/sidebar-facts"
import { useFrameContext } from "../frame/frame-context"
import { places } from "../registry/load.glob"
import { accountWords, useAccountRow } from "./footer/account"
import { DiamondGlyph, NewSessionGlyph, SearchGlyph, VectorscopeGlyph } from "./glyphs"
import { shortcut } from "./keys"
import { GearGlyph, LiveGlyph, RunningMark, ShowSidebarGlyph } from "./tree/glyphs"
import { useTree } from "./tree/use-tree"

export function SidebarRail() {
  const ctx = useFrameContext()
  const tree = useTree()
  const account = useAccountRow()
  const openPlace = (id: string, fallback: () => void) => (places.get(id) ? ctx.openPlace(id) : fallback())
  const live = () => tree.live.summary()
  const pulls = () => sidebarFacts().vectorscopeOpen ?? 0
  const signedIn = () => {
    const row = account()
    if (row.kind !== "account") return undefined
    return { ...row, plan: row.plan && row.subscribed ? ctx.t("vxs.sidebar.account.plan", { plan: row.plan }) : row.plan }
  }

  return (
    <>
      <div data-vxs-part="rail-spacer" />
      <div data-vxs-part="rail-group">
        <button
          type="button"
          data-component="vxs-rail-button"
          data-vxs-rail-button
          data-rail="show"
          aria-label={ctx.t("vxs.frame.sidebar.show")}
          title={`${ctx.t("vxs.frame.sidebar.show")}  ${shortcut(ctx, "⌘B", "Ctrl+B")}`}
          onClick={() => ctx.sidebar.toggle()}
        >
          <ShowSidebarGlyph />
        </button>
        <button
          type="button"
          data-component="vxs-rail-button"
          data-vxs-rail-button
          data-rail="new"
          aria-label={ctx.t("vxs.sidebar.verb.newSession")}
          title={`${ctx.t("vxs.sidebar.verb.newSession")}  ${shortcut(ctx, "⌘N", "Ctrl+N")}`}
          onClick={() => ctx.bridge.open.newSession()}
        >
          <NewSessionGlyph />
        </button>
        <button
          type="button"
          data-component="vxs-rail-button"
          data-vxs-rail-button
          data-rail="search"
          aria-label={ctx.t("vxs.sidebar.verb.search")}
          title={`${ctx.t("vxs.sidebar.verb.search")}  ${shortcut(ctx, "⌘K", "Ctrl+K")}`}
          onClick={() => openPlace("search", ctx.bridge.open.find)}
        >
          <SearchGlyph />
        </button>
        <Show when={tree.live.show()}>
          <button
            type="button"
            data-component="vxs-rail-button"
            data-vxs-rail-button
            data-rail="live"
            aria-haspopup="dialog"
            aria-label={
              live().needs
                ? ctx.t("vxs.tree.rail.liveNeeds", { count: live().count, needs: live().needs })
                : ctx.t("vxs.tree.rail.live", { count: live().count })
            }
            title={ctx.t("vxs.sidebar.live")}
            onClick={() => ctx.requestLive()}
          >
            <LiveGlyph />
            <Show when={live().needs}>
              <span aria-hidden="true" data-slot="badge">
                <span data-slot="badge-mark" />
                <span data-slot="badge-count">{live().count}</span>
              </span>
            </Show>
          </button>
        </Show>
        <button
          type="button"
          data-component="vxs-rail-button"
          data-vxs-rail-button
          data-rail="vectorscope"
          aria-label={
            pulls() ? ctx.t("vxs.tree.rail.vectorscope", { count: pulls() }) : ctx.t("vxs.sidebar.verb.vectorscope")
          }
          title={ctx.t("vxs.sidebar.verb.vectorscope")}
          onClick={() => openPlace("vectorscope", ctx.bridge.open.vectorscope)}
        >
          <VectorscopeGlyph />
        </button>
      </div>
      <Show when={tree.tiles().length}>
        <div aria-hidden="true" data-vxs-part="rail-rule" />
        <div data-vxs-part="rail-tiles">
          <For each={tree.tiles()}>
            {(tile) => (
              <button
                type="button"
                data-component="vxs-rail-tile"
                data-vxs-rail-tile
                data-kind={tile.kind}
                aria-current={tile.id === tree.selected() ? "page" : undefined}
                aria-label={ctx.t("vxs.tree.rail.tile", {
                  title: tile.title,
                  state:
                    tile.kind === "unread"
                      ? ctx.t("vxs.tree.row.unread")
                      : tree.word(tile.kind === "needs" ? "needs" : "running"),
                })}
                title={ctx.t("vxs.tree.rail.tileTip", { title: tile.title, project: tile.project })}
                onClick={() => {
                  if (tile.href) ctx.navigate(tile.href)
                }}
              >
                <span aria-hidden="true" data-slot="glyph">
                  <Switch>
                    <Match when={tile.kind === "needs"}>
                      <DiamondGlyph size={14} />
                    </Match>
                    <Match when={tile.kind === "running"}>
                      <RunningMark size={14} />
                    </Match>
                    <Match when={tile.kind === "unread"}>
                      <span data-slot="dot" />
                    </Match>
                  </Switch>
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <div data-vxs-part="rail-fill" />
      <Show when={signedIn()}>
        {(row) => (
          <button
            type="button"
            data-component="vxs-rail-button"
            data-vxs-rail-button
            data-rail="account"
            aria-label={ctx.t("vxs.sidebar.account.label", {
              name: accountWords(row(), ctx.t("vxs.sidebar.account.foundingMember")),
            })}
            title={[row().name, ...(row().plan ? [row().plan] : [])].join(" · ")}
            onClick={() => ctx.bridge.open.account()}
          >
            <Show
              when={row().photo}
              fallback={
                <span data-slot="avatar" aria-hidden="true">
                  {row().initial}
                </span>
              }
            >
              {(photo) => <img data-slot="avatar" src={photo()} alt="" decoding="async" draggable={false} />}
            </Show>
          </button>
        )}
      </Show>
      <button
        type="button"
        data-component="vxs-rail-button"
        data-vxs-rail-button
        data-rail="settings"
        aria-label={ctx.t("vxs.sidebar.settings")}
        title={`${ctx.t("vxs.sidebar.settings")}  ${shortcut(ctx, "⌘,", "Ctrl+,")}`}
        onClick={() => ctx.bridge.open.settings()}
      >
        <GearGlyph />
      </button>
    </>
  )
}
