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
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show, untrack, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import type { PanelContext } from "../../registry/context"
import { createBodyLoader } from "./artifact-body"
import { ArtifactGlyph, Chevron } from "./artifact-glyph"
import { ArtifactPreview } from "./artifact-preview"
import { ArtifactRow } from "./artifact-row"
import { groupItems, KINDS, matches, step, timeLabel, titleOf, type Scope, type TypeFilter } from "./artifacts-model"
import { clearRequestedArtifact, requestedArtifact } from "./open"
import { useArtifactActions, useSessionTarget } from "./use-artifact-actions"
import { useArtifacts } from "./use-artifacts"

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
    if (
      document.querySelector(
        '[data-dialog-layer], [role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"]',
      )
    )
      return
    const target = event.target
    if (target !== document.body && !(target instanceof Element && target.closest('[data-vxs-screen="artifacts"]')))
      return
    if (escape.back()) event.preventDefault()
  },
  { capture: true },
)

/**
 * `place` is the full screen (places/artifacts.place.tsx): no session around it, `project` in the toolbar where the
 * pane has its scope, and the preview beside the list when there is room.
 */
export function ArtifactsPane(props: { ctx: PanelContext; place?: { key: string; project: JSX.Element } }) {
  const t = props.ctx.t
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const artifacts = useArtifacts(props.ctx)
  let root: HTMLDivElement | undefined

  const sessionID = () => props.ctx.session?.id ?? ""
  const viewID = () => props.place?.key ?? sessionID()
  const view = (): View => views[viewID()] ?? { open: false }

  // Titles found in the files themselves. A name the person gave wins.
  const [headings, setHeadings] = createStore<Record<string, string>>({})
  const title = (item: Artifact.Info) => artifacts.title(item) ?? headings[item.id] ?? item.title
  const loader = createBodyLoader({
    client: () => sdk().client,
    part: (messageID, partID) => sync().data.part[messageID]?.find((part) => part.id === partID),
    text: (item, text) => {
      const found = titleOf(item.kind, text)
      if (found) setHeadings(item.id, found)
    },
  })

  const [toast, setToast] = createSignal<{ text: string; failed?: boolean }>()
  createEffect(
    on(toast, (value) => {
      if (!value) return
      const timer = setTimeout(() => setToast(undefined), 2_600)
      onCleanup(() => clearTimeout(timer))
    }),
  )
  const actions = useArtifactActions({
    ctx: props.ctx,
    loader,
    title,
    notify: (text, failed) => setToast({ text, failed }),
    target: props.place ? undefined : useSessionTarget(),
  })

  const [text, setText] = createSignal("")
  const [searching, setSearching] = createSignal(false)
  const [closed, setClosed] = createStore<Record<string, boolean>>({})
  const [asking, setAsking] = createSignal<{ type: "rename" | "delete" | "forget"; item: Artifact.Info }>()

  const time = (at: number) => timeLabel(at, Date.now(), language.intl(), t("vxs.artifacts.time.yesterday"))
  const inScope = createMemo(() => artifacts.items(artifacts.scope()))
  const shown = createMemo(() =>
    inScope().filter((item) =>
      matches(item, title(item), artifacts.sessionTitle(item.sessionID), { type: artifacts.type(), text: text() }),
    ),
  )
  const groups = createMemo(() => groupItems(shown(), artifacts.sessionTitle))
  const nothing = () => artifacts.items("project").length === 0
  const guest = () => artifacts.access() === "guest"

  // The pager walks the list as it is filtered; an artifact outside it (opened from the chat) walks everything.
  const walk = createMemo(() => {
    const id = view().id
    const filtered = groups().flatMap((group) => group.items)
    if (filtered.some((item) => item.id === id)) return filtered
    return groupItems(artifacts.items("project"), artifacts.sessionTitle).flatMap((group) => group.items)
  })
  // Side by side there is always something to look at: the first row until one is picked.
  const [split, setSplit] = createSignal(false)
  const at = () => {
    const found = walk().findIndex((item) => item.id === view().id)
    return found < 0 && split() ? 0 : found
  }
  const current = () => (view().open || split() ? walk()[at()] : undefined)

  const row = (id: string) =>
    [...(root?.querySelectorAll<HTMLElement>("[data-artifact]") ?? [])].find((item) => item.dataset.artifact === id)
  const open = (id: string) => {
    setViews(viewID(), { id, open: true, from: undefined })
    root?.querySelector<HTMLElement>('[data-part="back"]')?.focus()
  }
  const back = () => {
    const id = view().id
    if (!current() || split()) return false
    setViews(viewID(), { open: false, from: undefined })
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
    if (props.place || !request || !artifacts.ready()) return
    if (request.then && !actions.ready()) return
    artifacts.show(request.id)
    const found = artifacts.items("project").find((item) => item.id === request.id)
    if (!found && artifacts.state() === "loading") return
    if (found) setViews(viewID(), { id: request.id, open: true, from: request.from })
    clearRequestedArtifact()
    if (!found || !request.then) return
    const then = { open: actions.open, chat: actions.addToChat, sources: actions.sources }[request.then]
    untrack(() => then(found))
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
                <ArtifactRow
                  t={t}
                  item={item()}
                  title={title(item())}
                  time={time(item().updated)}
                  selected={(split() ? current()?.id : view().id) === id}
                  loader={loader}
                  onOpen={() => open(id)}
                  onCopy={guest() ? undefined : () => actions.copy(item())}
                  onDownload={() => actions.download(item())}
                />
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
    return artifacts.access() === "missing" ? t("vxs.artifacts.place.missing") : undefined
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
      <Show when={!nothing() || artifacts.state() !== "ready"} fallback={empty()}>
        <div data-part="toolbar">
          {props.place?.project}
          <Show when={!props.place && artifacts.access() !== "guest" && artifacts.access() !== "missing"}>
            <div role="group" aria-label={t("vxs.artifacts.scope")} data-part="scope">
              <For each={SCOPES}>
                {(scope) => (
                  <button
                    type="button"
                    aria-pressed={artifacts.scope() === scope}
                    onClick={() => artifacts.setScope(scope)}
                  >
                    {t(`vxs.artifacts.scope.${scope}`)}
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
              aria-label={t("vxs.artifacts.type.label", { type: t(`vxs.artifacts.type.${artifacts.type()}`) })}
            >
              {t(`vxs.artifacts.type.${artifacts.type()}`)}
              <span aria-hidden="true">
                <Chevron />
              </span>
            </VxsMenuTrigger>
            <VxsMenuContent width={200} label={t("vxs.artifacts.type.menu")}>
              <VxsMenuRadioGroup
                value={artifacts.type()}
                onChange={(value) => artifacts.setType(TYPES.find((type) => type === value) ?? "all")}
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
                if (event.key !== "Escape") return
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
          <Show when={artifacts.state() === "partial"}>
            <div data-part="partial" role="status">
              <span>{t(props.place ? "vxs.artifacts.place.failed" : "vxs.artifacts.partial")}</span>
              <VxsButton kind="ghost" size={24} onClick={artifacts.retry}>
                {t("vxs.artifacts.retry")}
              </VxsButton>
            </div>
          </Show>
          <Show when={artifacts.scope() === "project"} fallback={rows(() => groups().flatMap((group) => group.items))}>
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
          <Show when={artifacts.state() === "loading"}>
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
          <Show when={shown().length === 0 && artifacts.state() !== "loading"}>
            <Show when={inScope().length > 0} fallback={<Show when={!nothing()}>{empty()}</Show>}>
              <div data-part="none">
                <div>{t("vxs.artifacts.filter.none")}</div>
                <VxsButton
                  kind="ghost"
                  size={24}
                  onClick={() => {
                    artifacts.setType("all")
                    setText("")
                    setSearching(false)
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
  const preview = () => (
    <Show when={current()}>
      {(item) => (
        <ArtifactPreview
          t={t}
          item={item()}
          title={title(item())}
          session={artifacts.sessionTitle(item().sessionID)}
          time={time(item().updated)}
          position={{ at: at() + 1, of: walk().length }}
          card={view().from === "card"}
          beside={split()}
          guest={guest()}
          loader={loader}
          actions={actions}
          onBack={back}
          onStep={(by) => {
            const next = walk()[step(at(), walk().length, by)]
            if (next) setViews(viewID(), { id: next.id, open: true })
          }}
          onRename={() => setAsking({ type: "rename", item: item() })}
          onDelete={() => setAsking({ type: "delete", item: item() })}
          onForget={() => setAsking({ type: "forget", item: item() })}
        />
      )}
    </Show>
  )

  return (
    <div data-vxs-screen="artifacts" data-place={props.place ? "" : undefined} ref={root}>
      <Show
        when={split() && (!nothing() || artifacts.state() !== "ready") && !closedTo()}
        fallback={
          <Show when={current()} fallback={list()}>
            {preview()}
          </Show>
        }
      >
        <div data-part="side">{list()}</div>
        <div data-part="stage">{preview()}</div>
      </Show>
      <Show when={toast()}>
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
            onClose={() => setAsking(undefined)}
            onDone={(name) => {
              const item = ask().item
              setAsking(undefined)
              if (name !== undefined) {
                artifacts.rename(item.id, name)
                return
              }
              const gone = () => {
                artifacts.hide(item.id)
                setViews(viewID(), { id: undefined, open: false, from: undefined })
              }
              if (item.source.type !== "report") {
                gone()
                return
              }
              void actions.forget(item.source.runID).then((done) => {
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
              autofocus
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
