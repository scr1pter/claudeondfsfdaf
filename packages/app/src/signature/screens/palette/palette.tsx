// The search palette (Search board; Commands board, state=palette): one field, and under it what it finds, grouped.
// The focus stays in the field, which names the selected row; ↑ and ↓ go around, Enter opens, ⌘P keeps to files. The
// "+N more" under Live opens it with the live items only.
import { Dialog } from "@kobalte/core/dialog"
import { useLayersAbove } from "@vectordevai/ui/context/dialog"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsKbd } from "@vectordevai/ui/signature/recipes/kbd"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  Switch,
  type JSX,
} from "solid-js"
import { useCommand } from "@/context/command"
import { composerActions } from "../../commands/composer-actions"
import type { IconName } from "../../commands/slash-catalogue"
import { showAsk } from "../../composer/ask-on-screen"
import type { PaletteArtifact } from "../../data/artifacts"
import { useFrameContext } from "../../frame/frame-context"
import { overStage } from "../../frame/stage-left"
import { refreshSettingsFacts } from "../../settings/facts"
import { CloudGlyph } from "../../sidebar/glyphs"
import { StateGlyph } from "../../sidebar/tree/glyphs"
import { rowAge } from "../../sidebar/tree/model"
import { useTree } from "../../sidebar/tree/use-tree"
import { ArtifactFeed } from "./artifact-feed"
import { titleParts, type PaletteRow } from "./model"
import { sessionFiles } from "./session-files"
import { usePalette, type Scope } from "./use-palette"

// The boards' own drawings (viewBox 24, stroke 1.75).
const DRAWINGS = {
  file: "M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18",
  page: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M3.5 12h17M12 3.5c2.5 2.6 3.7 5.4 3.7 8.5s-1.2 5.9-3.7 8.5c-2.5-2.6-3.7-5.4-3.7-8.5S9.5 6.1 12 3.5Z",
  document: "M7 3.5h6.5L18 8v12.5H7zM13.5 3.5V8H18",
  diagram: "M4.5 4.5h6v6h-6z M13.5 13.5h6v6h-6z M10.5 7.5h3.5a2.5 2.5 0 0 1 2.5 2.5v3.5",
  report: "M6 3.5h12v17H6z M9 8h6M9 11.5h6M9 15h3.5",
  screenshot:
    "M4 8.5a2 2 0 0 1 2-2h2l1.5-2h5L16 6.5h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z M8.5 13a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0",
  cross: "M7.5 7.5l9 9M16.5 7.5l-9 9",
} as const satisfies Record<PaletteArtifact["kind"], string> & Record<string, string>

const Drawing = (props: { name: keyof typeof DRAWINGS; size: number }) => (
  <svg
    width={props.size}
    height={props.size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={DRAWINGS[props.name]} />
  </svg>
)

const SCOPES = {
  files: { label: "vxs.palette.group.files", placeholder: "vxs.palette.placeholder.files" },
  live: { label: "vxs.sidebar.live", placeholder: "vxs.palette.placeholder.live" },
} as const

const optionID = (row: PaletteRow) => `vxs-palette-${row.id}`

function Source(props: { onReady(tree: ReturnType<typeof useTree>): void }) {
  props.onReady(useTree())
  return null
}

export function Palette(props: { scope?: Scope; close(): void }) {
  const ctx = useFrameContext()
  const command = useCommand()
  const [query, setQuery] = createSignal("")
  const [scope, setScope] = createSignal<Scope>(props.scope ?? "all")
  const only = () => {
    const value = scope()
    return value === "all" ? undefined : SCOPES[value]
  }
  // From the first word on, so clearing the field does not ask again.
  const typed = createMemo((before: boolean) => before || (query().trim() !== "" && scope() === "all"), false)
  const [tree, setTree] = createSignal<ReturnType<typeof useTree>>()
  const palette = usePalette({ query, scope, typed, tree })
  // A plan can change on the website: which Settings pages there are is read again each time this opens.
  refreshSettingsFacts()
  const rows = createMemo(() => palette.groups().flatMap((group) => group.rows()))
  const [picked, setPicked] = createSignal<string>()
  // Files and sessions arrive after the commands: the row the person moved to stays selected.
  const active = createMemo(() => rows().find((row) => row.id === picked()) ?? rows()[0])
  const [end, setEnd] = createSignal(true)
  const before = document.activeElement
  const state = { chosen: false, preview: undefined as (() => void) | void }
  let panel: HTMLElement | undefined
  useLayersAbove({ panel: () => panel })
  let input: HTMLInputElement | undefined
  let list: HTMLDivElement | undefined

  // The app's own shortcuts wait while it is open.
  command.keybinds(false)
  onCleanup(() => {
    command.keybinds(true)
    if (!state.chosen) state.preview?.()
  })

  createEffect(on([query, scope], () => setPicked(undefined), { defer: true }))
  // Some commands show what they would do while they are selected (a theme).
  createEffect(
    on(
      () => active()?.id,
      () => {
        const row = active()
        state.preview?.()
        state.preview = row?.kind === "command" && picked() ? row.option?.onHighlight?.() : undefined
      },
    ),
  )
  const measure = () => {
    if (list) setEnd(list.scrollTop + list.clientHeight >= list.scrollHeight - 2)
  }
  createEffect(
    on([rows, query, scope], () => {
      requestAnimationFrame(measure)
    }),
  )
  onMount(() => requestAnimationFrame(measure))

  const move = (by: 1 | -1) => {
    const all = rows()
    if (!all.length) return
    const next = all[(all.findIndex((row) => row.id === active()?.id) + by + all.length) % all.length]!
    setPicked(next.id)
    // The first row brings its heading back into view with it.
    if (next === all[0]) return list?.scrollTo({ top: 0 })
    document.getElementById(optionID(next))?.scrollIntoView({ block: "nearest" })
  }

  const open = (row: PaletteRow | undefined) => {
    if (!row) return
    if (row.kind === "session" && !row.href && !row.open) return
    state.chosen = true
    props.close()
    if (row.kind === "command") {
      if (row.trigger) return composerActions()?.insertCommand(row.trigger)
      return row.option?.onSelect?.("palette")
    }
    if (row.kind === "file") return sessionFiles()?.open(row.path)
    if (row.kind === "session" && row.open) return row.open()
    if (row.kind === "session") return row.state === "needs" && showAsk(row.href) ? undefined : ctx.navigate(row.href!)
    if (row.kind === "artifact") return row.artifact.open()
    ctx.bridge.open.settings(row.rest)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    // An input method's own Enter and arrows choose its words.
    if (event.isComposing) return
    // The chip's button takes its own Enter.
    if (event.key === "Enter" && event.target !== input) return
    const mod = (event.metaKey || event.ctrlKey) && !event.altKey
    const key = event.key.toLowerCase()
    const act = () => {
      if (event.key === "ArrowDown") return () => move(1)
      if (event.key === "ArrowUp") return () => move(-1)
      if (event.key === "Enter") return () => open(active())
      if (mod && !event.shiftKey && key === "p") return () => setScope(scope() === "files" ? "all" : "files")
      if (mod && (key === "k" || key === "p")) return props.close
      // An empty field gives the chip back, as a field with chips does.
      if (event.key === "Backspace" && !query() && only()) return () => setScope("all")
    }
    const run = act()
    if (!run) return
    event.preventDefault()
    event.stopPropagation()
    run()
  }

  const words = (row: PaletteRow): JSX.Element => (
    <For each={titleParts(row.title, query())}>
      {(part) => (
        <Show when={part.match} fallback={part.text}>
          <b>{part.text}</b>
        </Show>
      )}
    </For>
  )
  const placeholder = () => ctx.t(only()?.placeholder ?? "vxs.palette.placeholder")
  const spoken = () => {
    if (palette.waiting()) return rows().length ? "" : ctx.t("vxs.palette.waiting")
    if (!rows().length) return ctx.t("vxs.palette.none")
    if (!query().trim()) return ""
    return ctx.t(rows().length === 1 ? "vxs.palette.countOne" : "vxs.palette.count", { count: rows().length })
  }

  return (
    <Dialog open onOpenChange={(next) => !next && props.close()}>
      {/* Behind boundaries of their own: what they still wait for would hold the palette's own effects back. */}
      <Suspense>
        <Source onReady={setTree} />
      </Suspense>
      <Show when={typed()}>
        <Suspense>
          <ArtifactFeed />
        </Suspense>
      </Show>
      <Dialog.Portal>
        <Dialog.Overlay data-vxs="scrim" />
        <div data-vxs="dialog-frame" data-vxs-palette="frame" style={overStage()}>
          <Dialog.Content
            ref={panel}
            data-vxs-screen="palette"
            aria-label={ctx.t("vxs.palette.title")}
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              input?.focus({ preventScroll: true })
            }}
            // Kobalte gives the focus back to a trigger only. A row that ran something may have put it elsewhere.
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const moved = document.activeElement !== document.body || document.querySelector('[role="dialog"]')
              if ((!state.chosen || !moved) && before instanceof HTMLElement && before.isConnected)
                before.focus({ preventScroll: true })
            }}
            // Not delegated: a delegated listener runs beside the app's own on the document, which would open again what
            // this has just closed.
            on:keydown={onKeyDown}
          >
            <div data-slot="field">
              <Show when={only()}>
                {(chip) => (
                  <span data-slot="scope">
                    {ctx.t(chip().label)}
                    <button
                      type="button"
                      aria-label={ctx.t("vxs.palette.everything")}
                      title={[
                        ctx.t("vxs.palette.everything"),
                        // ⌘P goes from files to everything, and from the live items to files.
                        ...(scope() === "files" ? [ctx.platform.os === "macos" ? "⌘P" : "Ctrl+P"] : []),
                      ].join("  ")}
                      onClick={() => {
                        setScope("all")
                        input?.focus()
                      }}
                    >
                      <Drawing name="cross" size={14} />
                    </button>
                  </span>
                )}
              </Show>
              <input
                ref={input}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls="vxs-palette-results"
                aria-autocomplete="list"
                aria-activedescendant={active() ? optionID(active()!) : undefined}
                aria-label={placeholder()}
                autocomplete="off"
                autocorrect="off"
                autocapitalize="off"
                spellcheck={false}
                placeholder={placeholder()}
                value={query()}
                onInput={(event) => {
                  setQuery(event.currentTarget.value)
                  list?.scrollTo({ top: 0 })
                }}
              />
            </div>
            <div
              ref={list}
              id="vxs-palette-results"
              role="listbox"
              aria-label={ctx.t(only()?.label ?? "vxs.palette.results")}
              data-slot="results"
              data-more={end() ? undefined : ""}
              onScroll={measure}
              // A press on a row leaves the focus in the field.
              onMouseDown={(event) => event.preventDefault()}
            >
              <Show when={!rows().length}>
                <div data-slot="none">{ctx.t(palette.waiting() ? "vxs.palette.waiting" : "vxs.palette.none")}</div>
              </Show>
              <For each={palette.groups()}>
                {(group) => {
                  // The commands line up behind their glyphs as soon as one of them has one.
                  const glyphs = () => group.rows().some((row) => row.kind === "command" && row.glyph)
                  return (
                    <div role="group" aria-labelledby={`vxs-palette-${group.id}`}>
                      <div id={`vxs-palette-${group.id}`} data-slot="heading">
                        {ctx.t(group.label)}
                      </div>
                      <For each={group.rows()}>
                        {(row) => (
                          <button
                            type="button"
                            role="option"
                            tabIndex={-1}
                            id={optionID(row)}
                            data-kind={row.kind}
                            aria-selected={active()?.id === row.id}
                            aria-disabled={row.kind === "session" && !row.href && !row.open ? true : undefined}
                            onClick={() => open(row)}
                            onPointerMove={() => picked() !== row.id && setPicked(row.id)}
                          >
                            <Switch>
                              <Match when={row.kind === "command" && row}>
                                {(item) => (
                                  <>
                                    <Show when={glyphs()}>
                                      <span data-slot="glyph" aria-hidden="true">
                                        <Show when={item().glyph}>{(name) => <VxsIcon name={name()} size={14} />}</Show>
                                      </span>
                                    </Show>
                                    <span data-slot="name">{words(row)}</span>
                                    <Show when={item().detail}>
                                      <span data-slot="detail">{item().detail}</span>
                                    </Show>
                                    <span data-slot="space" />
                                    <Show when={item().key && command.keybind(item().key!)}>
                                      {(keys) => <VxsKbd>{keys()}</VxsKbd>}
                                    </Show>
                                  </>
                                )}
                              </Match>
                              <Match when={row.kind === "file" && row}>
                                {(item) => (
                                  <>
                                    <span data-slot="glyph">
                                      <Drawing name="file" size={16} />
                                    </span>
                                    <span data-slot="path" title={item().path}>
                                      <span data-slot="detail">{item().directory}</span>
                                      <span data-slot="name">{words(row)}</span>
                                    </span>
                                  </>
                                )}
                              </Match>
                              <Match when={row.kind === "session" && row}>
                                {(item) => (
                                  <>
                                    <span data-slot="glyph" data-state={item().state} aria-hidden="true">
                                      <Show when={item().state !== "archived"}>
                                        <StateGlyph state={item().state} />
                                      </Show>
                                    </span>
                                    <span data-slot="name">
                                      {words(row)}
                                      <Show when={item().state !== "done" && item().state !== "archived"}>
                                        <span data-slot="spoken">, {ctx.t(`vxs.tree.state.${item().state}`)}</span>
                                      </Show>
                                    </span>
                                    <Show when={item().state === "archived"}>
                                      <span data-slot="tag">{ctx.t("vxs.tree.state.archived")}</span>
                                    </Show>
                                    <span data-slot="project">
                                      <Show when={item().cloud}>
                                        <CloudGlyph size={12} />
                                        <span data-slot="spoken">{ctx.t("vxs.tree.host.cloud")}, </span>
                                      </Show>
                                      {item().project}
                                    </span>
                                    <span data-slot="space" />
                                    <span data-slot="time">{rowAge(item().updated, palette.now())}</span>
                                  </>
                                )}
                              </Match>
                              <Match when={row.kind === "artifact" && row}>
                                {(item) => (
                                  <>
                                    <span data-slot="glyph">
                                      <Drawing name={item().artifact.kind} size={16} />
                                    </span>
                                    <span data-slot="name">{words(row)}</span>
                                    <span data-slot="detail">{item().artifact.session}</span>
                                    <span data-slot="space" />
                                    <span data-slot="time">{rowAge(item().artifact.updated, palette.now())}</span>
                                  </>
                                )}
                              </Match>
                              <Match when={row.kind === "setting" && row}>
                                {(item) => (
                                  <>
                                    <span data-slot="glyph" aria-hidden="true">
                                      <VxsIcon name={item().glyph as IconName} size={16} />
                                    </span>
                                    <span data-slot="name">{words(row)}</span>
                                    <span data-slot="detail">{item().crumb}</span>
                                  </>
                                )}
                              </Match>
                            </Switch>
                          </button>
                        )}
                      </For>
                    </div>
                  )
                }}
              </For>
              <Show when={palette.failed()}>
                <div data-slot="none">{ctx.t("vxs.palette.sessionsFailed")}</div>
              </Show>
            </div>
            <div role="status" data-slot="spoken">
              {spoken()}
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}
