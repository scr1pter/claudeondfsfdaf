// Settings › Keyboard shortcuts (Settings-More page=keys). The commands, their keys, recording, the conflict rule and
// the reset are today's (components/settings-keybinds.tsx); this page draws them in the board's order and names.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsIconButton } from "@vectordevai/ui/signature/recipes/icon-button"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { filteredFor, listFor, signatures, usedFor, useKeyCapture } from "@/components/settings-keybinds"
import { commandKeymap, formatKeybind, useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useSettings } from "@/context/settings"
import { useFrameContext } from "../../frame/frame-context"
import type { VxsKey } from "../../i18n"
import { overrideKeymap } from "../../frame/override-keys"
import { overStage } from "../../frame/stage-left"
import { commands } from "../../registry/load.glob"
import { defineSettingsPage } from "../../registry/settings-pages"
import { SettingsPage } from "../parts"
import { settingsEntry } from "../search-index"
import "./shortcuts.page.css"

const name = (key: string) => `vxs.settings.shortcuts.command.${key}` as VxsKey

/** The board's groups and rows. A row shows once its command exists (a pane brings its own when it is built). */
const BOARD = [
  {
    group: "settings.shortcuts.group.general",
    rows: [
      ["file.open", "search"],
      ["settings.open", "settings"],
      ["sidebar.toggle", "sidebar"],
      ["workspace.mode.toggle", "mode"],
      ["workspace.new", "workspaceNew"],
      ["context.addSelection", "addSelection"],
    ],
  },
  {
    group: "settings.shortcuts.group.session",
    rows: [
      ["session.new", "sessionNew"],
      ["review.toggle", "changes"],
      ["backgroundTasks.toggle", "background"],
      ["panels.toggle", "sidePanel"],
      ["panels.open.preview", "browser"],
      ["panels.open.plan", "plan"],
      ["panels.open.artifacts", "artifacts"],
    ],
  },
  {
    group: "settings.shortcuts.group.navigation",
    rows: [
      ["panels.open.files", "files"],
      ["file.attach", "addFiles"],
    ],
  },
  {
    group: "settings.shortcuts.group.modelAndAgent",
    rows: [
      ["model.choose", "model"],
      ["model.variant.cycle", "effort"],
      ["mcp.toggle", "mcp"],
    ],
  },
  { group: "settings.shortcuts.group.terminal", rows: [["terminal.toggle", "terminal"]] },
  { group: "settings.shortcuts.group.prompt", rows: [["prompt.mode.normal", "prompt"]] },
] as const

// Not in this release: never listed, whatever registers it.
const LEFT_OUT = "panels.open.simulator"

// Commands of today's Home and old layout: the saved list keeps them, and nothing registers them in this shell.
const gone = (id: string) => id === "home.sessions.search.focus" || /^project\.\d+$/.test(id)

const NAMES = new Map<string, VxsKey>(BOARD.flatMap((group) => group.rows.map((row) => [row[0], name(row[1])])))

function ShortcutsPage() {
  const ctx = useFrameContext()
  const command = useCommand()
  const language = useLanguage()
  const settings = useSettings()
  const [active, setActive] = createSignal<string>()
  const [query, setQuery] = createSignal("")
  const [conflict, setConflict] = createSignal<string>()

  const stop = () => {
    setConflict(undefined)
    if (!active()) return
    setActive(undefined)
    command.keybinds(true)
  }
  const start = (id: string) => {
    const again = active() === id
    stop()
    if (again) return
    setActive(id)
    command.keybinds(false)
  }

  const overrides = () => settings.current.keybinds ?? {}
  // The keys the Signature frame takes for itself while the shell is on (B12, D14), by the frame's own rule: what the
  // person recorded goes first, and a key they gave to another command is no longer the frame's.
  const claimed = createMemo(() => {
    const defs = commands.overrides()
    const keymap = overrideKeymap(
      defs.map((def) => ({ id: def.id, title: def.id, keybind: def.keybind, replaces: def.replaces })),
      overrides(),
    )
    return new Map(
      defs.flatMap((def) =>
        signatures(
          settings.keybinds.get(def.id) ??
            (def.replaces ? settings.keybinds.get(def.replaces) : undefined) ??
            def.keybind,
        )
          .filter((combo) => {
            // The keymap's own name for this key.
            const [key] = commandKeymap([{ id: def.id, title: def.id, keybind: combo }]).keys()
            return !!key && keymap.get(key)?.id === def.id
          })
          .map((combo) => [combo, def.id] as const),
      ),
    )
  })
  // A key runs the first command that has it, so a later one with only taken keys never fires.
  const saved = (option: { id: string }) => settings.keybinds.get(option.id) !== undefined
  const winners = createMemo(
    () => new Set([...commandKeymap(command.options, saved).values()].map((option) => option.id)),
  )
  /** The keys that run a command, as written in the app; empty when none do. */
  const keysOf = (id: string) => {
    // A command of the frame that stands in for this one runs under this row's keys.
    const stand = commands.overrides().find((def) => def.id === id || def.replaces === id)
    if (stand) {
      const config =
        settings.keybinds.get(stand.id) ??
        (stand.replaces ? settings.keybinds.get(stand.replaces) : undefined) ??
        stand.keybind ??
        ""
      if (!signatures(config).some((combo) => claimed().get(combo) === stand.id)) return ""
      return formatKeybind(config, language.t)
    }
    const config =
      settings.keybinds.get(id) ??
      command.options.find((option) => option.id === id)?.keybind ??
      commands.get(id)?.keybind ??
      command.catalog.find((option) => option.id === id)?.keybind
    if (config === "none") return ""
    if (config && signatures(config).every((combo) => claimed().has(combo))) return ""
    const live = command.options.find((option) => option.id === id)
    if (live?.keybind && !live.disabled && !winners().has(id)) return ""
    return command.keybind(id)
  }
  const used = () => {
    // The frame's keys come from `claimed`, under the row that shows them, so none of its commands is counted twice.
    const frame = new Set(commands.overrides().flatMap((def) => [def.id, ...(def.replaces ? [def.replaces] : [])]))
    // Every command that could run, listed here or not: a hidden one's keys are taken all the same (⌘T opens a tab).
    const ids = new Set([...list().keys(), ...[...command.catalog, ...command.options].map((option) => option.id)])
    const map = usedFor(
      command,
      settings,
      [...ids].filter((id) => !id.startsWith("suggested.") && !frame.has(id) && !gone(id)),
      title,
    )
    for (const [combo, id] of claimed()) {
      const replaced = commands.get(id)?.replaces
      const row = replaced && list().has(replaced) ? replaced : id
      map.set(combo, [...(map.get(combo) ?? []), { id: row, title: title(id) }])
    }
    // A command that cannot fire holds no key, so the refusal names only what really runs.
    return new Map(
      [...map].map(([combo, items]) => [
        combo,
        items.filter((item) => item.id === "command.palette" || keysOf(item.id)),
      ]),
    )
  }
  const keybindOf = (id: string) =>
    command.options.find((option) => option.id === id)?.keybind ??
    command.catalog.find((option) => option.id === id)?.keybind
  const list = createMemo(() => {
    language.locale()
    const found = listFor(command, overrides(), language.t("command.palette"))
    // `hidden` keeps a command out of ⌘K. A board row stays all the same (a pane that has its own ⌘K entry is hidden);
    // no other hidden command is listed, also when its page is not open and only the saved catalog knows it.
    const known = new Map([...command.catalog, ...command.options].map((option) => [option.id, !!option.hidden]))
    for (const [id, key] of NAMES)
      if (known.has(id)) found.set(id, { title: ctx.t(key), group: found.get(id)?.group ?? "General" })
    // A hidden command that holds a key (New task, Close tab) has a row too, or its key could never be freed.
    for (const option of [...command.catalog, ...command.options]) {
      const keybind = "keybind" in option ? option.keybind : undefined
      if (!option.hidden || !option.title || option.id.startsWith("suggested.")) continue
      if (!keybind && settings.keybinds.get(option.id) === undefined) continue
      if (!found.has(option.id)) found.set(option.id, { title: option.title, group: "General" })
    }
    return new Map(
      [...found].filter(
        ([id]) =>
          id !== LEFT_OUT &&
          !gone(id) &&
          // Back and Forward have one row each: that of the command of today they stand in for.
          !found.has(commands.get(id)?.replaces ?? "") &&
          (NAMES.has(id) || !known.get(id) || !!keybindOf(id) || settings.keybinds.get(id) !== undefined),
      ),
    )
  })
  // A command this page does not list still has a name to refuse with: its own, or none worth showing (the tabs).
  const title = (id: string) =>
    list().get(id)?.title ??
    ([...command.options, ...command.catalog].find((option) => option.id === id)?.title ||
      ctx.t("vxs.settings.shortcuts.another"))
  const sections = createMemo(() => {
    const extra = [...list().keys()].filter((id) => !NAMES.has(id)).sort((a, b) => title(a).localeCompare(title(b)))
    return [
      ...BOARD.map((group) => ({
        label: language.t(group.group),
        ids: group.rows.map((row) => row[0] as string).filter((id) => list().has(id)),
      })),
      { label: ctx.t("vxs.settings.shortcuts.more"), ids: extra },
    ]
  })
  const shown = createMemo(() => {
    if (!query().trim()) return sections().filter((section) => section.ids.length)
    const all = new Map([["General" as const, [...list().keys()]]])
    const found = new Set([...filteredFor(query(), list(), all, keysOf).values()].flat())
    return sections()
      .map((section) => ({
        ...section,
        // The name of a group finds all of it, as on the board.
        ids: section.label.toLowerCase().includes(query().trim().toLowerCase())
          ? section.ids
          : section.ids.filter((id) => found.has(id)),
      }))
      .filter((section) => section.ids.length)
  })

  useKeyCapture({
    active: () => active() ?? null,
    stop,
    set: (id, keybind) => settings.keybinds.set(id, keybind),
    used,
    language,
    conflict: setConflict,
    ignoreRepeat: true,
  })
  onCleanup(() => {
    if (active()) command.keybinds(true)
  })

  let search: HTMLInputElement | undefined
  const reset = () => {
    stop()
    settings.keybinds.resetAll()
    // With nothing left to reset the button is off, which would drop the focus. The search is next to it.
    search?.focus({ preventScroll: true })
    showVxsToast({
      title: language.t("settings.shortcuts.reset.toast.title"),
      description: language.t("settings.shortcuts.reset.toast.description"),
    })
  }

  return (
    <SettingsPage title={language.t("settings.shortcuts.title")} subtitle={ctx.t("vxs.settings.shortcuts.subtitle")}>
      <div data-vxs-shortcuts>
        <div data-part="tools">
          <div data-part="search">
            <span data-part="glyph" aria-hidden="true">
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
              ref={search}
              type="search"
              autocomplete="off"
              spellcheck={false}
              placeholder={language.t("settings.shortcuts.search.placeholder")}
              aria-label={language.t("settings.shortcuts.search.placeholder")}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
          <span data-part="space" />
          <VxsButton
            kind="ghost"
            disabled={!Object.values(overrides()).some((value) => typeof value === "string")}
            onClick={reset}
          >
            {language.t("settings.shortcuts.reset.button")}
          </VxsButton>
        </div>
        <Show when={shown().length === 0}>
          <p data-part="empty" role="status">
            {language.t("settings.shortcuts.search.empty")}
          </p>
        </Show>
        <For each={shown().map((section) => section.label)}>
          {(label) => (
            <section data-part="group" data-section="vxs.settings.page.shortcuts" aria-label={label}>
              <h2 tabIndex={-1}>{label}</h2>
              <div data-part="card" role="list">
                <For each={shown().find((section) => section.label === label)?.ids}>
                  {(id) => {
                    const keys = () => keysOf(id)
                    return (
                      <div data-part="row" role="listitem">
                        <span data-part="title">{title(id)}</span>
                        <button
                          type="button"
                          data-part="key"
                          data-keybind-id={id}
                          data-unassigned={keys() ? undefined : ""}
                          aria-pressed={active() === id}
                          aria-label={
                            active() === id
                              ? ctx.t("vxs.settings.shortcuts.recording", { title: title(id) })
                              : ctx.t("vxs.settings.shortcuts.change", {
                                  title: title(id),
                                  keys: keys() || ctx.t("vxs.settings.shortcuts.unassigned"),
                                })
                          }
                          onClick={() => start(id)}
                        >
                          {active() === id
                            ? language.t("settings.shortcuts.pressKeys")
                            : keys() || language.t("settings.shortcuts.unassigned")}
                        </button>
                      </div>
                    )
                  }}
                </For>
              </div>
            </section>
          )}
        </For>
        <Show when={conflict()}>
          {(description) => (
            <div data-part="conflict" role="alert" style={overStage()}>
              <span data-part="mark" aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 12 12">
                  <rect x="2" y="2" width="8" height="8" rx="1.5" transform="rotate(45 6 6)" fill="currentColor" />
                </svg>
              </span>
              <div data-part="words">
                <div data-part="heading">{language.t("settings.shortcuts.conflict.title")}</div>
                <div data-part="description">{description()}</div>
              </div>
              <VxsIconButton
                label={ctx.t("vxs.settings.shortcuts.dismiss")}
                title={ctx.t("vxs.settings.shortcuts.dismiss")}
                onClick={() => setConflict(undefined)}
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
            </div>
          )}
        </Show>
      </div>
    </SettingsPage>
  )
}

export default defineSettingsPage({
  ...settingsEntry("shortcuts"),
  component: ShortcutsPage,
  search: [{ section: "vxs.settings.page.shortcuts", keywords: ["keyboard", "keys", "bindings", "hotkeys"] }],
})
