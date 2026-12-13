// One session row (FRAME 3.8; More 256-281): the status glyph, the title, the meta (diff counts or age, the unread
// dot), an optional second line, a child's connector, and the hover actions that take the meta's place.
import { createSignal, Show } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"
import { RowActions } from "../menus/row"
import { StateGlyph } from "./glyphs"
import { connector, rowHeight, rowLabel, rowTip, type TreeRow } from "./model"
import type { Tree } from "./use-tree"

export function SessionRow(props: { tree: Tree; row: TreeRow; directory?: string }) {
  const ctx = useFrameContext()
  const [armed, setArmed] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [button, setButton] = createSignal<HTMLElement>()
  const word = () => props.tree.word(props.row.state)
  const trunk = () => connector(props.row.pos, rowHeight(props.tree.view().density, props.row.line2 ? 2 : 1))

  return (
    <div
      data-vxs-part="tree-row"
      data-state={props.row.state}
      data-selected={props.row.selected ? "" : undefined}
      data-actions={props.directory ? "" : undefined}
      data-open={open() ? "" : undefined}
      onPointerEnter={() => setArmed(true)}
      onFocusIn={() => setArmed(true)}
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
        data-state={props.row.state}
        data-level={props.row.level}
        data-lines={props.row.line2 ? 2 : 1}
        data-emphasis={props.row.emphasis ? "" : undefined}
        aria-current={props.row.selected ? "page" : undefined}
        aria-label={rowLabel(props.row, word(), ctx.t("vxs.tree.row.unread"))}
        title={rowTip(props.row, word())}
        onClick={() => {
          if (props.row.href) ctx.navigate(props.row.href)
        }}
      >
        <span data-slot="glyph">
          <StateGlyph state={props.row.state} />
        </span>
        <span data-slot="body">
          <span data-slot="line1">
            <span data-slot="title">{props.row.title}</span>
            <span data-slot="meta">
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
          </span>
          <Show when={props.row.line2}>
            <span data-slot="line2">{props.row.line2}</span>
          </Show>
        </span>
      </button>
      <Show when={armed() && props.directory}>
        {(directory) => (
          <span data-vxs-part="tree-actions" data-open={open() ? "" : undefined}>
            <RowActions
              tree={props.tree}
              id={props.row.id}
              title={props.row.title}
              directory={directory()}
              href={props.row.href}
              anchor={button}
              open={open()}
              onOpenChange={setOpen}
            />
          </span>
        )}
      </Show>
    </div>
  )
}
