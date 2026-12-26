// The table of the Connected tools screen: group heads, one row a tool, and the open row's details. It draws what
// connections-model.ts built and hands every press back to the screen.
import { VxsSwitch } from "@vectordevai/ui/signature/recipes/switch"
import { createMemo, createSignal, createUniqueId, For, Index, Show, type JSX } from "solid-js"
import { oneClick, oneKey } from "@/utils/one-press"
import { GROUPS, placeText, type ToolAction, type ToolGroup, type ToolRow, type Translate } from "./connections-model"
import { ChevronRight, CloudMark, PlaceMark, StateMark, ToolMark } from "./glyphs"
import { keepFocus } from "./keep-focus"

export type ManageDialog = "mcp" | "plugins"

type TableProps = {
  rows: readonly ToolRow[]
  /** The MCP and Plugins heads stay without rows, because their button is how the first one is added. */
  keepHeads: boolean
  selected?: string
  /** The server is being turned on or off. */
  switching: (server: string) => boolean
  onSelect: (id: string) => void
  onAct: (action: ToolAction, row: ToolRow) => void
  onSwitch: (server: string) => void
  onDisconnect: (row: ToolRow) => void
  onManage: (dialog: ManageDialog) => void
  /** Vectorscope's review loops and runs, in the right column of its details. */
  loops?: () => JSX.Element
  runs?: () => JSX.Element
  t: Translate
}

export function ToolTable(props: TableProps) {
  // Rows are built again whenever anything they read changes; the ids keep each one's elements, and the focus in them.
  const items = createMemo(() =>
    GROUPS.flatMap((group) => {
      const rows = props.rows.filter((row) => row.group === group)
      if (!rows.length && !(props.keepHeads && (group === "mcp" || group === "plugins"))) return []
      return [`group:${group}`, ...rows.map((row) => row.id)]
    }),
  )
  const heads = new Map<string, ToolGroup>(GROUPS.map((group) => [`group:${group}`, group]))
  return (
    <div data-vxs-connections="table" ref={keepFocus}>
      <div data-ct="grid" data-row="head" aria-hidden="true">
        <span data-cell="tool">{props.t("vxs.connections.head.tool")}</span>
        <span data-cell="run">{props.t("vxs.connections.head.runs")}</span>
        <span data-cell="send">{props.t("vxs.connections.head.sends")}</span>
        <span data-cell="state">{props.t("vxs.connections.head.state")}</span>
        <span data-cell="act" />
      </div>
      <For each={items()}>
        {(key) => {
          const group = heads.get(key)
          if (group) return <GroupHead group={group} onManage={props.onManage} t={props.t} />
          return <Show when={props.rows.find((row) => row.id === key)}>{(row) => <Tool {...props} row={row()} />}</Show>
        }}
      </For>
      {/* Always there, so a screen reader hears it when the words come. */}
      <div role="status">
        <Show when={!items().length}>
          <div data-row="none">{props.t("vxs.connections.none")}</div>
        </Show>
      </div>
    </div>
  )
}

function GroupHead(props: { group: ToolGroup; onManage: (dialog: ManageDialog) => void; t: Translate }) {
  const dialog = props.group === "mcp" || props.group === "plugins" ? props.group : undefined
  return (
    <div data-row="group">
      <h3>{props.t(`vxs.connections.group.${props.group}`)}</h3>
      <Show when={dialog}>
        {(id) => (
          <button
            type="button"
            data-ct="button"
            data-kind="ghost"
            data-h=""
            aria-haspopup="dialog"
            onClick={() => props.onManage(id())}
          >
            {props.t(`vxs.connections.group.${id()}.action`)}
          </button>
        )}
      </Show>
    </div>
  )
}

function Tool(props: TableProps & { row: ToolRow }) {
  const detail = createUniqueId()
  const open = () => props.selected === props.row.id
  return (
    <>
      <div
        data-ct="grid"
        data-row="tool"
        data-tool={props.row.id}
        data-selected={open() ? "" : undefined}
        data-h={open() ? undefined : ""}
      >
        <button
          type="button"
          data-cell="tool"
          aria-expanded={open()}
          aria-controls={open() ? detail : undefined}
          onClick={() => props.onSelect(props.row.id)}
          onPointerMove={showTip}
        >
          <span data-part="glyph" aria-hidden="true">
            <ToolMark glyph={props.row.glyph} />
          </span>
          <span data-part="words">
            <span data-part="name">{props.row.name}</span>
            <span data-part="summary">{props.row.summary}</span>
          </span>
        </button>

        <span data-cell="run" title={props.row.placeTip}>
          <Show when={props.row.place}>
            {(place) => (
              <>
                <span data-part="label">{props.t("vxs.connections.head.runs")}</span>
                <span data-part="mark" aria-hidden="true">
                  <PlaceMark place={place()} />
                </span>
                <span data-part="place">{placeText(props.row, props.t)}</span>
              </>
            )}
          </Show>
        </span>

        <span data-cell="send">
          <span data-part="to">
            <span data-part="label">{props.t("vxs.connections.head.sends")}</span>
            <Show
              when={props.row.sends.kind === "chip"}
              fallback={
                <span data-part="text" data-none={props.row.sends.kind === "none" ? "" : undefined}>
                  {props.row.sends.text}
                </span>
              }
            >
              <span data-part="chip" title={props.row.sends.tip}>
                <CloudMark />
                {props.row.sends.text}
              </span>
            </Show>
          </span>
          <Show when={props.row.sends.sub}>{(text) => <span data-part="sub">{text()}</span>}</Show>
        </span>

        <span data-cell="state" data-state={props.row.state}>
          <span data-part="mark" aria-hidden="true">
            <StateMark state={props.row.state} />
          </span>
          <span data-part="word">
            <span data-sr="">{props.t("vxs.connections.state.label")}</span>
            {props.t(`vxs.connections.state.${props.row.state}`)}
          </span>
          <Show when={props.row.reason}>{(text) => <span data-part="reason">{text()}</span>}</Show>
        </span>

        <span data-cell="act">
          <Index each={props.row.actions}>
            {(action) => (
              <ActionButton
                action={action()}
                kind={action().tint ? "tint" : action().small ? "small" : "ghost"}
                onAct={() => props.onAct(action(), props.row)}
              />
            )}
          </Index>
          <Show when={props.row.toggle}>
            {(toggle) => (
              <VxsSwitch
                ariaLabel={props.t("vxs.connections.switch", { name: props.row.name })}
                checked={toggle().on}
                readOnly={props.switching(toggle().server)}
                onChange={() => props.onSwitch(toggle().server)}
              />
            )}
          </Show>
          <Show when={props.row.disconnect}>
            {(account) => (
              <DisconnectButton
                name={props.row.name}
                pending={account().pending}
                onDisconnect={() => props.onDisconnect(props.row)}
                t={props.t}
              />
            )}
          </Show>
          <span data-part="chevron" aria-hidden="true">
            <ChevronRight />
          </span>
        </span>
      </div>
      <Show when={open()}>
        <Detail {...props} id={detail} />
      </Show>
    </>
  )
}

function Detail(props: TableProps & { row: ToolRow; id: string }) {
  // Vectorscope's own column: its loops, its two buttons and its reviews. Its notes go under the facts.
  const scope = () => props.row.id === "vectorscope"
  return (
    <div
      data-row="detail"
      id={props.id}
      role="region"
      aria-label={props.t("vxs.connections.details", { name: props.row.name })}
    >
      <div>
        <dl>
          <Index each={props.row.facts}>
            {(fact) => (
              <div data-part="fact">
                <dt>{fact().label}</dt>
                <dd>
                  <Show when={fact().verdict}>
                    {(verdict) => (
                      <span
                        data-part="verdict"
                        data-verdict={verdict()}
                        title={verdict() === "blocking" ? props.t("vxs.connections.verdict.blocking.tip") : undefined}
                      >
                        <span data-part="dot" aria-hidden="true" />
                        {props.t(`vxs.connections.verdict.${verdict()}`)}
                      </span>
                    )}
                  </Show>
                  <Show when={fact().mono}>{(text) => <code>{text()}</code>}</Show>
                  {fact().value}
                </dd>
              </div>
            )}
          </Index>
        </dl>
        <Show when={!scope()}>
          <DetailButtons {...props} />
        </Show>
        <Show when={scope()}>
          <Index each={props.row.notes}>{(note) => <p data-part="aside">{note().text}</p>}</Index>
        </Show>
      </div>
      <div>
        <Show
          when={scope()}
          fallback={
            <Index each={props.row.notes}>
              {(note) => (
                <div data-part="note" data-quiet={note().quiet ? "" : undefined}>
                  <Show when={note().title}>{(title) => <h4>{title()}</h4>}</Show>
                  <p>{note().text}</p>
                </div>
              )}
            </Index>
          }
        >
          {props.loops?.()}
          <DetailButtons {...props} />
          {props.runs?.()}
        </Show>
      </div>
    </div>
  )
}

/** The row's button lies over its cells, so it has the tooltip of what is under the pointer: its own, or a cut-off text. */
function showTip(event: PointerEvent & { currentTarget: HTMLElement }) {
  const button = event.currentTarget
  const tip = document
    .elementsFromPoint(event.clientX, event.clientY)
    .filter((element) => element !== button)
    .map((element) =>
      element.matches('[data-part="name"], [data-part="summary"]') && element.scrollWidth > element.clientWidth
        ? element.textContent
        : element.getAttribute("title"),
    )
    .find(Boolean)
  if (button.title !== (tip ?? "")) button.title = tip ?? ""
}

function DetailButtons(props: TableProps & { row: ToolRow }) {
  // The first one is what the tool is for; a settings button or Done by Morning alone stays quiet.
  const kind = (action: ToolAction, index: number) => {
    if (action.id === "review") return "primary"
    if (action.id === "hands-settings" || action.id === "cloud-morning" || index > 1) return "ghost"
    return index === 0 || props.row.id === "vectorscope" ? "secondary" : "ghost"
  }
  return (
    <Show when={props.row.buttons.length > 0}>
      <div data-part="buttons">
        <Index each={props.row.buttons}>
          {(action, index) => (
            <ActionButton
              action={action()}
              kind={kind(action(), index)}
              wide
              onAct={() => props.onAct(action(), props.row)}
            />
          )}
        </Index>
      </div>
    </Show>
  )
}

/** Disconnect, then the same button asks; the second press does it. Left alone in between, it is Disconnect again. */
function DisconnectButton(props: { name: string; pending: boolean; onDisconnect: () => void; t: Translate }) {
  const [asking, setAsking] = createSignal(false)
  const word = () => {
    if (props.pending) return props.t("vxs.connections.disconnect.pending")
    return props.t(asking() ? "vxs.connections.disconnect.question" : "vxs.connections.disconnect")
  }
  // The whole of it, for who does not see which row the button is in.
  const full = () => {
    if (props.pending) return props.t("vxs.connections.disconnect.pending.label", { name: props.name })
    if (asking()) return props.t("vxs.connections.disconnect.question.label", { name: props.name })
  }
  return (
    <>
      <span data-sr="" role="status">
        {full()}
      </span>
      <button
        type="button"
        data-ct="button"
        data-kind={asking() && !props.pending ? "danger" : "ghost"}
        data-h={asking() && !props.pending ? undefined : ""}
        data-action="disconnect"
        aria-disabled={props.pending ? "true" : undefined}
        aria-label={full() ?? props.t("vxs.connections.disconnect.label", { name: props.name })}
        title={props.t("vxs.connections.disconnect.tip", { name: props.name })}
        onBlur={() => setAsking(false)}
        onKeyDown={oneKey}
        onClick={oneClick(() => {
          if (props.pending) return
          if (!asking()) return void setAsking(true)
          setAsking(false)
          props.onDisconnect()
        })}
      >
        {word()}
      </button>
    </>
  )
}

function ActionButton(props: {
  action: ToolAction
  kind: "ghost" | "small" | "tint" | "secondary" | "primary"
  wide?: boolean
  onAct: () => void
}) {
  return (
    <button
      type="button"
      data-ct="button"
      data-kind={props.kind}
      data-wide={props.wide ? "" : undefined}
      data-lens={props.action.id === "review" ? "" : undefined}
      data-h={props.kind === "tint" || props.kind === "primary" ? undefined : ""}
      data-action={props.action.id}
      aria-label={props.action.name}
      aria-disabled={props.action.disabled ? "true" : undefined}
      aria-haspopup={props.action.id === "allow" ? "dialog" : undefined}
      title={props.action.tip}
      onClick={() => !props.action.disabled && props.onAct()}
    >
      <Show when={props.action.id === "review"}>
        <ToolMark glyph="lens" size={14} stroke={2} />
      </Show>
      {props.action.label}
    </button>
  )
}
