// Memory: whether Vector learns, what waits for the user, what is in use and what was put away, for this repository or
// for the user. Entries are shown as plain text only.
import type { MemoryEntry, MemoryEvidence, VectorClient } from "@vectordevai/sdk/v2/client"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsMenuItem, VxsMenuSeparator } from "@vectordevai/ui/signature/recipes/menu"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { PRIVATE } from "@/components/settings-v2/memory"
import {
  approvable,
  cameFrom,
  editable,
  entryText,
  ERASE_SESSION,
  FACETS,
  facetOf,
  fileLabel,
  forgettable,
  holdLabel,
  kindLabel,
  learnedWhen,
  MEMORY_FILTERS,
  MEMORY_KINDS,
  originLabel,
  pinnable,
  rejectable,
  savedNotice,
  undoable,
  UNDONE,
  usage,
  type MemoryFacet,
  type MemoryFiles,
  type MemoryFilter,
} from "@/components/settings-v2/memory-model"
import { clearOutcomes } from "@/features/economics/economics-repository"
import { sessionHref } from "@/utils/session-route"
import { settingsShown } from "../../settings/facts"
import { SettingsSegmented, SettingsSwitch } from "../../settings/parts"
import { useBrain, type Brain } from "./brain"
import { days, memoryGroups, memorySource, shortDate, typographic } from "./format"
import { EraseRow, LearnAbout, MemoryFile, Transfer } from "./memory-tools"
import { Action, Caption, Choice, Confirm, Diamond, Editor, Gate, Glyph, More, OwnerRow, Tag } from "./parts"
import { createOnce, useHandOver, type Answer } from "./read"
import { ReviewMemory } from "./review-memory"

export type Scope = "repository" | "personal"
type NewKind = (typeof MEMORY_KINDS)[number]["value"]

/** How many of a group show before "Show more", as on the board. */
const SHOWN = { learned: 3, files: 3, archived: 2 }

export default function MemoryTab() {
  const brain = useBrain()
  const t = brain.t
  const view = brain.memory
  // Until the user picks one, it follows whether a repository is open.
  const scope = createMemo((): Scope => (brain.directory() ? (view.whose() ?? "repository") : "personal"))
  const [search, setSearch] = createSignal(view.query().trim())
  createEffect(() => {
    const words = view.query().trim()
    const timer = setTimeout(() => setSearch(words), 200)
    onCleanup(() => clearTimeout(timer))
  })
  const list = brain.read(
    (client) =>
      asked(
        search(),
        client.memory.list(
          { scope: scope(), filter: "all", ...(search() ? { query: search() } : {}) },
          { throwOnError: false },
        ),
      ),
    { question: scope },
  )
  // Whether what is shown answers the words now in the search field: only then can the page say that there is nothing.
  const answered = () => list.state() === "ready" && list.value?.asked === search()
  // What was found for other words does not stay under these when they cannot be looked up.
  const other = () => list.state() !== "ready" && list.value?.asked !== search()
  const entries = createMemo(() =>
    (other() ? [] : (list.value?.entries ?? [])).filter((entry) => entry.scope === scope() && entry.kind !== "skill"),
  )
  const waiting = createMemo(() =>
    entries().filter((entry) => entry.status === "proposed" || entry.status === "quarantined"),
  )
  const used = createMemo(() => memoryGroups(entries().filter((entry) => entry.status === "active")))
  const away = createMemo(() =>
    entries()
      .filter((entry) => entry.status === "archived" || entry.status === "superseded")
      .toSorted((a, b) => b.updatedAt - a.updatedAt),
  )
  const count = (value: MemoryFilter) => {
    const stats = list.value?.stats
    if (!stats || value === "all") return undefined
    if (value === "active") return stats.active
    return value === "review" ? stats.review : stats.archived
  }
  const inUse = () => view.filter() === "active" || view.filter() === "all"
  const nothing = () =>
    (view.filter() === "review" || waiting().length === 0) &&
    (!inUse() || used().pinned.length + used().learned.length + used().files.length === 0) &&
    ((view.filter() !== "archived" && view.filter() !== "all") || away().length === 0)
  const learning = () => brain.settings()?.learning ?? true

  return (
    <>
      <OwnerRow
        title={t("vxs.brain.memory.learn")}
        description={t(learning() ? "vxs.brain.memory.learn.on" : "vxs.brain.memory.learn.off")}
      >
        {(row) => (
          <SettingsSwitch
            {...row}
            checked={learning()}
            disabled={brain.settingsState() !== "ready"}
            onChange={(next) =>
              void brain.configure(
                { learning: next },
                t(next ? "vxs.brain.memory.learn.done" : "vxs.brain.memory.learn.off"),
              )
            }
          />
        )}
      </OwnerRow>
      <Show when={list.value?.held}>
        <p data-brain="warning">{t("vxs.brain.memory.untrusted")}</p>
      </Show>

      <div data-brain="tools">
        <SettingsSegmented<Scope>
          label={t("vxs.brain.memory.whose")}
          value={scope()}
          options={[
            ...(brain.directory() ? [{ value: "repository" as const, label: t("vxs.brain.memory.repository") }] : []),
            { value: "personal" as const, label: t("vxs.brain.memory.mine") },
          ]}
          onChange={view.setWhose}
        />
        <div data-brain="search">
          <span data-part="icon" aria-hidden="true">
            <VxsIcon name="search" size={14} />
          </span>
          <input
            data-brain="field"
            type="search"
            aria-label={t("vxs.brain.memory.search")}
            placeholder={t("vxs.brain.memory.search")}
            value={view.query()}
            onInput={(event) => view.setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              // The first Escape clears the search; only the next one closes Settings.
              if (event.key !== "Escape" || !view.query()) return
              event.preventDefault()
              view.setQuery("")
            }}
          />
        </div>
      </div>
      <div
        data-brain="filters"
        data-section="vxs.brain.section.memory"
        role="group"
        aria-label={t("vxs.brain.memory.show")}
      >
        <h2 data-brain="hidden" tabIndex={-1}>
          {t("vxs.brain.section.memory")}
        </h2>
        <For each={MEMORY_FILTERS}>
          {(item) => (
            <button
              type="button"
              data-brain="filter"
              data-filter={item.value}
              aria-pressed={view.filter() === item.value}
              onClick={() => view.setFilter(item.value)}
            >
              {item.label}
              <Show when={count(item.value) !== undefined}>
                <span>{count(item.value)}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <AddMemory scope={scope()} />

      <Gate state={list.state()} has={!!list.value} retry={list.retry}>
        <Show when={view.filter() === "review" || (waiting().length > 0 && view.filter() !== "archived")}>
          <h3 data-brain="caption">{t("vxs.brain.memory.review")}</h3>
          <Show
            when={waiting().length > 0}
            fallback={
              <Show when={answered()}>
                <p data-brain="quiet">{t(search() ? "vxs.brain.memory.none" : "vxs.brain.memory.review.none")}</p>
              </Show>
            }
          >
            <div data-brain="list" data-strong="">
              <For each={waiting()}>{(entry) => <WaitingRow entry={entry} files={list.value?.files} />}</For>
            </div>
          </Show>
        </Show>
        <Show when={inUse()}>
          <Group title={t("vxs.brain.memory.pinned")} entries={used().pinned} files={list.value?.files} />
          <Group
            title={t("vxs.brain.memory.learned")}
            entries={used().learned}
            files={list.value?.files}
            limit={search() ? undefined : SHOWN.learned}
          />
          <Group
            title={t("vxs.brain.memory.files")}
            entries={used().files}
            files={list.value?.files}
            limit={search() ? undefined : SHOWN.files}
          />
        </Show>
        <Show when={view.filter() === "archived" || view.filter() === "all"}>
          <Group
            title={t("vxs.brain.archived")}
            entries={away()}
            files={list.value?.files}
            limit={search() ? undefined : SHOWN.archived}
          />
        </Show>
        <Show when={nothing() && answered() && view.filter() !== "review"}>
          <p data-brain="quiet" data-first="" role="status">
            {t(
              search()
                ? "vxs.brain.memory.none"
                : view.filter() === "archived"
                  ? "vxs.brain.memory.archived.none"
                  : scope() === "repository"
                    ? "vxs.brain.memory.repository.none"
                    : "vxs.brain.memory.mine.none",
            )}
          </p>
        </Show>
      </Gate>

      <Show when={scope() === "repository" && inUse() && !search() && settingsShown("reviewMemory")}>
        <ReviewMemory />
      </Show>
      <Show when={scope() === "personal" && view.filter() !== "review"}>
        {/* What may be learned of the user: nothing of it is shown until it was read, as the row above says. */}
        <Show when={brain.settings()}>
          <LearnAbout />
        </Show>
        <MemoryFile path={list.value?.files?.memory} />
      </Show>
      <Transfer
        scope={scope()}
        onImported={() => {
          view.setFilter("review")
          view.setQuery("")
        }}
      />
      <EraseRow />
    </>
  )
}

/** A list with the words it was asked for. */
async function asked<T extends object>(query: string, reading: Promise<Answer<T>>) {
  const result = await reading
  return { ...result, data: result.data && { ...result.data, asked: query } }
}

function AddMemory(props: { scope: Scope }) {
  const brain = useBrain()
  const t = brain.t
  const [kind, setKind] = createSignal<NewKind>("lesson")
  const [text, setText] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const submit = async () => {
    const typed = text().trim()
    if (!typed || busy()) return
    setBusy(true)
    const saved = await brain.act(
      (client) =>
        client.memory.create({
          kind: props.scope === "personal" ? "preference" : kind(),
          text: typed,
          scope: props.scope,
        }),
      (entry) => (entry ? savedNotice(entry, typed) : t("vxs.brain.memory.saved")),
    )
    setBusy(false)
    // What the engine refused, such as a secret, stays in the box to change.
    if (saved) setText("")
  }
  return (
    <form
      data-brain="add"
      role="group"
      aria-label={t("vxs.brain.memory.add")}
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Show when={props.scope === "repository"}>
        <Choice<NewKind>
          look="field"
          width={112}
          menuWidth={180}
          label={t("vxs.brain.memory.kind")}
          value={kind()}
          options={MEMORY_KINDS}
          onChange={setKind}
        />
      </Show>
      <input
        data-brain="field"
        type="text"
        autocomplete="off"
        maxlength={1000}
        aria-label={t("vxs.brain.memory.new")}
        placeholder={t(props.scope === "repository" ? "vxs.brain.memory.new.repository" : "vxs.brain.memory.new.mine")}
        value={text()}
        onInput={(event) => setText(event.currentTarget.value)}
      />
      <Action type="submit" data-plus="" disabled={busy() || !text().trim()}>
        <Glyph name="plus" />
        {t("vxs.brain.memory.remember")}
      </Action>
    </form>
  )
}

function Group(props: { title: string; entries: readonly MemoryEntry[]; files?: MemoryFiles; limit?: number }) {
  const brain = useBrain()
  const [all, setAll] = createSignal(false)
  // A row with an open box stays when newer entries push it past the limit: an unfinished edit would go with it.
  const [opened, setOpened] = createStore<Record<string, boolean>>({})
  const shown = createMemo(() => {
    const limit = props.limit
    if (all() || !limit) return props.entries
    return props.entries.filter((entry, index) => index < limit || opened[entry.id])
  })
  const rest = () => props.entries.length - shown().length
  let host: HTMLDivElement | undefined
  return (
    <Show when={props.entries.length > 0}>
      <h3 data-brain="caption">{props.title}</h3>
      <div data-brain="list" ref={(element) => (host = element)}>
        <For each={shown()}>
          {(entry) => <EntryRow entry={entry} files={props.files} onOpen={(open) => setOpened(entry.id, open)} />}
        </For>
        <Show when={rest() > 0}>
          <button
            type="button"
            data-brain="show-more"
            onClick={() => {
              const first = shown().length
              setAll(true)
              // The button goes away, so the focus moves to the first row it showed.
              host?.querySelectorAll<HTMLElement>('[data-brain="more"]')[first]?.focus()
            }}
          >
            {brain.t("vxs.brain.showMore", { count: rest() })}
          </button>
        </Show>
      </div>
    </Show>
  )
}

/** What an entry came from, read once for each version of it. */
function useEvidence(entry: () => MemoryEntry) {
  const brain = useBrain()
  const [evidence, setEvidence] = createSignal<readonly MemoryEvidence[]>([])
  createEffect(
    on([() => entry().id, () => entry().updatedAt, brain.client], ([id, , client]) => {
      const current = { live: true }
      onCleanup(() => (current.live = false))
      if (entry().origin !== "agent") return
      void client?.memory.get({ memoryID: id }, { throwOnError: false }).then(
        (result) => {
          if (current.live) setEvidence(result.data?.evidence ?? [])
        },
        // Without it the row says who learned the entry, which the entry itself knows.
        () => undefined,
      )
    }),
  )
  return evidence
}

const SOURCE = {
  typed: "vxs.brain.memory.from.typed",
  session: "vxs.brain.memory.from.session",
  failing: "vxs.brain.memory.from.failing",
  passing: "vxs.brain.memory.from.passing",
} as const

function age(t: Brain["t"], at: number) {
  const count = days(at)
  if (Date.now() - at < 60_000) return t("vxs.brain.age.now")
  if (count === 0) return t("vxs.brain.age.today")
  if (count < 14) return t("vxs.brain.age.days", { count })
  return t("vxs.brain.age.weeks", { count: Math.floor(count / 7) })
}

function origin(t: Brain["t"], entry: MemoryEntry, evidence: readonly MemoryEvidence[], files?: MemoryFiles) {
  if (entry.origin === "user") return t("vxs.brain.memory.from.you")
  if (entry.origin === "import") return t("vxs.brain.memory.from.import")
  const source = memorySource(entry, evidence)
  return source ? t(SOURCE[source]) : typographic(originLabel(entry, files))
}

function metaLine(t: Brain["t"], entry: MemoryEntry, evidence: readonly MemoryEvidence[], files?: MemoryFiles) {
  if (entry.status === "superseded")
    return t("vxs.brain.memory.archived.replaced", { date: shortDate(entry.updatedAt) })
  if (entry.status === "archived") return t("vxs.brain.memory.archived.on", { date: shortDate(entry.updatedAt) })
  const from = origin(t, entry, evidence, files)
  if (entry.pinned) return t("vxs.brain.memory.pinned.meta", { from: from.charAt(0).toLowerCase() + from.slice(1) })
  if (entry.origin === "file") return from
  return `${from} · ${age(t, entry.createdAt)}`
}

/** What a row's text does not say: who kept it, what it is about, and how often it was used. */
function more(t: Brain["t"], entry: MemoryEntry) {
  return [
    learnedWhen(entry),
    ...(entry.paths.length > 0 && entry.kind !== "rule"
      ? [t("vxs.brain.memory.about", { paths: entry.paths.slice(0, 3).join(", ") })]
      : []),
    ...(entry.kind === "review" ? [t("vxs.brain.memory.reviews.only")] : []),
    usage(entry),
  ].join(" · ")
}

function useEntry(entry: () => MemoryEntry) {
  const brain = useBrain()
  const once = createOnce(brain.settled)
  return {
    update: (change: Omit<Parameters<VectorClient["memory"]["update"]>[0], "memoryID">, done: string) =>
      once(() => brain.act((client) => client.memory.update({ ...change, memoryID: entry().id }), done)),
    forget: () =>
      once(() => brain.act((client) => client.memory.remove({ memoryID: entry().id }), brain.t("vxs.brain.forgotten"))),
  }
}

function Marks(props: { entry: MemoryEntry }) {
  const t = useBrain().t
  return (
    <>
      <Show when={props.entry.origin === "user"}>
        <Tag>{kindLabel(props.entry.kind)}</Tag>
      </Show>
      <Show when={props.entry.private}>
        <Tag title={PRIVATE}>{t("vxs.brain.private")}</Tag>
      </Show>
      <Show when={props.entry.stale}>
        <Tag dot="needs">{t("vxs.brain.memory.stale")}</Tag>
      </Show>
    </>
  )
}

function WaitingRow(props: { entry: MemoryEntry; files?: MemoryFiles }) {
  const brain = useBrain()
  const t = brain.t
  const act = useEntry(() => props.entry)
  const evidence = useEvidence(() => props.entry)
  const [open, setOpen] = createSignal<Box>()
  const close = () => setOpen(undefined)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  // Why it waits matters when it came from outside; "Vector offered to keep it" is what every row here says already.
  const why = () => (props.entry.hold && props.entry.hold !== "suggested" ? holdLabel(props.entry.hold) : undefined)
  return (
    <article
      ref={(element) => (root = element)}
      data-brain="item"
      data-entry={props.entry.id}
      aria-label={entryText(props.entry)}
    >
      <div data-brain="row" data-waiting="">
        <Diamond />
        <div data-part="text">
          <div data-part="line">
            <Marks entry={props.entry} />
            <span data-part="title" title={more(t, props.entry)}>
              {entryText(props.entry)}
            </span>
          </div>
          <div data-part="meta" title={typographic(holdLabel(props.entry.hold, props.entry.origin))}>
            {metaLine(t, props.entry, evidence(), props.files)}
          </div>
          <Show when={why()}>{(text) => <div data-part="meta">{typographic(text())}</div>}</Show>
        </div>
        <More label={t("vxs.brain.memory.more")} title={t("vxs.brain.memory.more.waiting")}>
          <VxsMenuItem onSelect={() => setOpen("details")}>{t("vxs.brain.memory.details")}</VxsMenuItem>
          <Show when={forgettable(props.entry)}>
            <VxsMenuSeparator />
            <VxsMenuItem danger onSelect={() => setOpen("forget")}>
              {t("vxs.brain.forget.open")}
            </VxsMenuItem>
          </Show>
        </More>
        <Show when={editable(props.entry)}>
          <Action kind="ghost" onClick={() => setOpen("edit")}>
            {t("vxs.brain.edit")}
          </Action>
        </Show>
        <Show when={rejectable(props.entry)}>
          <Action kind="ghost" onClick={() => void act.update({ action: "reject" }, t("vxs.brain.memory.rejected"))}>
            {t("vxs.brain.reject")}
          </Action>
        </Show>
        <Show
          when={approvable(props.entry)}
          fallback={
            <span data-part="meta">
              {t("vxs.brain.memory.change", {
                file: props.entry.source
                  ? fileLabel(props.entry.source.file, props.files, brain.directory())
                  : t("vxs.brain.memory.itsFile"),
              })}
            </span>
          }
        >
          <Action onClick={() => void act.update({ action: "approve" }, t("vxs.brain.memory.approved"))}>
            {t("vxs.brain.approve")}
          </Action>
        </Show>
      </div>
      <Opened entry={props.entry} evidence={evidence()} files={props.files} open={open()} onClose={close} />
    </article>
  )
}

function EntryRow(props: { entry: MemoryEntry; files?: MemoryFiles; onOpen: (open: boolean) => void }) {
  const brain = useBrain()
  const t = brain.t
  const act = useEntry(() => props.entry)
  const evidence = useEvidence(() => props.entry)
  const [open, setOpen] = createSignal<Box>()
  createEffect(() => props.onOpen(!!open()))
  const close = () => setOpen(undefined)
  let root: HTMLElement | undefined
  useHandOver(() => root)
  const active = () => props.entry.status === "active"
  return (
    <article
      ref={(element) => (root = element)}
      data-brain="item"
      data-entry={props.entry.id}
      aria-label={entryText(props.entry)}
    >
      <div data-brain="row">
        <div data-part="text">
          <div data-part="line">
            <Marks entry={props.entry} />
            <span data-part="title" data-away={active() ? undefined : ""} title={more(t, props.entry)}>
              {entryText(props.entry)}
            </span>
          </div>
          <div data-part="meta">{metaLine(t, props.entry, evidence(), props.files)}</div>
        </div>
        <More label={t("vxs.brain.memory.more")} title={t("vxs.brain.memory.more.title")}>
          <Show when={pinnable(props.entry)}>
            <VxsMenuItem
              onSelect={() =>
                void act.update(
                  { pinned: !props.entry.pinned },
                  t(props.entry.pinned ? "vxs.brain.memory.unpinned" : "vxs.brain.memory.pinned.done"),
                )
              }
            >
              {t(props.entry.pinned ? "vxs.brain.unpin" : "vxs.brain.pin")}
            </VxsMenuItem>
          </Show>
          <Show when={editable(props.entry)}>
            <VxsMenuItem onSelect={() => setOpen("edit")}>{t("vxs.brain.edit")}</VxsMenuItem>
          </Show>
          <VxsMenuItem onSelect={() => setOpen("details")}>{t("vxs.brain.memory.details")}</VxsMenuItem>
          <Show when={undoable(props.entry)}>
            <VxsMenuItem onSelect={() => void act.update({ action: "undo" }, UNDONE)}>
              {t("vxs.brain.memory.undo")}
            </VxsMenuItem>
          </Show>
          <Show when={editable(props.entry) && active()}>
            <VxsMenuItem onSelect={() => void act.update({ action: "archive" }, t("vxs.brain.archived.done"))}>
              {t("vxs.brain.archive")}
            </VxsMenuItem>
          </Show>
          <Show when={editable(props.entry) && !active()}>
            <VxsMenuItem onSelect={() => void act.update({ action: "restore" }, t("vxs.brain.restored"))}>
              {t("vxs.brain.restore")}
            </VxsMenuItem>
          </Show>
          <Show when={forgettable(props.entry)}>
            <VxsMenuSeparator />
            <VxsMenuItem danger onSelect={() => setOpen("forget")}>
              {t("vxs.brain.forget.open")}
            </VxsMenuItem>
          </Show>
        </More>
      </div>
      <Opened entry={props.entry} evidence={evidence()} files={props.files} open={open()} onClose={close} />
    </article>
  )
}

type Box = "edit" | "forget" | "details"

/** The box a row's buttons and menu open under it. */
function Opened(props: {
  entry: MemoryEntry
  evidence: readonly MemoryEvidence[]
  files?: MemoryFiles
  open?: Box
  onClose: () => void
}) {
  const t = useBrain().t
  const act = useEntry(() => props.entry)
  return (
    <Switch>
      <Match when={props.open === "edit"}>
        <div data-brain="under">
          <Editor
            label={t("vxs.brain.memory.edit")}
            value={props.entry.text}
            max={1000}
            onSave={(text) => act.update({ text }, t("vxs.brain.memory.edited"))}
            onClose={props.onClose}
          />
        </div>
      </Match>
      <Match when={props.open === "forget"}>
        <div data-brain="under">
          <Confirm
            label={t("vxs.brain.memory.forget.label")}
            confirm={t("vxs.brain.forget")}
            onConfirm={async () => {
              if (await act.forget()) props.onClose()
            }}
            onCancel={props.onClose}
          >
            {t("vxs.brain.memory.forget.question")}
          </Confirm>
        </div>
      </Match>
      <Match when={props.open === "details"}>
        <Details entry={props.entry} evidence={props.evidence} files={props.files} onClose={props.onClose} />
      </Match>
    </Switch>
  )
}

/** Where an entry came from: the user's words, the session, the files it is about, and what kind of thing it is. */
function Details(props: {
  entry: MemoryEntry
  evidence: readonly MemoryEvidence[]
  files?: MemoryFiles
  onClose: () => void
}) {
  const brain = useBrain()
  const t = brain.t
  const act = useEntry(() => props.entry)
  const from = createMemo(() => cameFrom(props.entry, props.evidence))
  const [erasing, setErasing] = createSignal(false)
  return (
    <div data-brain="under" role="group" aria-label={t("vxs.brain.memory.details")}>
      <Show when={from().quote}>{(quote) => <p>{t("vxs.brain.memory.quote", { quote: quote() })}</p>}</Show>
      <p>
        {kindLabel(props.entry.kind)} · {typographic(originLabel(props.entry, props.files))} · {more(t, props.entry)}
      </p>
      <Show when={!editable(props.entry)}>
        <p>
          {t("vxs.brain.memory.change", {
            file: props.entry.source
              ? fileLabel(props.entry.source.file, props.files, brain.directory())
              : t("vxs.brain.memory.itsFile"),
          })}
        </p>
      </Show>
      <Show
        when={props.entry.scope === "personal" && (props.entry.kind === "preference" || props.entry.kind === "term")}
      >
        <div data-part="facet">
          <Choice<MemoryFacet>
            look="field"
            width={148}
            menuWidth={200}
            label={t("vxs.brain.memory.facet")}
            value={facetOf(props.entry) ?? "style"}
            options={FACETS.map((item) => ({ value: item.value, label: item.label }))}
            onChange={(facet) =>
              void act.update(
                { facet },
                t("vxs.brain.memory.facet.done", {
                  facet: FACETS.find((item) => item.value === facet)?.label ?? facet,
                }),
              )
            }
          />
        </div>
      </Show>
      <Show
        when={erasing() ? from().sessionID : undefined}
        fallback={
          <div data-brain="buttons">
            <Show when={from().sessionID}>
              {(sessionID) => (
                <>
                  <Action onClick={() => brain.ctx.navigate(sessionHref(brain.server.key, sessionID()))}>
                    {t("vxs.brain.memory.session")}
                  </Action>
                  <Show when={props.entry.origin === "agent"}>
                    <Action kind="remove" onClick={() => setErasing(true)}>
                      {ERASE_SESSION.there}…
                    </Action>
                  </Show>
                </>
              )}
            </Show>
            <Action
              kind="ghost"
              data-focus=""
              ref={(element: HTMLButtonElement) => queueMicrotask(() => element.focus())}
              onClick={props.onClose}
            >
              {t("vxs.brain.close")}
            </Action>
          </div>
        }
      >
        {(sessionID) => (
          <Confirm
            label={ERASE_SESSION.there}
            confirm={t("vxs.brain.erase")}
            onConfirm={async () => {
              // Another session may have taught it too: then the entry stays, and the question is answered.
              if (await eraseSession(brain, sessionID())) setErasing(false)
            }}
            onCancel={() => setErasing(false)}
          >
            {ERASE_SESSION.confirm}
          </Confirm>
        )}
      </Show>
    </div>
  )
}

/** Erases what only this session taught Vector, and the app's model recommendation that came with it. */
export function eraseSession(brain: Brain, sessionID: string) {
  const directory = brain.directory()
  return brain.act(
    async (client) => {
      const result = await client.memory.eraseSession({ sessionID })
      if (!result.error && directory) await clearOutcomes(directory, { sessionID })
      return result
    },
    (count) => ERASE_SESSION.done(count ?? 0),
    true,
  )
}
