// The Settings navigation (Settings-General 437-468, Settings-More 361-389): search, the grouped rows, and the foot
// with the version. Its rows come from search-index.tsx and the page registry; which of them this account and this
// computer have is in facts.ts.
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/context/platform"
import { signatureSample } from "../data/sample"
import { useFrameContext } from "../frame/frame-context"
import { settingsPages } from "../registry/load.glob"
import { visibleSettingsPages } from "../registry/settings-pages"
import { settingsShown } from "./facts"
import { settingsCounts } from "./page-data"
import { filterSettingsRows, settingsRail, settingsRow, settingsRows } from "./search-index"

export function SettingsNav(props: { page: string; onPick: (page: string) => void }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [query, setQuery] = createSignal("")
  const sample = () => signatureSample().settings
  const version = () => sample()?.version ?? platform.version
  const [stage, setStage] = createSignal(0)
  const [held, setHeld] = createSignal(false)
  // The rail has no search field, so it waits while a search is typed (a filtered list needs its reason in view) and,
  // once the field was used, until the focus leaves the navigation.
  const rail = () => !query() && !held() && settingsRail(props.page, stage())
  const counts = new Map([...settingsCounts].map(([page, useCount]) => [page, useCount()]))
  let input: HTMLInputElement | undefined
  let nav: HTMLElement | undefined

  onMount(() => {
    const root = nav?.closest('[data-vxs-settings="root"]')
    if (!root) return
    const observer = new ResizeObserver(([entry]) => entry && setStage(entry.contentRect.width))
    observer.observe(root)
    onCleanup(() => observer.disconnect())
  })

  const pages = createMemo(() => visibleSettingsPages(settingsPages.list(), ctx))
  const rows = createMemo(() => {
    // A page nobody has built yet has a row too: shell.tsx opens today's dialog for it.
    const unbuilt = (id: string) => !settingsPages.get(id) && settingsShown(id)
    // The boards' sample draws the finished navigation.
    const there = (id: string) => !!sample() || !!settingsPages.get(id)
    return settingsRows(pages(), unbuilt, there)
  })
  const groups = createMemo(() => filterSettingsRows(rows(), pages(), query(), ctx.t))
  const clear = () => {
    setQuery("")
    input?.focus()
  }

  return (
    <nav
      onFocusOut={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false)
      }}
      ref={nav}
      data-vxs-settings="nav"
      data-rail={rail() ? "" : undefined}
      aria-label={ctx.t("vxs.settings.nav")}
    >
      <div data-part="search">
        <span data-part="search-glyph" aria-hidden="true">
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
        </span>
        <input
          ref={input}
          type="search"
          autocomplete="off"
          spellcheck={false}
          aria-label={ctx.t("vxs.settings.search")}
          placeholder={ctx.t("vxs.settings.search")}
          value={query()}
          onFocus={() => setHeld(true)}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query()) {
              // The first Escape clears the search, the next one closes Settings (shell.tsx).
              event.preventDefault()
              return setQuery("")
            }
            const first = groups()[0]?.pages[0]
            if (event.key !== "Enter" || event.isComposing || !query().trim() || !first) return
            event.preventDefault()
            props.onPick(first.id)
          }}
        />
        <Show when={query()}>
          <span data-part="search-clear">
            <VxsIconButton
              size={24}
              label={ctx.t("vxs.settings.search.clear")}
              title={ctx.t("vxs.settings.search.clear")}
              onClick={clear}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </VxsIconButton>
          </span>
        </Show>
      </div>
      <div data-part="list">
        <div role="status">
          <Show when={query().trim() && !groups().length}>
            <div data-part="empty">
              <div data-part="empty-title">{ctx.t("vxs.settings.search.empty")}</div>
              <div data-part="empty-hint">{ctx.t("vxs.settings.search.hint")}</div>
            </div>
          </Show>
        </div>
        {/* Keyed by the group's name: new group objects would build every row again and drop the focus. */}
        <For each={groups().map((group) => group.group)}>
          {(group) => (
            <div role="group" aria-label={ctx.t(group)}>
              <div data-part="group" aria-hidden="true">
                {ctx.t(group)}
              </div>
              <div data-part="rows">
                <For each={groups().find((item) => item.group === group)?.pages}>
                  {(row) => (
                    <VxsRow
                      data-settings-page={row.id}
                      title={rail() ? ctx.t(row.label) : undefined}
                      glyph={row.glyph}
                      selected={settingsRow(props.page, rows()) === row.id}
                      meta={counts.get(row.id)?.() || sample()?.counts?.[row.id] || undefined}
                      onClick={() => props.onPick(row.id)}
                    >
                      {ctx.t(row.label)}
                    </VxsRow>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
      <div data-part="foot">
        <span>
          {version() ? ctx.t("vxs.settings.version", { version: version()! }) : ctx.t("vxs.settings.version.dev")}
        </span>
        <span>{ctx.t((sample()?.desktop ?? ctx.platform.desktop) ? "vxs.settings.desktop" : "vxs.settings.web")}</span>
      </div>
    </nav>
  )
}
