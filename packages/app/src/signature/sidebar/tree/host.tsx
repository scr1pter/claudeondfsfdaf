// One host group (FRAME 3.7; Chat 216-231, More 205-296): the host row with its glyph, name and state, "View" and "+",
// then its repositories (or label groups), each with its rows and "Show N more". The host row collapses its group
// (Chat) and then shows the host's counts; with three hosts or more it opens the Hosts menu instead (More).
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { useLayout } from "@/context/layout"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { dropRepeats } from "../../screens/codium/modal"
import { FirstRunRows, useFirstRun } from "../../screens/onboarding/first-run"
import { DiamondGlyph } from "../glyphs"
import { HostAddMenu } from "../menus/host-add"
import { HostGlyph, HostsMenu } from "../menus/hosts"
import { ProjectActions } from "../menus/project"
import { ViewMenu } from "../menus/view"
import { createProjectDrag, type ProjectDrag } from "./drag-project"
import { focusRow } from "./focus"
import { FoldGlyph, PlusGlyph, SwitchGlyph } from "./glyphs"
import { Keyed } from "./keyed"
import { groupRows, listRows, projectCounts, type TreeRow, type TreeSession } from "./model"
import { SessionRow } from "./row"
import type { Tree, TreeGroup, TreeHost } from "./use-tree"

export function HostGroup(props: { tree: Tree; host: TreeHost }) {
  const ctx = useFrameContext()
  const first = useFirstRun()
  const layout = useLayout()
  const [head, setHead] = createSignal<HTMLElement>()
  const [view, setView] = createSignal(false)
  const [root, setRoot] = createSignal<HTMLElement>()
  const [moved, setMoved] = createSignal("")
  const drag = createProjectDrag({
    host: root,
    keys: () => props.host.groups.map((group) => group.key),
    // The list of the server in use is the one this window keeps the order of.
    enabled: () =>
      props.host.current &&
      props.tree.view().sort === "manual" &&
      props.host.groups.every((group) => group.project !== undefined),
    move: (key, to) => {
      const name = props.host.groups.find((group) => group.key === key)?.name ?? ""
      layout.projects.move(key, to)
      setMoved(ctx.t("vxs.tree.project.moved", { name, place: to + 1, count: props.host.groups.length }))
    },
  })
  const tip = () =>
    [
      props.host.name,
      props.host.note ?? ctx.t(props.host.online ? "vxs.tree.host.ready" : "vxs.tree.host.offline"),
      ...(props.tree.switcher() ? [ctx.t("vxs.tree.host.switch")] : []),
    ].join(" · ")
  const body = () => (
    <>
      <span aria-hidden="true" data-slot="glyph">
        <HostGlyph kind={props.host.kind} />
      </span>
      <span data-slot="name">{props.host.name}</span>
      <Show when={props.tree.switcher()}>
        <span aria-hidden="true" data-slot="switch">
          <SwitchGlyph />
        </span>
      </Show>
      <span
        aria-hidden="true"
        data-vxs-part="tree-dot"
        data-offline={props.host.online && !props.host.idle ? undefined : ""}
      />
      <Show when={!props.host.online}>
        <span data-slot="offline">{ctx.t("vxs.tree.host.offline")}</span>
      </Show>
      <span data-slot="spacer" />
      <Show when={!props.host.open}>
        <span data-vxs-part="tree-counts">
          <Show when={props.host.counts.needs}>
            <span data-vxs-part="tree-needs">
              <span aria-hidden="true" data-slot="mark">
                <DiamondGlyph size={10} />
              </span>
              {props.host.counts.needs}
            </span>
          </Show>
          {props.host.counts.active}
        </span>
      </Show>
    </>
  )
  const grouped = () => props.tree.view().group !== "project"
  const sessions = createMemo(() => props.host.groups.flatMap((group) => group.sessions))

  return (
    <div role="group" data-vxs-part="tree-host" aria-label={props.host.name} ref={setRoot}>
      {/* A right click and the menu key open View here, as they open the menu of a repository and of a row. */}
      <div
        data-vxs-part="tree-host-head"
        ref={setHead}
        onContextMenu={(event) => {
          // The menus of this row are drawn elsewhere in the page, but Solid hands their presses on to here.
          if (props.host.note || !event.currentTarget.contains(event.target)) return
          event.preventDefault()
          setView(true)
        }}
      >
        <Show
          when={props.tree.switcher()}
          fallback={
            <button
              type="button"
              data-component="vxs-tree-host"
              aria-expanded={props.host.open}
              title={tip()}
              onClick={() => props.tree.toggleHost(props.host.key)}
            >
              {body()}
            </button>
          }
        >
          <HostsMenu tree={props.tree} anchor={head} title={tip()}>
            {body()}
          </HostsMenu>
        </Show>
        {/* What both menus do is for sessions and repositories, and the app only knows a count of a cloud computer's jobs. */}
        <Show when={!props.host.note}>
          <ViewMenu
            tree={props.tree}
            host={props.host.key}
            remote={props.host.kind === "server"}
            anchor={head}
            open={view()}
            onOpenChange={setView}
          />
          {/* Without a repository there is nothing to start a session in: "+" is for the first one (Onboarding board). */}
          <Show
            when={first() && props.host.current && props.host.online}
            fallback={<HostAddMenu host={props.host} anchor={head} />}
          >
            <button
              type="button"
              data-component="vxs-tree-action"
              aria-label={ctx.t("vxs.tree.host.addFirst", { host: props.host.name })}
              aria-haspopup="dialog"
              title={ctx.t("vxs.tree.host.addFirst", { host: props.host.name })}
              onClick={() => ctx.bridge.open.folder(props.host.key)}
            >
              <PlusGlyph />
            </button>
          </Show>
        </Show>
      </div>
      <Show when={props.host.open}>
        <Show
          when={first() && props.host.current && props.host.online && !props.host.note}
          fallback={
            <Show when={!props.host.online || !props.host.groups.length}>
              <div data-vxs-part="tree-note">
                {props.host.note ?? ctx.t(props.host.online ? "vxs.tree.host.empty" : "vxs.tree.host.offlineNote")}
              </div>
            </Show>
          }
        >
          <FirstRunRows />
        </Show>
        <Show
          when={grouped()}
          fallback={
            <Keyed each={props.host.groups} by={(group) => group.key}>
              {(group) => <Group tree={props.tree} group={group()} drag={drag} />}
            </Keyed>
          }
        >
          <Sections tree={props.tree} sessions={sessions()} />
        </Show>
      </Show>
      <Show when={drag.lifted()}>
        {(lifted) => <div aria-hidden="true" data-vxs-part="tree-drop" style={{ top: `${lifted().line}px` }} />}
      </Show>
      <Show when={drag.enabled()}>
        <span data-vxs-part="tree-moved" role="status">
          {moved()}
        </span>
      </Show>
    </div>
  )
}

/** "Group by" Status or Recent: the host's rows under a heading per status or per day, each with its count. */
function Sections(props: { tree: Tree; sessions: TreeSession[] }) {
  const ctx = useFrameContext()
  const view = () => props.tree.view()
  const sections = createMemo(() => props.tree.sections(props.sessions))
  const name = (key: string) => ctx.t(`vxs.tree.${view().group === "status" ? "state" : "bucket"}.${key}` as VxsKey)
  return (
    <Keyed each={sections()} by={(section) => section.key}>
      {(section) => (
        <>
          <div data-vxs-part="tree-label">
            <div data-slot="row">
              <span data-slot="name">{name(section().key)}</span>
              <span data-slot="count">{section().count}</span>
            </div>
          </div>
          <Rows tree={props.tree} rows={section().rows} />
          <Show when={!section().rows.length}>
            <InLive tree={props.tree} sessions={section().live} />
          </Show>
        </>
      )}
    </Keyed>
  )
}

function Rows(props: { tree: Tree; rows: TreeRow[] }) {
  return (
    <Keyed each={props.rows} by={(row) => row.id}>
      {(row) => <SessionRow tree={props.tree} row={row()} />}
    </Keyed>
  )
}

/** "1 in Live": the rows of these sessions, by id, are drawn in the Live strip. Goes to the first of them there. */
function InLive(props: { tree: Tree; sessions: string[] }) {
  const ctx = useFrameContext()
  return (
    <div data-vxs-part="tree-more">
      <button
        type="button"
        data-component="vxs-tree-more"
        title={ctx.t("vxs.tree.fold.liveTip")}
        onClick={(event) => {
          const rows = [...props.tree.strip.ids()].filter((id) => props.sessions.includes(id))
          const sidebar = event.currentTarget.closest("[data-vxs-sidebar]")
          if (sidebar) focusRow(sidebar, rows)
        }}
      >
        {ctx.t("vxs.tree.fold.live", { count: props.sessions.length })}
      </button>
    </div>
  )
}

function Group(props: { tree: Tree; group: TreeGroup; drag: ProjectDrag }) {
  const ctx = useFrameContext()
  const [armed, setArmed] = createSignal(false)
  const [open, setOpen] = createSignal(false)
  const [button, setButton] = createSignal<HTMLElement>()
  const lifted = () => (props.drag.lifted()?.key === props.group.key ? props.drag.lifted() : undefined)
  const list = createMemo(() => props.tree.list(props.group))
  const counts = createMemo(() => projectCounts(props.group.sessions))
  // "Show N more" goes once it is pressed: the keyboard is then on the first row it brought, or while older sessions are
  // read on the last one, or on the repository. A held Enter does not open that row. After a pointer press it stays
  // free, and what is typed next is for the message box.
  const showMore = (event: MouseEvent & { currentTarget: HTMLElement }) => {
    const sidebar = event.detail === 0 && event.currentTarget.closest("[data-vxs-sidebar]")
    const before = new Set(list().rows.map((row) => row.id))
    void props.tree.unfold(props.group)
    const rows = list().rows.map((row) => row.id)
    if (!sidebar) return
    dropRepeats()
    focusRow(sidebar, [...rows.filter((id) => !before.has(id)), ...rows.toReversed(), props.group.key])
  }
  // The server may have more than it said: then the line gives no number.
  const rest = () => {
    const some = list().rows.length + list().live.length > 0
    if (list().uncounted) return ctx.t(some ? "vxs.tree.fold.rest" : "vxs.tree.fold.restSessions")
    if (!some && list().more === 1) return ctx.t("vxs.tree.fold.session")
    return ctx.t(some ? "vxs.tree.fold.more" : "vxs.tree.fold.sessions", { count: list().more })
  }
  const tip = () =>
    [
      props.group.name,
      ...(props.group.branch ? [props.group.branch] : []),
      counts().needs
        ? ctx.t("vxs.tree.project.needs", { count: counts().needs })
        : ctx.t("vxs.tree.project.active", { count: counts().active }),
    ].join(" · ")

  return (
    <>
      <Switch>
        <Match when={props.group.label}>
          <div data-vxs-part="tree-label">
            <div data-slot="row">
              <span data-slot="name">{props.group.name}</span>
              <Show when={counts().active}>
                <span data-slot="count">{counts().active}</span>
              </Show>
            </div>
          </div>
        </Match>
        <Match when={true}>
          <div
            data-vxs-part="tree-project"
            data-vxs-key={props.group.key}
            data-open={open() ? "" : undefined}
            data-lifted={lifted() ? "" : undefined}
            style={{ transform: lifted() ? `translateY(${lifted()!.y}px)` : undefined }}
            onPointerEnter={() => setArmed(true)}
            onFocusIn={() => setArmed(true)}
            onContextMenu={(event) => {
              if (!props.group.project || !event.currentTarget.contains(event.target)) return
              event.preventDefault()
              setArmed(true)
              setOpen(true)
            }}
          >
            <button
              ref={setButton}
              type="button"
              data-component="vxs-tree-project"
              aria-expanded={props.group.expanded}
              title={tip()}
              aria-keyshortcuts={props.drag.enabled() ? "Control+Shift+ArrowUp Control+Shift+ArrowDown" : undefined}
              onPointerDown={(event) => props.drag.start(props.group.key, event)}
              onKeyDown={(event) => props.drag.key(props.group.key, event)}
              onClick={() => {
                if (!props.drag.click()) props.tree.toggle(props.group)
              }}
            >
              <span aria-hidden="true" data-slot="chevron">
                <span data-slot="turn">
                  <FoldGlyph />
                </span>
              </span>
              <span data-slot="name">{props.group.name}</span>
              <Show when={props.group.branch}>
                <span data-slot="branch">{props.group.branch}</span>
              </Show>
              <span data-slot="spacer" />
              <span data-slot="meta">
                <Show when={counts().needs}>
                  <span data-slot="mark">
                    <DiamondGlyph size={10} />
                  </span>
                </Show>
                {/* A lone 0 would read as "no sessions" above a list of finished ones. */}
                <Show when={counts().needs || counts().active}>{(count) => <span>{count()}</span>}</Show>
              </span>
            </button>
            <Show when={armed() && props.group.project}>
              {(project) => (
                <span data-vxs-part="tree-actions" data-open={open() ? "" : undefined}>
                  <ProjectActions
                    project={project()}
                    name={props.group.name}
                    anchor={button}
                    open={open()}
                    onOpenChange={setOpen}
                  />
                </span>
              )}
            </Show>
          </div>
        </Match>
      </Switch>
      <Show when={props.group.label || props.group.expanded}>
        <Rows tree={props.tree} rows={list().rows} />
        <Show when={list().live.length && !list().rows.length && !list().more && !list().uncounted}>
          <InLive tree={props.tree} sessions={list().live} />
        </Show>
        <Show when={props.group.none && !list().more && !list().uncounted}>
          <div data-vxs-part="tree-none">{ctx.t("vxs.tree.host.empty")}</div>
        </Show>
        <Show when={list().more || list().uncounted}>
          <div data-vxs-part="tree-more">
            <button type="button" data-component="vxs-tree-more" onClick={showMore}>
              {rest()}
            </button>
          </div>
        </Show>
      </Show>
    </>
  )
}
