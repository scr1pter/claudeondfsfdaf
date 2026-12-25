// The Agent Dashboard (board AgentDashboard: view=board, list, empty; U25A). Every isolated agent workspace and every
// cloud computer session, what each is doing, what it changed, where two of them touch one file, and what they wrote
// to each other. Today's dashboard (features/agents/agent-dashboard.tsx) keeps the rules; this is the new drawing.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createScrolledHairline, VxsRouteHeader } from "@vectordevai/ui/signature/recipes/route-header"
import { VxsSegmented, VxsSegmentedItem } from "@vectordevai/ui/signature/recipes/segmented"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  For,
  on,
  onCleanup,
  onMount,
  Show,
  type JSX,
} from "solid-js"
import { useCommand } from "@/context/command"
import { usePlatform } from "@/context/platform"
import {
  boardColumnFor,
  directoryReviewTarget,
  findClashes,
  sortForDisplay,
  summarize,
  type BoardColumnId,
  type TeamConversation,
} from "@/features/agents/agent-dashboard-model"
import { hostedErrorText } from "@/features/cloud/hosted/hosted-model"
import { showToast } from "@/utils/toast"
import { isCovered } from "../../frame/covers"
import { useFrameContext } from "../../frame/frame-context"
import { createLeave } from "../../places/leave"
import { DashboardGlyph } from "../../sidebar/glyphs"
import { PlusGlyph } from "../../sidebar/tree/glyphs"
import { openAgentSession } from "./agent-session-mount"
import { agentState } from "../../composer/agent-notice"
import { AgentMenu, canRemove, RemoveDialog } from "./actions"
import { AgentCard, AgentRow } from "./card"
import { CloudDialog, needsControl } from "./cloud"
import { cloudIDOf, cloudSessionOf, createAgentsFeed } from "./feed"
import { FilterChip } from "./filter-chip"
import { noFilters, type Held } from "./held"
import {
  groupKey,
  groupsOf,
  matchAgents,
  messageRows,
  statusesOf,
  statusKeys,
  titleOf,
  whereOf,
  type DashboardAgent,
  type Where,
} from "./model"
import { Dot, Failed } from "./parts"
import { AgentReview } from "./review"
import { useAgentWords } from "./words"

/** The dashboard, or the page of one agent, at either of its addresses. */
const AGENT_PAGE = /^\/(?:place\/agent-dashboard|parallel-workspaces)(?:[/?#]|$)/

const toggled = <T,>(values: readonly T[], value: T) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]

export function AgentsScreen(props: { held: Held }) {
  const ctx = useFrameContext()
  const command = useCommand()
  const platform = usePlatform()
  const words = useAgentWords()
  const t = words.t
  const hairline = createScrolledHairline()
  const feed = createAgentsFeed(t("vxs.agents.where.cloud"))
  const [now, setNow] = createSignal(Date.now())
  const filters = props.held.filters
  const setFilters = props.held.setFilters
  const view = () => props.held.state.view
  let root: HTMLElement | undefined

  const agents = feed.agents
  const groups = createMemo(() => groupsOf(agents(), feed.groupNames(), t("vxs.agents.group.fallback")))
  const groupOf = (agent: DashboardAgent) => groups().find((group) => group.id === groupKey(agent))?.label
  const filtered = () =>
    !!filters.query.trim() ||
    !!filters.statuses.length ||
    !!filters.groups.length ||
    !!filters.where.length ||
    !!filters.pullRequest
  const visible = createMemo(() => matchAgents(agents(), filters, (agent) => words.search(agent, groupOf(agent))))
  // As on the board, the counts, the conflicts and the messages stay those of all agents while the cards are filtered.
  const summary = createMemo(() => summarize(agents()))
  const clashes = createMemo(() => findClashes(agents()))
  // Rows are kept by id: the workspaces are read again every few seconds, and a card that is drawn anew loses the focus.
  const ordered = createMemo(() => sortForDisplay(visible()))
  const ids = (column?: BoardColumnId) =>
    ordered()
      .filter((agent) => !column || boardColumnFor(agent) === column)
      .map((agent) => agent.id)
  const conversations = createMemo(() => feed.conversations().filter((item) => item.messages.length))

  // After an agent's page, one step back would open that page again: go to where the dashboard was opened from.
  const close = createLeave(ctx, "agent-dashboard", (path) => AGENT_PAGE.test(path)).run
  // The launcher belongs to the task the dashboard was opened from: the dashboard closes first, as on the board.
  const launch = () => {
    const from = ctx.pathname()
    createRoot((dispose) =>
      createEffect(() => {
        if (ctx.pathname() === from) return
        queueMicrotask(() => {
          ctx.bridge.open.launcher()
          dispose()
        })
      }),
    )
    close()
  }
  const clear = () => setFilters({ ...noFilters })
  // The cloud session a person was asked to help with, by id: its own state is read again while the dialog is open.
  const [helping, setHelping] = createSignal<string>()
  const helped = () => {
    const id = helping()
    return id ? feed.cloud.session(id) : undefined
  }
  const open = async (id: string) => {
    const session = cloudSessionOf(id)
    if (!session) {
      props.held.setState("opened", id)
      return openAgentSession(ctx, id)
    }
    const waiting = feed.cloud.session(session)
    if (waiting && needsControl(waiting)) return void setHelping(session)
    const answer = await platform.hosted?.liveView({ id: session, mode: "view" }).catch(() => undefined)
    if (answer?.ok) return
    showToast({ title: t("vxs.agents.watch.failed"), description: hostedErrorText(answer), variant: "error" })
  }

  const items = createMemo(() => new Map(ctx.bridge.workspaceItems().map((item) => [item.id, item])))
  const [removing, setRemoving] = createSignal<{ id: string; name: string }>()
  // Closing the review sheet leads back to the button that opened it, or to the dashboard when that card has gone.
  let reviewed: string | undefined
  let pressed: HTMLElement | undefined
  const backTo = (id?: string) => {
    const button = id && root?.querySelector<HTMLElement>(`[data-agent-menu="${CSS.escape(id)}"]`)
    if (button) return button.focus()
    root?.focus({ preventScroll: true })
  }
  const review = (id: string, from?: HTMLElement) => {
    reviewed = id
    pressed = from
    ctx.bridge.open.review(id)
  }
  createEffect(
    on(ctx.bridge.workspaces.reviewing, (open) => {
      if (open || !reviewed) return
      const id = reviewed
      reviewed = undefined
      requestAnimationFrame(() => (pressed?.isConnected ? pressed.focus() : backTo(id)))
    }),
  )

  // The drawer takes the focus with it when it closes.
  createEffect(
    on(
      ctx.bridge.runs.showing,
      (open, before) => {
        if (open || !before) return
        requestAnimationFrame(() => document.activeElement === document.body && backTo())
      },
      { defer: true },
    ),
  )

  onMount(() => {
    // Back from an agent's page, the focus goes to the card or the row that opened it.
    const opened = props.held.state.opened
    const from = opened && root?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(opened)}"]`)
    if (from) from.focus()
    if (document.activeElement === document.body) root?.focus({ preventScroll: true })
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (isCovered()) return
      // The review sheet and the runs drawer are over the dashboard: Escape leaves a field in them, then closes them. The
      // dashboard itself is closed by the rule of all places (places/escape.ts).
      const over = ctx.bridge.workspaces.reviewing()
        ? ctx.bridge.workspaces.closeReview
        : ctx.bridge.runs.showing()
          ? ctx.bridge.runs.hide
          : undefined
      if (!over) return
      event.preventDefault()
      const field = event.target instanceof HTMLElement && event.target.matches("input, textarea, select")
      if (field) return (event.target as HTMLElement).blur()
      over()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => {
      clearInterval(timer)
      window.removeEventListener("keydown", onKeyDown)
    })
  })

  /** One agent by id, with its review under it. It keeps its last state while the row leaves. */
  const Agent = (props: { id: string; as: typeof AgentCard }) => {
    const agent = createMemo<DashboardAgent | undefined>(
      (last) => agents().find((item) => item.id === props.id) ?? last,
    )
    const item = () => items().get(props.id)
    // An installed agent's own page has its review and what follows it.
    const reviewable = () => item()?.reviewable && agent()?.runtime === "vector"
    const ready = () => {
      const record = ctx.bridge.parallelRecords().find((entry) => entry.id === props.id)
      return !!record && !!reviewable() && agentState(record) === "review"
    }
    const target = createMemo(() => {
      const value = agent()
      return value && directoryReviewTarget(value)
    })
    return (
      <Show when={agent()}>
        {(value) => (
          <>
            <props.as
              agent={value()}
              now={now()}
              words={words}
              group={groupOf(value())}
              onOpen={() => void open(props.id)}
            />
            <Show when={reviewable() || canRemove(ctx.bridge, props.id)}>
              <AgentMenu
                id={props.id}
                name={titleOf(value())}
                onReview={reviewable() ? () => review(props.id) : undefined}
                onRemove={
                  canRemove(ctx.bridge, props.id)
                    ? () => setRemoving({ id: props.id, name: titleOf(value()) })
                    : undefined
                }
              />
            </Show>
            {/* A list row keeps it in its menu. */}
            <Show when={props.as === AgentCard && ready()}>
              <div data-vxs-agents="review">
                <div data-slot="actions">
                  <VxsButton
                    kind="secondary"
                    size={24}
                    aria-haspopup="dialog"
                    onClick={(event: MouseEvent & { currentTarget: HTMLElement }) =>
                      review(props.id, event.currentTarget)
                    }
                  >
                    {words.t("vxs.agents.menu.review")}
                  </VxsButton>
                </div>
              </div>
            </Show>
            <Show when={target()}>{(review) => <AgentReview {...review()} />}</Show>
          </>
        )}
      </Show>
    )
  }

  return (
    <section ref={root} data-vxs-agents="root" aria-label={t("vxs.agents.title")} tabIndex={-1}>
      <Show when={removing()} keyed>
        {(agent) => (
          <RemoveDialog
            id={agent.id}
            name={agent.name}
            onClose={() => setRemoving(undefined)}
            onRemoved={() => {
              // The card took the focus with it.
              if (document.activeElement === document.body) backTo()
            }}
          />
        )}
      </Show>
      <Show when={platform.hosted}>
        {(hosted) => (
          <Show when={helped()}>
            {(session) => (
              <CloudDialog
                session={session()}
                name={session().title ?? t("vxs.agents.where.cloud")}
                hosted={hosted()}
                onChanged={feed.cloud.read}
                onClose={() => {
                  const id = cloudIDOf(session().id)
                  setHelping(undefined)
                  requestAnimationFrame(() =>
                    root?.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`)?.focus(),
                  )
                }}
              />
            )}
          </Show>
        )}
      </Show>
      <VxsRouteHeader
        glyph={<DashboardGlyph />}
        title={<h1>{t("vxs.agents.title")}</h1>}
        subtitle={t("vxs.agents.subtitle")}
        scrolled={hairline.scrolled()}
        closeLabel={t("vxs.agents.close")}
        closeTitle={`${t("vxs.agents.close")}  Esc`}
        onClose={close}
      >
        <Show when={agents().length}>
          <span data-slot="counts" role="status">
            <b>{summary().running}</b> {t("vxs.agents.count.running")}
            <Dot />
            <b>{summary().attention}</b>{" "}
            {t(summary().attention === 1 ? "vxs.agents.count.needs.one" : "vxs.agents.count.needs")}
            <Dot />
            <b>{agents().filter((agent) => boardColumnFor(agent) === "done").length}</b> {t("vxs.agents.count.done")}
          </span>
        </Show>
      </VxsRouteHeader>

      <div data-slot="body" onScroll={hairline.onScroll}>
        <div data-slot="inner">
          <section aria-label={t("vxs.agents.controls")}>
            <div data-slot="controls">
              <VxsSegmented
                aria-label={t("vxs.agents.layout")}
                value={view()}
                onChange={(value) => props.held.setState("view", value === "list" ? "list" : "board")}
              >
                <VxsSegmentedItem value="board" title={t("vxs.agents.layout.board")}>
                  {t("vxs.agents.layout.board")}
                </VxsSegmentedItem>
                <VxsSegmentedItem value="list" title={t("vxs.agents.layout.list")}>
                  {t("vxs.agents.layout.list")}
                </VxsSegmentedItem>
              </VxsSegmented>
              <div data-slot="search">
                <span aria-hidden="true">
                  <SearchMark />
                </span>
                <input
                  type="search"
                  autocomplete="off"
                  aria-label={t("vxs.agents.search")}
                  placeholder={t("vxs.agents.search.placeholder")}
                  value={filters.query}
                  onInput={(event) => setFilters("query", event.currentTarget.value)}
                />
              </div>
              <Show when={agents().length}>
                <div data-slot="chips">
                  <FilterChip
                    id="status"
                    label={t("vxs.agents.filter.status")}
                    options={statusesOf(agents()).map((value) => ({ value, label: t(statusKeys[value]) }))}
                    selected={filters.statuses}
                    onToggle={(value) => setFilters("statuses", (list) => toggled(list, value))}
                  />
                  <Show when={groups().length}>
                    <FilterChip
                      id="group"
                      label={t("vxs.agents.filter.group")}
                      tip={t("vxs.agents.filter.group.tip")}
                      options={[
                        ...groups().map((group) => ({ value: group.id, label: group.label })),
                        ...(agents().some((agent) => !groupKey(agent))
                          ? [{ value: "solo", label: t("vxs.agents.filter.group.none") }]
                          : []),
                      ]}
                      selected={filters.groups}
                      onToggle={(value) => setFilters("groups", (list) => toggled(list, value))}
                    />
                  </Show>
                  <FilterChip
                    id="where"
                    end
                    label={t("vxs.agents.filter.where")}
                    tip={t("vxs.agents.filter.where.tip")}
                    options={(["here", "cloud", "installed"] satisfies Where[])
                      .filter((value) => agents().some((agent) => whereOf(agent) === value))
                      .map((value) => ({ value, label: words.whereFilter(value) }))}
                    selected={filters.where}
                    onToggle={(value) => setFilters("where", (list) => toggled(list, value))}
                  />
                  <FilterChip
                    id="pull-request"
                    end
                    single
                    label={t("vxs.agents.filter.pullRequest")}
                    options={(["open", "merged", "none"] as const).map((value) => ({
                      value,
                      label: t(`vxs.agents.filter.pullRequest.${value}`),
                    }))}
                    selected={filters.pullRequest ? [filters.pullRequest] : []}
                    onToggle={(value) =>
                      setFilters("pullRequest", (current) => (current === value ? undefined : value))
                    }
                  />
                  <Show when={filtered()}>
                    <VxsButton
                      kind="ghost"
                      size={24}
                      data-slot="clear"
                      title={t("vxs.agents.filter.clear.tip")}
                      onClick={clear}
                    >
                      {t("vxs.agents.filter.clear")}
                    </VxsButton>
                  </Show>
                </div>
              </Show>
            </div>
            <Show when={agents().length}>
              <div data-slot="summary">
                <span>
                  {t(summary().total === 1 ? "vxs.agents.summary.agents.one" : "vxs.agents.summary.agents.other", {
                    count: summary().total,
                  })}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t(summary().changedFiles === 1 ? "vxs.agents.summary.files.one" : "vxs.agents.summary.files.other", {
                    count: summary().changedFiles,
                  })}
                </span>
                <Show when={clashes().length}>
                  <span aria-hidden="true">·</span>
                  <span data-slot="conflicts">
                    <span aria-hidden="true">
                      <Failed size={10} />
                    </span>
                    {t(
                      clashes().length === 1
                        ? "vxs.agents.summary.conflicts.one"
                        : "vxs.agents.summary.conflicts.other",
                      { count: clashes().length },
                    )}
                  </span>
                </Show>
              </div>
            </Show>
          </section>

          <Show when={clashes().length}>
            <section data-vxs-agents="conflict" aria-label={t("vxs.agents.conflict")}>
              <div data-slot="heading">
                <Show
                  when={clashes().length === 1}
                  fallback={t("vxs.agents.conflict.other", { count: clashes().length })}
                >
                  {t(clashes()[0]!.agentIds.length === 2 ? "vxs.agents.conflict.one" : "vxs.agents.conflict.more", {
                    count: clashes()[0]!.agentIds.length,
                  })}
                </Show>
              </div>
              <For each={clashes()}>
                {(clash) => {
                  const line = `${clash.file} · ${clash.agentNames.join(", ")}`
                  return (
                    <div data-slot="file" title={line}>
                      {line}
                    </div>
                  )
                }}
              </For>
              <div data-slot="advice">{t("vxs.agents.conflict.advice")}</div>
            </section>
          </Show>

          <For each={conversations().map((item) => item.teamId)}>
            {(id) => (
              <Show when={conversations().find((item) => item.teamId === id)}>
                {(item) => <Messages conversation={item()} agents={agents()} t={t} />}
              </Show>
            )}
          </For>

          <Show when={visible().length && view() === "board"}>
            <div role="group" aria-label={t("vxs.agents.board")} data-slot="board">
              <For each={["running", "attention", "done"] as const}>
                {(column) => (
                  <section aria-label={`${t(`vxs.agents.column.${column}`)}, ${ids(column).length}`}>
                    <div data-slot="head">
                      <h2>{t(`vxs.agents.column.${column}`)}</h2>
                      <span>{ids(column).length}</span>
                    </div>
                    <div data-slot="cards">
                      <For each={ids(column)} fallback={<div data-slot="nothing">{t("vxs.agents.column.empty")}</div>}>
                        {(id) => (
                          <div>
                            <Agent id={id} as={AgentCard} />
                          </div>
                        )}
                      </For>
                    </div>
                  </section>
                )}
              </For>
            </div>
          </Show>

          <Show when={visible().length && view() === "list"}>
            <div role="list" aria-label={t("vxs.agents.list")} data-slot="list">
              <div data-slot="columns" aria-hidden="true">
                <span />
                <span>{t("vxs.agents.head.task")}</span>
                <span data-slot="where">{t("vxs.agents.head.where")}</span>
                <span data-slot="part">{t("vxs.agents.head.role")}</span>
                <span>{t("vxs.agents.head.activity")}</span>
                <span data-slot="changed">{t("vxs.agents.head.changed")}</span>
                <span data-slot="time">{t("vxs.agents.head.elapsed")}</span>
              </div>
              <For each={ids()}>
                {(id) => (
                  <div role="listitem">
                    <Agent id={id} as={AgentRow} />
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={!agents().length}>
            <Empty title={t("vxs.agents.empty")} text={t("vxs.agents.empty.text")}>
              <VxsButton
                kind="secondary"
                title={`${t("vxs.agents.empty.new.tip")}  ${command.keybind("workspace.new")}`.trimEnd()}
                onClick={launch}
              >
                <PlusGlyph />
                {t("vxs.agents.empty.new")}
              </VxsButton>
            </Empty>
          </Show>
          <Show when={agents().length && !visible().length}>
            <Empty short title={t("vxs.agents.none")} text={t("vxs.agents.none.text")} />
          </Show>
        </div>
      </div>
    </section>
  )
}

const SearchMark = () => (
  <svg
    width="14"
    height="14"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="M15 15l5 5" />
  </svg>
)

function Empty(props: { title: string; text: string; short?: boolean; children?: JSX.Element }) {
  return (
    <div data-vxs-agents="empty" data-short={props.short ? "" : undefined} role={props.short ? "status" : undefined}>
      <div>
        <div data-slot="heading">{props.title}</div>
        <div data-slot="text">{props.text}</div>
        {props.children}
      </div>
    </div>
  )
}

function Messages(props: {
  conversation: TeamConversation
  agents: readonly DashboardAgent[]
  t: ReturnType<typeof useAgentWords>["t"]
}) {
  const [open, setOpen] = createSignal(true)
  const rows = () => messageRows(props.conversation, new Map(props.agents.map((agent) => [agent.id, agent.name])))
  const count = () => props.conversation.messages.length
  return (
    <section data-vxs-agents="messages" aria-label={props.t("vxs.agents.messages")}>
      <button
        type="button"
        aria-expanded={open()}
        title={props.t(open() ? "vxs.agents.messages.hide" : "vxs.agents.messages.show")}
        onClick={() => setOpen(!open())}
      >
        <span data-slot="heading">{props.conversation.teamName}</span>
        <span data-slot="count">
          {props.t(count() === 1 ? "vxs.agents.messages.count.one" : "vxs.agents.messages.count.other", {
            count: count(),
          })}
        </span>
        <span data-slot="label">{props.t("vxs.agents.messages")}</span>
        <span data-slot="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </button>
      <Show when={open()}>
        <ul aria-label={props.t("vxs.agents.messages.list")}>
          <For each={rows()}>
            {(row) => (
              <li title={new Date(row.at).toLocaleTimeString()}>
                <b>{row.from}</b>
                <Show when={row.to}>
                  <span data-slot="arrow" aria-hidden="true">
                    →
                  </span>
                  <span data-slot="sr">{props.t("vxs.agents.messages.to")}</span>
                  <b>{row.to}</b>
                </Show>
                <Show when={row.replied}>
                  <Dot />
                  <span data-slot="replied">{props.t("vxs.agents.messages.replied")}</span>
                </Show>
                <span data-slot="colon">:</span>
                <span>{row.text}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}
