// The collapsed rail (FRAME 3.12; Chat 348-383): Show sidebar, New session, Search, Live (rail-live.tsx) and
// Vectorscope, then one tile per session that needs you, runs or is unread, and at the foot an update that waits, the
// account and Settings. The tiles alone scroll, so the foot is in sight however many there are.
// The tiles come from the tree's data (tree/use-tree.ts), in the order the tree lists them.
import { createEffect, createSignal, Match, on, Show, Switch } from "solid-js"
import { showAsk } from "../composer/ask-on-screen"
import { sidebarFacts } from "../data/sidebar-facts"
import { openDoor } from "../frame/doors"
import { useFrameContext } from "../frame/frame-context"
import { handFocus, SIDEBAR_TOGGLE } from "../frame/hand-focus"
import { MESSAGE_BOX } from "../frame/toast-focus"
import { accountWords, useAccountRow } from "./footer/account"
import { useSidebarUpdate } from "./footer/update"
import { DiamondGlyph, NewSessionGlyph, SearchGlyph, SpinnerGlyph, UpdateGlyph, VectorscopeGlyph } from "./glyphs"
import { shortcut } from "./keys"
import { RailLive } from "./rail-live"
import { GearGlyph, RunningMark, ShowSidebarGlyph } from "./tree/glyphs"
import { Keyed } from "./tree/keyed"
import type { Tree } from "./tree/use-tree"

export function SidebarRail(props: { tree: Tree }) {
  const ctx = useFrameContext()
  const tree = props.tree
  const account = useAccountRow().row
  const update = useSidebarUpdate()
  const [scrolled, setScrolled] = createSignal(false)
  const pulls = () => sidebarFacts().vectorscopeOpen ?? 0
  const signedIn = () => {
    const row = account()
    if (row.kind !== "account") return undefined
    return {
      ...row,
      plan: row.plan && row.subscribed ? ctx.t("vxs.sidebar.account.plan", { plan: row.plan }) : row.plan,
    }
  }
  // A session that is opened is read, and its tile goes: the keyboard goes with the session, to its message box.
  const opened = { at: -Infinity }
  createEffect(
    on(
      tree.tiles,
      () => {
        if (performance.now() - opened.at < 3000)
          handFocus(() => {}, ['[data-vxs-rail-tile][aria-current="page"]', ...MESSAGE_BOX], true)
      },
      { defer: true },
    ),
  )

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
          onClick={() => handFocus(ctx.sidebar.toggle, SIDEBAR_TOGGLE)}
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
          onClick={() => openDoor("search", {}, ctx.bridge.open.find)}
        >
          <SearchGlyph />
        </button>
        <Show when={tree.live.show()}>
          <RailLive tree={tree} onReview={() => ctx.bridge.open.vectorscope()} />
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
          onClick={() => ctx.bridge.open.vectorscope()}
        >
          <VectorscopeGlyph />
        </button>
      </div>
      <Show when={tree.tiles().length}>
        <div aria-hidden="true" data-vxs-part="rail-rule" />
        <div
          data-vxs-part="rail-tiles"
          data-scrolled={scrolled() ? "" : undefined}
          onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 2)}
        >
          <Keyed each={tree.tiles()} by={(tile) => tile.id}>
            {(tile) => (
              <button
                type="button"
                data-component="vxs-rail-tile"
                data-vxs-rail-tile
                data-kind={tile().kind}
                aria-current={tile().id === tree.selected() ? "page" : undefined}
                aria-label={ctx.t("vxs.tree.rail.tile", {
                  title: tile().title,
                  state:
                    tile().kind === "unread"
                      ? ctx.t("vxs.tree.row.unread")
                      : tree.word(tile().kind === "needs" ? "needs" : "running"),
                })}
                title={ctx.t("vxs.tree.rail.tileTip", { title: tile().title, project: tile().project })}
                onClick={() => {
                  const href = tile().href
                  if (tile().kind === "needs" && showAsk(href)) return
                  if (!href) return
                  opened.at = performance.now()
                  ctx.navigate(href)
                }}
              >
                <span aria-hidden="true" data-slot="glyph">
                  <Switch>
                    <Match when={tile().kind === "needs"}>
                      <DiamondGlyph size={14} />
                    </Match>
                    <Match when={tile().kind === "running"}>
                      <RunningMark size={14} />
                    </Match>
                    <Match when={tile().kind === "unread"}>
                      <span data-slot="dot" />
                    </Match>
                  </Switch>
                </span>
              </button>
            )}
          </Keyed>
        </div>
      </Show>
      <div data-vxs-part="rail-fill" />
      <Show when={update.pending()}>
        {(pending) => (
          <button
            type="button"
            data-component="vxs-rail-button"
            data-vxs-rail-button
            data-vxs-part="update"
            data-rail="update"
            data-vector-update
            aria-busy={pending().installing ? "true" : undefined}
            aria-label={update.tip()}
            title={update.tip()}
            onClick={update.start}
          >
            <Show when={pending().installing} fallback={<UpdateGlyph />}>
              <SpinnerGlyph />
            </Show>
          </button>
        )}
      </Show>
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
