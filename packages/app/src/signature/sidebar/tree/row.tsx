// One session row (FRAME 3.8; More 256-281): the status glyph, the title, the meta (diff counts or age, the unread
// dot), an optional second line, a child's connector, and the hover actions that take the meta's place. The Live strip
// draws its items with it too (Chat 166-220): an item's own row shows its kind and time or, when it needs you, Review.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createSignal, Match, onCleanup, Show, Switch } from "solid-js"
import { showAsk } from "../../composer/ask-on-screen"
import { useFrameContext } from "../../frame/frame-context"
import { CloudGlyph, HandsGlyph, VectorscopeGlyph } from "../glyphs"
import { RowActions } from "../menus/row"
import { StateGlyph } from "./glyphs"
import { connector, elbow, rowHeight, rowLabel, rowTip, type TreeRow } from "./model"
import type { Tree } from "./use-tree"

export function SessionRow(props: { tree: Tree; row: TreeRow; strip?: boolean }) {
  const ctx = useFrameContext()
  const [armed, setArmed] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [button, setButton] = createSignal<HTMLElement>()
  const word = () => props.tree.word(props.row.state)
  // Density is the tree's; the strip keeps the default.
  const density = () => (props.strip ? "default" : props.tree.view().density)
  const trunk = () => connector(props.row.pos, rowHeight(density(), props.row.line2 ? 2 : 1), elbow(density()))
  const pick = () => {
    if (props.row.live?.review && showAsk(props.row.href)) return
    if (props.row.href) return ctx.navigate(props.row.href)
    props.row.open?.()
  }
  const menu = (value: boolean) => {
    setOpen(value)
    props.tree.strip.hold({ menu: value })
  }
  onCleanup(() => {
    if (open()) props.tree.strip.hold({ menu: false })
  })

  return (
    <div
      data-vxs-part="tree-row"
      data-vxs-key={props.row.id}
      data-state={props.row.state}
      data-selected={props.row.selected ? "" : undefined}
      data-actions={props.row.directory ? "" : undefined}
      data-review={props.row.live?.review ? "" : undefined}
      data-open={open() ? "" : undefined}
      onPointerEnter={() => setArmed(true)}
      onFocusIn={() => setArmed(true)}
      // A right click and the menu key: the same menu, at the same place.
      onContextMenu={(event) => {
        if (!props.row.directory || !event.currentTarget.contains(event.target)) return
        event.preventDefault()
        setArmed(true)
        menu(true)
      }}
    >
      <Show when={props.row.level > 0}>
        <span aria-hidden="true" data-slot="trunk" style={{ top: `${trunk().top}px`, height: `${trunk().height}px` }} />
        <span aria-hidden="true" data-slot="elbow" />
        <span aria-hidden="true" data-slot="node" />
      </Show>
      <button
        ref={setButton}
        type="button"
        data-component="vxs-tree-row"
        data-focus-ring={props.strip ? "inset" : undefined}
        data-state={props.row.state}
        data-level={props.row.level}
        data-lines={props.row.line2 ? 2 : 1}
        data-emphasis={props.row.emphasis ? "" : undefined}
        data-archived={props.row.archived ? "" : undefined}
        aria-current={props.row.selected ? "page" : undefined}
        aria-label={rowLabel(props.row, word(), ctx.t("vxs.tree.row.unread"), props.tree.word("archived"))}
        title={rowTip(props.row, word(), props.tree.word("archived"))}
        onClick={pick}
      >
        <span data-slot="glyph">
          <StateGlyph state={props.row.state} />
        </span>
        <span data-slot="body">
          <span data-slot="line1">
            <span data-slot="title">{props.row.title}</span>
            <Show when={!props.row.live?.review}>
              <span data-slot="meta">
                <Switch>
                  <Match when={props.row.live?.kind === "scope"}>
                    <VectorscopeGlyph size={12} />
                  </Match>
                  <Match when={props.row.live?.kind === "cloud"}>
                    <CloudGlyph />
                  </Match>
                  <Match when={props.row.live?.kind === "hands"}>
                    <HandsGlyph />
                  </Match>
                  <Match when={props.row.live?.kind === "web"}>
                    <VxsIcon name="globe" size={12} />
                  </Match>
                </Switch>
                <Show when={props.row.diff}>
                  {(diff) => (
                    <span data-slot="diff">
                      <span data-slot="add">{diff().add}</span>
                      <span data-slot="del">{diff().del}</span>
                    </span>
                  )}
                </Show>
                <Show when={props.row.unread}>
                  <span aria-hidden="true" data-slot="unread" />
                </Show>
                <Show when={!props.row.diff && props.row.time}>
                  <span>{props.row.time}</span>
                </Show>
              </span>
            </Show>
          </span>
          <Show when={props.row.line2}>
            <span data-slot="line2">{props.row.line2}</span>
          </Show>
        </span>
      </button>
      <Show when={armed() && props.row.directory}>
        {(directory) => (
          <span data-vxs-part="tree-actions" data-open={open() ? "" : undefined}>
            <RowActions
              tree={props.tree}
              id={props.row.id}
              title={props.row.title}
              directory={directory()}
              href={props.row.href}
              strip={props.strip}
              anchor={button}
              open={open()}
              onOpenChange={menu}
            />
          </span>
        )}
      </Show>
      <Show when={props.row.live?.review}>
        <button
          type="button"
          data-component="vxs-live-review"
          aria-label={ctx.t("vxs.sidebar.live.reviewItem", { title: props.row.title })}
          title={ctx.t("vxs.sidebar.live.reviewTip")}
          onClick={pick}
        >
          <span data-slot="pill">{ctx.t("vxs.sidebar.live.review")}</span>
        </button>
      </Show>
    </div>
  )
}
