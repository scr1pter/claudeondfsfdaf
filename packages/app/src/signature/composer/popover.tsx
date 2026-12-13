// The "/" and "@" popover in the Signature skin (FRAME 9, BLEND 4.5): a list above the whole dock stack, as wide as
// the composer. The lists, the selection and the keys stay in components/prompt-input.tsx; the editor keeps the focus
// and this file only draws the rows. Its look is in docks.css.

import { For, Match, Show, Switch, type JSX } from "solid-js"
import { getDirectory, getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  WORKFLOW_COMMAND,
  type AtOption,
  type PromptPopoverProps,
  type SlashCommand,
} from "@/components/prompt-input/slash-popover"
import { useLanguage } from "@/context/language"

// The board's own drawings of an agent and of a file (viewBox 24, stroke 1.75).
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

export function SignaturePromptPopover(props: PromptPopoverProps) {
  const language = useLanguage()
  const badge = (cmd: SlashCommand) => {
    if (cmd.type === "builtin")
      return cmd.id === WORKFLOW_COMMAND ? language.t("vxs.composer.badge.workflow") : undefined
    if (cmd.source === "skill") return language.t("vxs.composer.badge.skill")
    if (cmd.source === "mcp") return language.t("vxs.composer.badge.mcp")
    return cmd.source === "command" ? undefined : language.t("vxs.composer.badge.custom")
  }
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
              <For each={props.atFlat.slice(0, 10)}>
                {(item) => {
                  const key = props.atKey(item)
                  const row = mention(item, props.t)
                  // An app the company denies is shown dimmed and can never be picked, by pointer or by keyboard.
                  const disabled = item.type === "app" && !!item.disabled
                  return (
                    <button
                      type="button"
                      role="option"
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
            <Show
              when={props.slashFlat.length > 0}
              fallback={<div data-slot="empty">{language.t("vxs.composer.popover.noCommands")}</div>}
            >
              <For each={props.slashFlat}>
                {(cmd) => (
                  <button
                    type="button"
                    role="option"
                    aria-selected={props.slashActive === cmd.id}
                    data-slash-id={cmd.id}
                    onClick={() => props.onSlashSelect(cmd)}
                    onPointerMove={() => props.setSlashActive(cmd.id)}
                  >
                    <span data-slot="name">/{cmd.trigger}</span>
                    <span data-slot="about">{cmd.description}</span>
                    <Show when={badge(cmd)}>
                      <span data-slot="badge">{badge(cmd)}</span>
                    </Show>
                    <Show when={props.commandKeybind(cmd.id)}>
                      <span data-slot="key">{props.commandKeybind(cmd.id)}</span>
                    </Show>
                  </button>
                )}
              </For>
            </Show>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}
