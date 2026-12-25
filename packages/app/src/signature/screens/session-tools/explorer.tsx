// The editor's left column (SessionTools board): three views behind three tabs. Explorer is the project's files,
// Search looks inside them, Problems lists what Vector's own check found in the open file.
import { createEffect, createMemo, createResource, createSignal, For, Match, on, onMount, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { held } from "@/utils/resource"
import {
  CODESPACE_EXCLUDED_DIRECTORIES,
  fileTreeNodeExcluded,
  pathToFileUrl,
  withFileDragImage,
  type Kind,
} from "@/components/file-tree"
import { Glyph } from "./glyphs"
import { foldersOf, treeKey, treeRows } from "./tree-rows"
import { baseName, type EditorProblem, type CodeEditorView, type SearchHit } from "./view"

const VIEWS = [
  { id: "explorer", glyph: "files", label: "vxs.editor.explorer" },
  { id: "search", glyph: "search", label: "vxs.editor.search" },
  { id: "problems", glyph: "problems", label: "vxs.editor.problems" },
] as const

const STATUS = {
  add: { letter: "A", label: "vxs.editor.added" },
  del: { letter: "D", label: "vxs.editor.deleted" },
  mix: { letter: "M", label: "vxs.editor.modified" },
} satisfies Record<Kind, { letter: string; label: string }>

const SEARCH_LIMIT = 200

export function EditorSidebar(props: { view: CodeEditorView; onJump: (path: string, line: number) => void }) {
  const language = useLanguage()
  const [active, setActive] = createSignal<(typeof VIEWS)[number]["id"]>("explorer")
  const [query, setQuery] = createSignal("")
  let list: HTMLDivElement | undefined

  const pick = (id: (typeof VIEWS)[number]["id"]) => {
    // Picking the open Explorer reads the folder again, as today's Refresh button does; opening it does so by itself.
    if (id === "explorer" && active() === id) props.view.tree.refresh()
    setActive(id)
  }

  return (
    <>
      <div
        ref={list}
        role="tablist"
        aria-label={language.t("vxs.editor.views")}
        data-vxs-part="editor-views"
        onKeyDown={(event) => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
          if (!step) return
          event.preventDefault()
          const next = VIEWS[(VIEWS.findIndex((item) => item.id === active()) + step + VIEWS.length) % VIEWS.length]!
          pick(next.id)
          list?.querySelector<HTMLElement>(`[data-view="${next.id}"]`)?.focus()
        }}
      >
        <For each={VIEWS}>
          {(item) => (
            <button
              type="button"
              role="tab"
              data-component="vxs-editor-control"
              data-view={item.id}
              aria-selected={active() === item.id}
              aria-controls="vxs-editor-view"
              tabIndex={active() === item.id ? 0 : -1}
              aria-label={language.t(item.label)}
              title={language.t(item.label)}
              onClick={() => {
                pick(item.id)
                // The arrow keys stay on the tabs; picking Search goes on to its field.
                if (item.id === "search")
                  queueMicrotask(() =>
                    document.querySelector<HTMLElement>('[data-vxs-part="editor-search"] input')?.focus(),
                  )
              }}
            >
              <Glyph name={item.glyph} />
              <Show when={item.id === "problems" && props.view.problems.length > 0}>
                <span data-vxs-part="editor-problem-dot" aria-hidden="true" />
              </Show>
            </button>
          )}
        </For>
      </div>
      <div
        id="vxs-editor-view"
        role="tabpanel"
        aria-label={language.t(VIEWS.find((item) => item.id === active())!.label)}
      >
        <Switch>
          <Match when={active() === "explorer"}>
            <Files view={props.view} />
          </Match>
          <Match when={active() === "search"}>
            <Search view={props.view} query={query()} setQuery={setQuery} onJump={props.onJump} />
          </Match>
          <Match when={active() === "problems"}>
            <Problems view={props.view} onJump={props.onJump} />
          </Match>
        </Switch>
      </div>
    </>
  )
}

function Files(props: { view: CodeEditorView }) {
  const language = useLanguage()
  const [focused, setFocused] = createSignal<string>()
  let tree: HTMLDivElement | undefined
  const rows = createMemo(() =>
    treeRows({
      children: props.view.tree.children,
      expanded: (path) => props.view.tree.state(path)?.expanded ?? false,
      hidden: (node) => fileTreeNodeExcluded(node, CODESPACE_EXCLUDED_DIRECTORIES),
    }),
  )
  // One row takes Tab: the last one used, else the open file, else the first.
  const tabStop = createMemo(() => {
    const paths = rows().map((row) => row.node.path)
    return [focused(), props.view.path, paths[0]].find((path) => path !== undefined && paths.includes(path))
  })
  const root = () => props.view.tree.state("")
  onMount(() => props.view.tree.refresh())

  // The open file is shown in the tree: its folders open, and its row scrolls into sight once they have loaded.
  createEffect(
    on(
      () => props.view.path,
      (path) => foldersOf(path ?? "").forEach(props.view.tree.expand),
    ),
  )
  createEffect(
    on(
      () => rows().some((row) => row.node.path === props.view.path) && props.view.path,
      (shown) => {
        if (!shown) return
        queueMicrotask(() => tree?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }))
      },
    ),
  )

  return (
    <>
      <div data-vxs-part="editor-view-title">{language.t("vxs.editor.explorer")}</div>
      <div
        ref={tree}
        role="tree"
        aria-label={language.t("vxs.editor.files", { name: baseName(props.view.directory) })}
        data-vxs-part="editor-tree"
        onKeyDown={(event) => {
          const index = rows().findIndex((row) => row.node.path === tabStop())
          const action = treeKey(rows(), index, event.key)
          if (!action) return
          event.preventDefault()
          if (action.expand !== undefined) props.view.tree.expand(action.expand)
          if (action.collapse !== undefined) props.view.tree.collapse(action.collapse)
          if (action.focus === undefined) return
          setFocused(rows()[action.focus]?.node.path)
          tree?.querySelectorAll<HTMLElement>('[role="treeitem"]')[action.focus]?.focus()
        }}
      >
        {/* By path, so a folder that opens adds rows and leaves the others, and the focus, in place. */}
        <For each={rows().map((row) => row.node.path)}>
          {(path) => {
            const row = rows().find((item) => item.node.path === path)!
            const folder = row.node.type === "directory"
            const expanded = () => folder && (props.view.tree.state(path)?.expanded ?? false)
            const status = () => {
              const kind = props.view.kinds.get(path)
              return folder || !kind ? undefined : STATUS[kind]
            }
            return (
              <button
                type="button"
                role="treeitem"
                data-component="vxs-editor-row"
                data-focus-ring="inset"
                aria-level={row.depth + 1}
                aria-expanded={folder ? expanded() : undefined}
                aria-selected={folder ? undefined : props.view.path === path}
                tabIndex={tabStop() === path ? 0 : -1}
                title={path}
                style={{ "padding-left": `${6 + row.depth * 10}px` }}
                draggable={true}
                onDragStart={(event) => {
                  // The message box takes the drop as a mention of the file.
                  event.dataTransfer?.setData("text/plain", `file:${path}`)
                  event.dataTransfer?.setData("text/uri-list", pathToFileUrl(path))
                  if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy"
                  withFileDragImage(event)
                }}
                onFocus={() => setFocused(path)}
                onClick={() => {
                  if (!folder) return props.view.open(path)
                  if (expanded()) return props.view.tree.collapse(path)
                  props.view.tree.expand(path)
                }}
              >
                <span data-vxs-part="editor-chevron" data-open={expanded() ? "" : undefined} aria-hidden="true">
                  <Show when={folder}>
                    <Glyph name="chevron" />
                  </Show>
                </span>
                <span data-vxs-part="editor-row-name">{row.node.name}</span>
                <Show when={status()}>
                  {(item) => (
                    <span data-vxs-part="editor-row-status" title={language.t(item().label)}>
                      {item().letter}
                    </span>
                  )}
                </Show>
              </button>
            )
          }}
        </For>
        <Show when={root()?.error ?? (root()?.loaded && rows().length === 0 && language.t("vxs.editor.filesEmpty"))}>
          {(message) => <div data-vxs-part="editor-note">{message()}</div>}
        </Show>
      </div>
    </>
  )
}

function Search(props: {
  view: CodeEditorView
  query: string
  setQuery: (text: string) => void
  onJump: (path: string, line: number) => void
}) {
  const language = useLanguage()
  // The text searched for follows the field a moment later, so typing does not start a search per key.
  const [searched, setSearched] = createSignal(props.query.trim())
  createEffect(
    on(
      () => props.query.trim(),
      (text, _, timer?: ReturnType<typeof setTimeout>) => {
        clearTimeout(timer)
        return setTimeout(() => setSearched(text), 200)
      },
      { defer: true },
    ),
  )
  const [hits] = createResource(
    () => searched() || undefined,
    (text): Promise<{ found?: SearchHit[] }> =>
      // One more than is shown tells whether there are more.
      props.view.search(text, SEARCH_LIMIT + 1).then(
        (found) => ({ found }),
        () => ({ found: undefined }),
      ),
    // Without a first value even `latest` waits, and the whole session leaves the page during the first search.
    { initialValue: { found: [] } },
  )
  const groups = createMemo(() => {
    const files = new Map<string, SearchHit[]>()
    for (const hit of (held(hits)?.found ?? []).slice(0, SEARCH_LIMIT)) {
      files.set(hit.path, [...(files.get(hit.path) ?? []), hit])
    }
    return [...files].map(([path, lines]) => ({ path, lines }))
  })
  const note = () => {
    if (!searched() || hits.loading) return
    const found = held(hits)?.found
    if (!found) return language.t("vxs.editor.searchFailed")
    if (found.length === 0) return language.t("vxs.editor.searchNone")
    if (found.length > SEARCH_LIMIT) return language.t("vxs.editor.searchMore", { count: SEARCH_LIMIT })
  }

  return (
    <>
      <div data-vxs-part="editor-search">
        <input
          type="search"
          autocomplete="off"
          spellcheck={false}
          aria-label={language.t("vxs.editor.search")}
          placeholder={language.t("vxs.editor.searchPlaceholder")}
          value={props.query}
          onInput={(event) => props.setQuery(event.currentTarget.value)}
        />
      </div>
      <div data-vxs-part="editor-hits" aria-busy={hits.loading}>
        <Show when={searched()}>
          <For each={groups()}>
            {(group) => (
              <>
                <div data-vxs-part="editor-hit-file" title={group.path}>
                  <span data-slot="name">{baseName(group.path)}</span>
                  <span data-slot="dir">{group.path.split("/").slice(-3, -1).join("/")}</span>
                  <span data-slot="count">{group.lines.length}</span>
                </div>
                <For each={group.lines}>
                  {(hit) => (
                    <button
                      type="button"
                      data-component="vxs-editor-row"
                      data-focus-ring="inset"
                      data-vxs-part="editor-hit"
                      title={`${baseName(hit.path)}:${hit.line}`}
                      onClick={() => props.onJump(hit.path, hit.line)}
                    >
                      <span data-slot="line">{hit.line}</span>
                      <span data-slot="text">{hit.text.trim()}</span>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </Show>
        <div role="status">
          <Show when={note()}>{(text) => <div data-vxs-part="editor-note">{text()}</div>}</Show>
        </div>
      </div>
    </>
  )
}

const SEVERITY = {
  error: "vxs.editor.problemError",
  warning: "vxs.editor.problemWarning",
  info: "vxs.editor.problemInfo",
} as const satisfies Record<EditorProblem["severity"], string>

function Problems(props: { view: CodeEditorView; onJump: (path: string, line: number) => void }) {
  const language = useLanguage()
  return (
    <Show
      when={props.view.problems.length > 0 && props.view.path}
      fallback={
        <div data-vxs-part="editor-clear">
          <Glyph name="clear" />
          <div data-slot="title">
            {props.view.path
              ? language.t("vxs.editor.problemsNone", { file: baseName(props.view.path) })
              : language.t("vxs.editor.problemsNoFile")}
          </div>
          <div data-slot="hint">{language.t("vxs.editor.problemsHint")}</div>
        </div>
      }
    >
      {(path) => (
        <div data-vxs-part="editor-hits">
          <For each={props.view.problems}>
            {(problem) => (
              <div data-vxs-part="editor-problem" data-severity={problem.severity}>
                <button
                  type="button"
                  data-component="vxs-editor-row"
                  data-focus-ring="inset"
                  onClick={() => props.onJump(path(), problem.line)}
                >
                  <span data-slot="where">
                    <span data-slot="dot" aria-hidden="true" />
                    {language.t(SEVERITY[problem.severity])}
                    <span data-slot="line">{language.t("vxs.editor.problemLine", { line: problem.line })}</span>
                  </span>
                  <span data-slot="message">{problem.message}</span>
                </button>
                <button
                  type="button"
                  data-component="vxs-editor-control"
                  data-slot="ignore"
                  onClick={() => props.view.ignoreProblem(problem)}
                >
                  {language.t("vxs.editor.problemIgnore")}
                </button>
              </div>
            )}
          </For>
        </div>
      )}
    </Show>
  )
}
