// The "/" and "@" popover in the Signature skin (FRAME 9, BLEND 4.5; Commands board): a list above the whole dock
// stack, as wide as the composer. "/" is grouped: the rows come from signature/commands/slash-model.ts. The lists, the
// selection and the keys stay in components/prompt-input.tsx; the editor keeps the focus
// and this file only draws the rows. Its look is in docks.css.

import { createMemo, For, Match, Show, Switch, type JSX } from "solid-js"
import { getDirectory, getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import type { AtOption, PromptPopoverProps, SlashCommand } from "@/components/prompt-input/slash-popover"
import { useLanguage } from "@/context/language"
import { slashGroupLabels, type IconName } from "../commands/slash-catalogue"
import type { SlashRow } from "../commands/slash-model"

// The boards' own drawings of an agent, a file, a window and the scope (viewBox 24, stroke 1.75).
const Glyph = (props: { children: JSX.Element }) => (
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
    {props.children}
  </svg>
)
const AgentGlyph = () => (
  <Glyph>
    <rect x="7" y="7" width="10" height="10" rx="2.5" />
    <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
  </Glyph>
)
const FileGlyph = () => (
  <Glyph>
    <path d="M13.5 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8.5z" />
    <path d="M13.5 3.5v5h5" />
  </Glyph>
)
const WindowGlyph = () => (
  <Glyph>
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <path d="M3.5 9.5h17" />
  </Glyph>
)
const ScopeGlyph = () => (
  <Glyph>
    <circle cx="12" cy="12" r="7.5" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
  </Glyph>
)

/** A command's glyph. The icon set draws its window and its scope for other places, so those two are the board's. */
function CommandGlyph(props: { name: IconName }) {
  return (
    <Switch fallback={<VxsIcon name={props.name} size={14} />}>
      <Match when={props.name === "window"}>
        <WindowGlyph />
      </Match>
      <Match when={props.name === "vectorscope"}>
        <ScopeGlyph />
      </Match>
    </Switch>
  )
}

const grouped = (cmd: SlashCommand): cmd is SlashRow => "group" in cmd

/** What a mention row shows: its glyph, its name, and where it is or what it does. */
function mention(item: AtOption, t: (key: string) => string) {
  if (item.type === "computer")
    return {
      glyph: <VxsIcon name="hands" size={14} />,
      name: item.display,
      about: item.description && t(item.description),
    }
  if (item.type === "app") {
    return {
      glyph: item.icon ? <img src={item.icon} alt="" width="14" height="14" /> : <VxsIcon name="hands" size={14} />,
      name: item.display,
      about: item.disabled && t(item.disabled),
    }
  }
  if (item.type === "agent") return { glyph: <AgentGlyph />, name: item.name, about: item.description }
  if (item.type === "resource" || item.type === "reference")
    return { glyph: <FileGlyph />, name: item.name, about: item.description }
  if (item.path.endsWith("/")) return { glyph: <FileGlyph />, name: item.path, about: undefined }
  return { glyph: <FileGlyph />, name: getFilename(item.path), about: getDirectory(item.path).replace(/\/$/, "") }
}

/** A row's element id, which the editor names in `aria-activedescendant` while it keeps the focus. */
export const slashOptionID = (list: string | undefined, row: string) => `${list}-${row}`
/** The same for a mention. A path may hold spaces, which an id may not. */
export const atOptionID = (list: string | undefined, key: string) => `${list}-${encodeURIComponent(key)}`
/** The mentions drawn, of all that match. */
export const AT_ROWS = 10

export function SignaturePromptPopover(props: PromptPopoverProps) {
  const language = useLanguage()
  const rows = createMemo(() => props.slashFlat.filter(grouped))
  const groups = createMemo(() => [...new Set(rows().map((row) => row.group))])
  return (
    <Show when={props.popover}>
      <div
        id={props.id}
        ref={(el) => {
          if (props.popover === "slash") props.setSlashPopoverRef(el)
        }}
        role="listbox"
        aria-label={language.t(
          props.popover === "slash" ? "vxs.composer.popover.commands" : "vxs.composer.popover.mentions",
        )}
        data-vxs="popover"
        data-vxs-composer="popover"
        data-list={props.popover}
        data-expanded=""
        // A press on a row must not take the focus from the editor.
        onMouseDown={(event) => event.preventDefault()}
      >
        <Switch>
          <Match when={props.popover === "at"}>
            <Show
              when={props.atFlat.length > 0}
              fallback={<div data-slot="empty">{language.t("vxs.composer.popover.noResults")}</div>}
            >
              <For each={props.atFlat.slice(0, AT_ROWS)}>
                {(item) => {
                  const key = props.atKey(item)
                  const row = mention(item, props.t)
                  // An app the company denies is shown dimmed and can never be picked, by pointer or by keyboard.
                  const disabled = item.type === "app" && !!item.disabled
                  return (
                    <button
                      type="button"
                      role="option"
                      tabIndex={-1}
                      id={atOptionID(props.id, key)}
                      aria-selected={props.atActive === key}
                      aria-disabled={disabled}
                      disabled={disabled}
                      data-computer-row={item.type === "computer" ? "feature" : item.type === "app" ? "app" : undefined}
                      onClick={() => {
                        if (!disabled) props.onAtSelect(item)
                      }}
                      onPointerMove={() => props.setAtActive(key)}
                    >
                      <span data-slot="glyph" aria-hidden="true">
                        {row.glyph}
                      </span>
                      <span data-slot="name">{row.name}</span>
                      <Show when={row.about}>
                        <span data-slot="about">{row.about}</span>
                      </Show>
                    </button>
                  )
                }}
              </For>
            </Show>
          </Match>
          <Match when={props.popover === "slash"}>
            <For each={groups()} fallback={<div data-slot="none">{language.t("vxs.commands.none")}</div>}>
              {(group) => (
                <div role="group" aria-labelledby={`${props.id}-${group}`}>
                  <div id={`${props.id}-${group}`} data-slot="heading">
                    {language.t(slashGroupLabels[group])}
                  </div>
                  <For each={rows().filter((row) => row.group === group)}>
                    {(row) => (
                      <button
                        type="button"
                        role="option"
                        tabIndex={-1}
                        id={slashOptionID(props.id, row.id)}
                        aria-selected={props.slashActive === row.id}
                        aria-disabled={row.blocked}
                        data-slash-id={row.id}
                        onClick={() => props.onSlashSelect(row)}
                        onPointerMove={() => props.setSlashActive(row.id)}
                      >
                        <span data-slot="glyph" aria-hidden="true">
                          <Show when={row.glyph}>{(name) => <CommandGlyph name={name()} />}</Show>
                        </span>
                        <span data-slot="name">{row.trigger ? `/${row.trigger}` : row.title}</span>
                        <span data-slot="about">{row.description}</span>
                        <Show when={row.badge}>
                          <span data-slot="badge">{row.badge}</span>
                        </Show>
                        <Show when={row.note}>
                          <span data-slot="note">{row.note}</span>
                        </Show>
                        <Show when={row.key && props.commandKeybind(row.key)}>
                          {(keys) => <span data-slot="key">{keys()}</span>}
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              )}
            </For>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}
