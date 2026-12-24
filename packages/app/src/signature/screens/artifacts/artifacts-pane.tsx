import type { Artifact } from "@vectordevai/schema/artifact"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialog, VxsDialogBody, VxsDialogFooter, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsTextField } from "@vectordevai/ui/signature/recipes/text-field"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { ESCAPE_FIRST } from "../../frame/covers"
import type { PanelContext } from "../../registry/context"
import { ArtifactFeeds } from "./artifact-feeds"
import { ArtifactGlyph, Chevron } from "./artifact-glyph"
import { ArtifactPreview } from "./artifact-preview"
import { ArtifactRow } from "./artifact-row"
import { groupItems, KINDS, matches, step, timeLabel, type Scope, type TypeFilter } from "./artifacts-model"
import { clearRequestedArtifact, requestedArtifact } from "./open"
import { useArtifactSource, type ArtifactSource } from "./use-artifact-source"
import { useOtherFolders } from "./use-artifacts"

const TYPES = ["all", ...KINDS] as const
/** From this width the full screen draws the list and the preview side by side. */
const SPLIT = 840
const SCOPES = ["session", "project"] as const satisfies readonly Scope[]

/** What each session was showing, so another pane's tab and back does not lose the place. */
type View = { id?: string; open: boolean; from?: "card" }
const [views, setViews] = createStore<Record<string, View>>({})

// Esc in the preview goes back to the list. The side panel closes on Esc from a capture listener of its own, so this
// one has to be there first: it is added when the file loads, and does nothing until a pane sets `back`.
const escape: { back?: () => boolean } = {}
globalThis.window?.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || !escape.back) return
    if (document.querySelector(ESCAPE_FIRST)) return
    const target = event.target
    if (target !== document.body && !(target instanceof Element && target.closest('[data-vxs-screen="artifacts"]')))
      return
    if (escape.back()) event.preventDefault()
  },
  { capture: true },
)

type Toast = { text: string; failed?: boolean }

export function createToast() {
  const [toast, setToast] = createSignal<Toast>()
  createEffect(
    on(toast, (value) => {
      if (!value) return
      const timer = setTimeout(() => setToast(undefined), 2_600)
      onCleanup(() => clearTimeout(timer))
    }),
  )
  return { current: toast, notify: (text: string, failed?: boolean) => void setToast({ text, failed }) }
}

/** The pane beside the chat. */
export function ArtifactsPane(props: { ctx: PanelContext }) {
  const toast = createToast()
  const source = useArtifactSource({ ctx: props.ctx, notify: toast.notify })
  const others = useOtherFolders()
  const [sources, setSources] = createSignal<readonly ArtifactSource[]>([])
  // Only the owner may list what other sessions made.
  const folders = () => (source.artifacts.access() === "owner" ? others() : [])
  return (
    <>
      <ArtifactFeeds
        ctx={props.ctx}
        notify={toast.notify}
        folders={folders().map((directory) => ({ directory, root: "", project: "" }))}
        onChange={setSources}
      />
      <ArtifactsView ctx={props.ctx} sources={[source, ...sources()]} toast={toast} />
    </>
  )
}

/**
 * The list and the preview. `place` is the full screen (artifacts-place.tsx): no session around it, the project chip
 * in the toolbar where the pane has its scope, and the preview beside the list when there is room.
 */
export function ArtifactsView(props: {
  ctx: PanelContext
  sources: readonly ArtifactSource[]
  toast: ReturnType<typeof createToast>
  place?: { chip: JSX.Element }
}) {
  const t = props.ctx.t
  const language = useLanguage()
  let root: HTMLDivElement | undefined

  const sessionID = () => props.ctx.session?.id ?? ""
  const viewID = () => (props.place ? "place" : sessionID())
  const view = (): View => views[viewID()] ?? { open: false }

  // The pane's first source is its session's folder. An id holds its session, part or run, so ids do not meet.
  const asked = (scope: Scope) => (scope === "session" ? props.sources.slice(0, 1) : props.sources)
  const items = (scope: Scope) => asked(scope).flatMap((source) => source.artifacts.items(scope))
  const owners = createMemo(
    () =>
      new Map(
        props.sources.flatMap((source) => source.artifacts.items("project").map((item) => [item.id, source] as const)),
      ),
  )
  const owner = (item: Artifact.Info) => owners().get(item.id)
  const title = (item: Artifact.Info) => owner(item)?.title(item) ?? item.title
  const sessionTitle = (item: Artifact.Info) => owner(item)?.artifacts.sessionTitle(item.sessionID) ?? ""
  const [placeType, setPlaceType] = createSignal<TypeFilter>("all")
  const scope = (): Scope => (props.place ? "project" : (props.sources[0]?.artifacts.scope() ?? "session"))
  const type = () => (props.place ? placeType() : (props.sources[0]?.artifacts.type() ?? "all"))
  const setType = (value: TypeFilter) => {
    if (props.place) setPlaceType(value)
    if (!props.place) props.sources[0]?.artifacts.setType(value)
  }
  const access = () => {
    const all = props.sources.map((source) => source.artifacts.access())
    return all.every((item) => item === all[0]) ? all[0] : "owner"
  }
  const state = () => {
    const all = asked(scope()).map((source) => source.artifacts.state())
    return all.includes("loading") ? "loading" : all.includes("partial") ? "partial" : "ready"
  }
  const failed = () => asked(scope()).filter((source) => source.artifacts.state() === "partial")

  const [text, setText] = createSignal("")
  const [searching, setSearching] = createSignal(false)
  const [closed, setClosed] = createStore<Record<string, boolean>>({})
  const [asking, setAsking] = createSignal<{
    type: "rename" | "delete" | "forget"
    item: Artifact.Info
    source: ArtifactSource
  }>()

  const time = (at: number) => timeLabel(at, Date.now(), language.intl(), t("vxs.artifacts.time.yesterday"))
  const inScope = createMemo(() => items(scope()))
  const shown = createMemo(() =>
    inScope().filter((item) => matches(item, title(item), sessionTitle(item), { type: type(), text: text() })),
  )
  // Each repository's sessions, its worktrees' among them; the repository with the newest work first.
  const rootOf = (item: Artifact.Info) => (props.place && owner(item)?.root) || ""
  const arrange = (list: readonly Artifact.Info[]) =>
    [...Map.groupBy(list, rootOf)]
      .map(([root, own]) => {
        const titles = new Map(own.map((item) => [item.sessionID, sessionTitle(item)]))
        return { root, groups: groupItems(own, (id) => titles.get(id) ?? "") }
      })
      .toSorted((a, b) => (b.groups[0]?.updated ?? 0) - (a.groups[0]?.updated ?? 0))
  const sections = createMemo(() => arrange(shown()))
  const flat = (list: ReturnType<typeof arrange>) =>
    list.flatMap((section) => section.groups.flatMap((group) => group.items))
  const nothing = () => items("project").length === 0
  const guest = () => access() === "guest"

  // The pager walks the list as it is filtered; an artifact outside it (opened from the chat) walks everything.
  const walk = createMemo(() => {
    const id = view().id
    const filtered = flat(sections())
    if (filtered.some((item) => item.id === id)) return filtered
    return flat(arrange(items("project")))
  })
  // Side by side there is always something to look at: the first row until one is picked.
  const [split, setSplit] = createSignal(false)
  const [first, setFirst] = createSignal<string>()
  const at = () => {
    const found = walk().findIndex((item) => item.id === view().id)
    if (found >= 0 || !split()) return found
    return Math.max(
      walk().findIndex((item) => item.id === first()),
      0,
    )
  }
  // It stays that row when another project's newer work arrives above it.
  createEffect(() => setFirst(split() ? walk()[at()]?.id : undefined))
  const current = () => (view().open || split() ? walk()[at()] : undefined)

  const row = (id: string) =>
    [...(root?.querySelectorAll<HTMLElement>("[data-artifact]") ?? [])].find((item) => item.dataset.artifact === id)
  const open = (id: string) => {
    setViews(viewID(), { id, open: true, from: undefined })
    root?.querySelector<HTMLElement>('[data-part="back"]')?.focus()
  }
  const part = (name: string) => root?.querySelector<HTMLElement>(`[data-part="${name}"]`)
  // After a dialog or a menu has put the focus back where it came from, which may be gone by then.
  const later = (find: () => HTMLElement | null | undefined) => setTimeout(() => setTimeout(() => find()?.focus()))
  const back = () => {
    const id = view().id
    if (!current() || split()) return false
    setViews(viewID(), { open: false, from: undefined })
    // Its session may be folded away.
    const session = items("project").find((item) => item.id === id)?.sessionID
    if (session) setClosed(session, false)
    if (id) row(id)?.focus()
    return true
  }
  onMount(() => {
    if (props.place && root) {
      const size = new ResizeObserver(([entry]) => entry && setSplit(entry.contentRect.width >= SPLIT))
      size.observe(root)
      onCleanup(() => size.disconnect())
    }
    escape.back = back
    onCleanup(() => {
      if (escape.back === back) escape.back = undefined
      // A report opened from its card has no way back to the list, so the next visit starts at the list.
      if (view().from === "card") setViews(viewID(), { open: false, from: undefined })
    })
  })

  // Something in the chat asked for one artifact. It may still be on its way in the engine's list.
  createEffect(() => {
    const request = requestedArtifact()
    const source = props.sources[0]
    if (props.place || !source || !request || !source.artifacts.ready()) return
    if (request.sessionID && request.sessionID !== sessionID()) return
    if (request.then && !source.actions.ready()) return
    source.artifacts.show(request.id)
    const found = source.artifacts.items("project").find((item) => item.id === request.id)
    if (!found && source.artifacts.state() === "loading") return
    if (found) setViews(viewID(), { id: request.id, open: true, from: request.from })
    clearRequestedArtifact()
    // The keyboard goes with it, so Esc and Tab work on what has just opened.
    if (found && !request.then) later(() => part("back") ?? part("body"))
    if (!found || !request.then) return
    const then = {
      open: () => source.actions.open(found),
      chat: () => source.actions.addToChat(found),
      sources: () => source.actions.sources(found, request.cited),
    }[request.then]
    // Opening the pane is still under way when its list was there already, and moving on inside that never settles.
    setTimeout(then)
  })

  const toggleSearch = () => {
    const next = !searching()
    setSearching(next)
    setText("")
    if (next) root?.querySelector<HTMLInputElement>('[data-part="toolbar"] input')?.focus()
  }

  // By id, so a row keeps its picture and its focus while the session streams and the items are made anew.
  const rows = (items: () => readonly Artifact.Info[]) => {
    const known = createMemo(() => new Map(items().map((item) => [item.id, item])))
    return (
      <div data-part="rows">
        <For each={[...known().keys()]}>
          {(id) => (
            <Show when={known().get(id)}>
              {(item) => (
                <Show when={owner(item())} keyed>
                  {(source) => (
                    <ArtifactRow
                      t={t}
                      item={item()}
                      title={title(item())}
                      time={time(item().updated)}
                      selected={(split() ? current()?.id : view().id) === id}
                      loader={source.loader}
                      onOpen={() => open(id)}
                      onCopy={guest() ? undefined : () => source.actions.copy(item())}
                      onDownload={() => source.actions.download(item())}
                    />
                  )}
                </Show>
              )}
            </Show>
          )}
        </For>
      </div>
    )
  }
  const empty = () => (
    <div data-part="empty">
      <span aria-hidden="true">
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M6.25 2.5H17.5V13.75H6.25Z M2.5 6.25V17.5H13.75" />
        </svg>
      </span>
      <div data-part="title">{t("vxs.artifacts.empty")}</div>
      <div data-part="line">{t("vxs.artifacts.empty.detail")}</div>
    </div>
  )

  // A place has no session to fall back on when the project's list is not for this window.
  const closedTo = () => {
    if (!props.place) return undefined
    if (guest()) return t("vxs.artifacts.place.guest")
    return access() === "missing" ? t("vxs.artifacts.place.missing") : undefined
  }

  const list = () => (
    <Show
      when={!closedTo()}
      fallback={
        <div data-part="note">
          <p>{closedTo()}</p>
        </div>
      }
    >
      <Show when={props.place || !nothing() || state() !== "ready"} fallback={empty()}>
        <div data-part="toolbar">
          {props.place?.chip}
          <Show when={!props.place && access() !== "guest" && access() !== "missing"}>
            <div role="group" aria-label={t("vxs.artifacts.scope")} data-part="scope">
              <For each={SCOPES}>
                {(value) => (
                  <button
                    type="button"
                    aria-pressed={scope() === value}
                    onClick={() => props.sources[0]?.artifacts.setScope(value)}
                  >
                    {t(`vxs.artifacts.scope.${value}`)}
                  </button>
                )}
              </For>
            </div>
          </Show>
          <VxsMenu placement="bottom-start">
            <VxsMenuTrigger
              as="button"
              type="button"
              data-part="type"
              aria-label={t("vxs.artifacts.type.label", { type: t(`vxs.artifacts.type.${type()}`) })}
            >
              {t(`vxs.artifacts.type.${type()}`)}
              <span aria-hidden="true">
                <Chevron />
              </span>
            </VxsMenuTrigger>
            <VxsMenuContent width={200} label={t("vxs.artifacts.type.menu")}>
              <VxsMenuRadioGroup
                value={type()}
                onChange={(value) => setType(TYPES.find((type) => type === value) ?? "all")}
              >
                <For each={TYPES}>
                  {(type: TypeFilter) => (
                    <VxsMenuRadioItem
                      value={type}
                      meta={String(inScope().filter((item) => type === "all" || item.kind === type).length)}
                    >
                      {t(`vxs.artifacts.type.${type}`)}
                    </VxsMenuRadioItem>
                  )}
                </For>
              </VxsMenuRadioGroup>
            </VxsMenuContent>
          </VxsMenu>
          <span data-part="space" />
          <Show when={searching()}>
            <input
              type="text"
              aria-label={t("vxs.artifacts.filter")}
              placeholder={t("vxs.artifacts.filter")}
              value={text()}
              spellcheck={false}
              onInput={(event) => setText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.isComposing) return
                event.preventDefault()
                if (text()) {
                  setText("")
                  return
                }
                toggleSearch()
                root?.querySelector<HTMLElement>('[data-part="search"]')?.focus()
              }}
            />
          </Show>
          <VxsIconButton
            data-part="search"
            label={t(searching() ? "vxs.artifacts.filter.close" : "vxs.artifacts.filter")}
            title={t(searching() ? "vxs.artifacts.filter.close" : "vxs.artifacts.filter")}
            aria-pressed={searching()}
            onClick={toggleSearch}
          >
            <ArtifactGlyph name="search" />
          </VxsIconButton>
        </div>
        <div data-part="list">
          <Show when={state() === "partial"}>
            <div data-part="partial" role="status">
              <span>{t(props.place ? "vxs.artifacts.place.failed" : "vxs.artifacts.partial")}</span>
              <VxsButton kind="ghost" size={24} onClick={() => failed().forEach((source) => source.artifacts.retry())}>
                {t("vxs.artifacts.retry")}
              </VxsButton>
            </div>
          </Show>
          <For each={sections().map((section) => section.root)}>
            {(root) => {
              const groups = () => sections().find((section) => section.root === root)?.groups ?? []
              return (
                <Show when={scope() === "project"} fallback={rows(() => groups().flatMap((group) => group.items))}>
                  <Show when={props.place && new Set(props.sources.map((source) => source.root)).size > 1}>
                    <h2 data-part="project">{props.sources.find((source) => source.root === root)?.project}</h2>
                  </Show>
                  <For each={groups().map((group) => group.session.id)}>
                    {(id) => {
                      const group = () => groups().find((item) => item.session.id === id)
                      return (
                        <>
                          <button
                            type="button"
                            data-part="group"
                            aria-expanded={!closed[id]}
                            onClick={() => setClosed(id, (value) => !value)}
                          >
                            <span data-part="turn" aria-hidden="true">
                              <Chevron />
                            </span>
                            <span data-part="name">{group()?.session.title}</span>
                            <Show when={id === sessionID()}>
                              <span data-part="tag">{t("vxs.artifacts.scope.session")}</span>
                            </Show>
                            <span data-part="space" />
                            <span data-part="time">{time(group()?.updated ?? 0)}</span>
                          </button>
                          <Show when={!closed[id]}>{rows(() => group()?.items ?? [])}</Show>
                        </>
                      )
                    }}
                  </For>
                </Show>
              )
            }}
          </For>
          <Show when={state() === "loading"}>
            <div data-part="skeleton" role="status" aria-label={t("vxs.artifacts.loading")}>
              <For each={[0, 1, 2]}>
                {() => (
                  <div>
                    <i />
                    <b />
                  </div>
                )}
              </For>
            </div>
          </Show>
          <Show when={shown().length === 0 && state() !== "loading"}>
            <Show
              when={inScope().length > 0}
              fallback={<Show when={!nothing() || (props.place && state() === "ready")}>{empty()}</Show>}
            >
              <div data-part="none">
                <div>{t("vxs.artifacts.filter.none")}</div>
                <VxsButton
                  kind="ghost"
                  size={24}
                  onClick={() => {
                    setType("all")
                    setText("")
                    setSearching(false)
                    later(() => part("search"))
                  }}
                >
                  {t("vxs.artifacts.filter.clear")}
                </VxsButton>
              </div>
            </Show>
          </Show>
        </div>
      </Show>
    </Show>
  )
  const shownIn = () => {
    const item = current()
    return item && owner(item)
  }
  const preview = () => (
    <Show when={shownIn()} keyed>
      {(source) => (
        <Show when={current()}>
          {(item) => (
            <ArtifactPreview
              t={t}
              directory={source.directory}
              item={item()}
              title={title(item())}
              session={sessionTitle(item())}
              time={time(item().updated)}
              position={{ at: at() + 1, of: walk().length }}
              card={view().from === "card"}
              beside={split()}
              guest={guest()}
              loader={source.loader}
              actions={source.actions}
              onBack={back}
              onStep={(by) => {
                const next = walk()[step(at(), walk().length, by)]
                if (next) setViews(viewID(), { id: next.id, open: true })
              }}
              onRename={() => setAsking({ type: "rename", item: item(), source })}
              onDelete={() => setAsking({ type: "delete", item: item(), source })}
              onForget={() => setAsking({ type: "forget", item: item(), source })}
            />
          )}
        </Show>
      )}
    </Show>
  )

  return (
    <div data-vxs-screen="artifacts" data-place={props.place ? "" : undefined} ref={root}>
      <Show
        when={split() && (!nothing() || state() !== "ready") && !closedTo()}
        fallback={
          <Show when={current()} fallback={list()}>
            {preview()}
          </Show>
        }
      >
        <div data-part="side">{list()}</div>
        <div data-part="stage">{preview()}</div>
      </Show>
      <Show when={props.toast.current()}>
        {(value) => (
          <div data-part="toast" role="status">
            <Show when={!value().failed}>
              <span aria-hidden="true">
                <ArtifactGlyph name="check" size={12} stroke={2} />
              </span>
            </Show>
            {value().text}
          </div>
        )}
      </Show>
      <Show when={asking()}>
        {(ask) => (
          <Ask
            t={t}
            type={ask().type}
            title={title(ask().item)}
            onClose={() => {
              setAsking(undefined)
              later(() => part("more"))
            }}
            onDone={(name) => {
              const item = ask().item
              const source = ask().source
              setAsking(undefined)
              if (name !== undefined) {
                source.artifacts.rename(item.id, name)
                later(() => part("more"))
                return
              }
              const asked = viewID()
              const gone = () => {
                const place = walk().findIndex((entry) => entry.id === item.id)
                const next = walk()[place + 1] ?? walk()[place - 1]
                // Forgetting takes a moment. Whoever looks at something else by then keeps what they look at.
                const here = viewID() === asked && current()?.id === item.id
                const line = row(item.id)?.closest('[data-part="row"]')
                const focus = document.activeElement
                // The preview goes too, but someone who types in the chat by then keeps the focus there.
                const lost = here && (!focus || focus === document.body || root?.contains(focus))
                const focused = line?.contains(focus)
                source.artifacts.hide(item.id)
                // Side by side the next row is also what the preview goes on with.
                if (here) setViews(asked, { id: split() ? next?.id : undefined, open: false, from: undefined })
                if (lost || focused) later(() => (next && row(next.id)) ?? part("search"))
              }
              if (item.source.type !== "report") {
                gone()
                return
              }
              void source.actions.forget(item.source.runID).then((done) => {
                if (done) gone()
              })
            }}
          />
        )}
      </Show>
    </div>
  )
}

/** Rename, Delete and Forget: one small dialog. `onDone` carries the new title for Rename only. */
function Ask(props: {
  t: PanelContext["t"]
  type: "rename" | "delete" | "forget"
  title: string
  onClose(): void
  onDone(title?: string): void
}) {
  const [name, setName] = createSignal(props.title)
  // The dialog gives the focus to its first button, one turn after it opens. A new name is what this one is open for.
  onMount(() => {
    if (props.type !== "rename") return
    setTimeout(() =>
      setTimeout(() => {
        const field = document.querySelector<HTMLInputElement>(".vxs-artifacts-dialog input")
        field?.focus()
        field?.select()
      }),
    )
  })
  const words = () =>
    ({
      rename: {
        title: props.t("vxs.artifacts.rename.title"),
        detail: props.t("vxs.artifacts.rename.detail"),
        no: props.t("vxs.artifacts.cancel"),
        yes: props.t("vxs.artifacts.rename.save"),
      },
      delete: {
        title: props.t("vxs.artifacts.delete.title"),
        detail: props.t("vxs.artifacts.delete.detail", { title: props.title }),
        no: props.t("vxs.artifacts.cancel"),
        yes: props.t("vxs.artifacts.delete.confirm"),
      },
      forget: {
        title: props.t("vxs.artifacts.report.forget.title"),
        detail: props.t("vxs.artifacts.report.forget.detail"),
        no: props.t("vxs.artifacts.report.forget.keep"),
        yes: props.t("vxs.artifacts.report.forget.confirm"),
      },
    })[props.type]
  return (
    <VxsDialog
      width={420}
      class="vxs-artifacts-dialog"
      open
      onOpenChange={(open) => {
        if (!open) props.onClose()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (props.type !== "rename") {
            props.onDone()
            return
          }
          if (name().trim()) props.onDone(name().trim())
        }}
      >
        <VxsDialogHeader
          title={words().title}
          description={words().detail}
          closeLabel={props.t("vxs.artifacts.close")}
        />
        <Show when={props.type === "rename"}>
          <VxsDialogBody>
            <VxsTextField
              aria-label={props.t("vxs.artifacts.rename.label")}
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </VxsDialogBody>
        </Show>
        <VxsDialogFooter>
          <VxsButton kind="ghost" onClick={props.onClose}>
            {words().no}
          </VxsButton>
          <VxsButton
            kind={props.type === "rename" ? "primary" : "danger"}
            type="submit"
            disabled={props.type === "rename" && !name().trim()}
          >
            {words().yes}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </VxsDialog>
  )
}
