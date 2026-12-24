// The Settings navigation, in the sidebar's place (Settings-General 378-431, shell=takeover): Back, whose Settings these
// are, search, the grouped rows, and the foot with the version. In a narrow window it is an icon rail, whose Search
// opens the whole navigation over the page. Its rows come from search-index.tsx and the page registry; which of them
// this account and this computer have is in facts.ts.
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { VxsRow } from "@vectordevai/ui/signature/recipes/row"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { usePlatform } from "@/context/platform"
import { signatureSample } from "../data/sample"
import { useFrameContext } from "../frame/frame-context"
import { setCoverColumn } from "../frame/window-cover"
import { LivePill } from "../header/live-popover"
import { accountRow } from "../sidebar/footer/account"
import type { VectorAccountStatus } from "@/vector-account"
import { settingsCounts } from "./page-data"
import { shownSettingsPages, shownSettingsRows } from "./rows"
import { filterSettingsRows, settingsNavWidth, settingsRail, settingsRow } from "./search-index"

export function SettingsNav(props: { page: string; onPick: (page: string) => void; onBack: () => void }) {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [query, setQuery] = createSignal("")
  const sample = () => signatureSample().settings
  const version = () => sample()?.version ?? platform.version
  const [stage, setStage] = createSignal(window.innerWidth)
  const [held, setHeld] = createSignal(false)
  const narrow = () => settingsRail(stage())
  // The rail has no search field. Its Search opens the whole navigation over the page, until a row is picked, Escape, or
  // the focus leaves it. A typed search stays in view: a filtered list needs its reason.
  const rail = () => narrow() && !query() && !held()
  const over = () => narrow() && !rail()
  const counts = new Map([...settingsCounts].map(([page, useCount]) => [page, useCount()]))
  let input: HTMLInputElement | undefined
  let nav: HTMLElement | undefined
  let opener: HTMLButtonElement | undefined

  createEffect(() => setCoverColumn(settingsNavWidth(stage())))

  onMount(() => {
    const root = nav?.closest('[data-vxs-settings="root"]')
    if (!root) return
    const observer = new ResizeObserver(([entry]) => entry && setStage(entry.contentRect.width))
    observer.observe(root)
    onCleanup(() => observer.disconnect())
  })

  const pages = createMemo(() => shownSettingsPages(ctx))
  const rows = createMemo(() => shownSettingsRows(ctx))
  const groups = createMemo(() => filterSettingsRows(rows(), pages(), query(), ctx.t))
  const clear = () => {
    // The field first: the full list moves the rows, and one that loses the keyboard as it moves would fold a narrow nav.
    input?.focus()
    setQuery("")
  }

  const pick = (id: string) => {
    // The field goes away with the fold: the new page takes the keyboard (shell.tsx), or Search when it is the same one.
    const typed = document.activeElement === input
    if (narrow()) {
      if (typed) input?.blur()
      setQuery("")
      setHeld(false)
      if (typed && id === props.page) opener?.focus()
    }
    props.onPick(id)
  }
  // Escape clears the search first, from anywhere in the navigation. In a narrow window the next one folds the
  // navigation, and only then one leaves Settings.
  const fold = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return
    if (query()) {
      event.preventDefault()
      setHeld(true)
      return clear()
    }
    if (!over()) return
    event.preventDefault()
    setHeld(false)
    opener?.focus()
  }

  return (
    <nav
      onKeyDown={fold}
      onFocusOut={(event) => {
        // Another app in front is not another place here: the navigation stays as it was.
        if (!document.hasFocus()) return
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false)
      }}
      ref={nav}
      data-vxs-settings="nav"
      data-rail={rail() ? "" : undefined}
      data-over={over() ? "" : undefined}
      style={over() ? undefined : { width: `${settingsNavWidth(stage())}px` }}
      aria-label={ctx.t("vxs.settings.nav")}
    >
      <div data-part="chrome">
        <button
          type="button"
          data-vxs="cover-back"
          aria-label={ctx.t("vxs.settings.back.label")}
          title={`${ctx.t("vxs.settings.back.label")}  Esc`}
          onClick={props.onBack}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 6l-6 6 6 6" />
          </svg>
          <span>{ctx.t("vxs.settings.back")}</span>
        </button>
        <LivePill anchor={() => nav?.querySelector<HTMLElement>('[data-part="chrome"]') ?? undefined} />
      </div>
      <Person />
      {/* Drawn on the rail only, but always there: a button that goes away as it is pressed takes the focus along. */}
      <span data-part="search-open">
        <VxsIconButton
          ref={opener}
          size={28}
          label={ctx.t("vxs.settings.search")}
          title={ctx.t("vxs.settings.search")}
          onClick={() => {
            setHeld(true)
            input?.focus()
          }}
        >
          <SearchGlyph />
        </VxsIconButton>
      </span>
      <div data-part="search">
        <span data-part="search-glyph" aria-hidden="true">
          <SearchGlyph />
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
            const first = groups()[0]?.pages[0]
            if (event.key !== "Enter" || event.isComposing || !query().trim() || !first) return
            event.preventDefault()
            pick(first.id)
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
                      onClick={() => pick(row.id)}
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

function SearchGlyph() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5 5" />
    </svg>
  )
}

/** Whose Settings these are: the picture or the first letter, and the name. Never the address (accountRow). */
function Person() {
  const ctx = useFrameContext()
  const platform = usePlatform()
  const [status, setStatus] = createSignal<VectorAccountStatus>({ authenticated: false, pending: false })
  onMount(() => {
    const account = platform.vectorAccount
    if (!account) return
    onCleanup(account.onChange(setStatus))
    void account
      .status()
      .then(setStatus)
      .catch(() => undefined)
  })
  const row = createMemo(() => {
    const sample = signatureSample().account
    if (sample) return { name: sample.name, initial: sample.name.charAt(0).toUpperCase(), photo: undefined }
    const account = accountRow({
      bridge: Boolean(platform.vectorAccount),
      status: status(),
      unnamed: ctx.t("vxs.sidebar.account.unnamed"),
    })
    return account.kind === "account" ? account : undefined
  })
  return (
    <div data-part="person">
      <Show when={row()} fallback={<span data-part="ring" aria-hidden="true" />}>
        {(person) => (
          <Show
            when={person().photo}
            fallback={
              <span data-part="avatar" aria-hidden="true">
                {person().initial}
              </span>
            }
          >
            {(photo) => <img data-part="avatar" src={photo()} alt="" decoding="async" draggable={false} />}
          </Show>
        )}
      </Show>
      <span data-part="who">
        <span data-part="name">
          {row()?.name ?? ctx.t(platform.vectorAccount ? "vxs.settings.signedOut" : "vxs.sidebar.account.workspace")}
        </span>
        <span data-part="place">{ctx.t("vxs.settings.title")}</span>
      </span>
    </div>
  )
}
