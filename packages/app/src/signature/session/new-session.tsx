// New session under the flag (Chat view=new; the first run is Onboarding step=welcome): the plain header with the
// Terminal button, the dot field, the brand tile and the headline, the composer the page hands in, and the recent
// projects under it. While the setup card shows, the column starts higher and scrolls as one, and the card stands
// where the recent projects are not needed yet. The logic stays in pages/new-session.tsx; the look is new-session.css.
import { createSignal, For, onMount, Show, type JSX, type ParentProps } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import type { PromptProject, PromptProjectController } from "@/components/prompt-project-selector"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { TerminalProvider, useTerminal } from "@/context/terminal"
import { displayName } from "@/pages/layout/helpers"
import { focusTerminalById } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { TerminalPanel } from "@/pages/session/terminal-panel"
import { homePath } from "../composer/home-path"
import { SignatureHeader } from "../header"
import { recentProjects } from "./new-session-model"

const stroke = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const

/** The engine does not answer: what the notice says and the way to try again now. */
export type OfflineNotice = { state: "offline" | "trying" | "still"; onReconnect: () => void }

export function SignatureNewSession(props: {
  /** The composer and its chips. */
  children: JSX.Element
  projects: PromptProjectController
  /** Every project the app knows, in its own order. */
  known: readonly PromptProject[]
  /** The home folder of a server, which its paths leave out. */
  home: (server?: string) => string | undefined
  /** The first run is not finished: its card stands over the composer, and the recent projects wait. */
  setup: boolean
  card: JSX.Element
  offline?: OfflineNotice
}) {
  return (
    <TerminalProvider>
      <Screen {...props} />
    </TerminalProvider>
  )
}

function Screen(props: Parameters<typeof SignatureNewSession>[0]) {
  const language = useLanguage()
  const command = useCommand()
  const terminal = useTerminal()
  const layout = useSessionLayout()
  const opened = () => layout.view().terminal.opened()
  const toggle = () => {
    const open = !opened()
    layout.view().terminal.toggle()
    const id = terminal.active()
    if (open && id) focusTerminalById(id)
  }

  // The session page's own commands are not here, so the ones that still make sense are: the terminal's two, and Open
  // Repository, which the old Home kept for the File menu and ⌘O.
  command.register("new-session", () => [
    {
      id: "terminal.toggle",
      title: language.t("command.terminal.toggle"),
      category: language.t("command.category.view"),
      keybind: "ctrl+`",
      slash: "terminal",
      onSelect: toggle,
    },
    {
      id: "terminal.new",
      title: language.t("command.terminal.new"),
      description: language.t("command.terminal.new.description"),
      category: language.t("command.category.terminal"),
      keybind: "ctrl+alt+t",
      onSelect: () => {
        if (terminal.all().length > 0) void terminal.new()
        layout.view().terminal.open()
      },
    },
    {
      id: "project.open",
      title: language.t("command.project.open"),
      category: language.t("command.category.project"),
      keybind: "mod+o",
      onSelect: () => props.projects.add(),
    },
  ])

  // The card is built once the page has landed. The models are often read while the change of page is still under way,
  // and what is built in that moment can miss it: step 1 said "done" over the buttons that sign in, and stayed so.
  const [landed, setLanded] = createSignal(false)
  onMount(() => setLanded(true))
  return (
    <NewSessionStage
      label={language.t(props.setup ? "vxs.new.setup.region" : "vxs.frame.newSession")}
      setup={props.setup}
      terminal={opened()}
      offline={props.offline}
      tools={
        <VxsChip
          kind="tool"
          icon="terminal"
          data-vector-session-tool
          data-vxs-tool="terminal"
          aria-label={language.t("command.terminal.toggle")}
          aria-pressed={opened()}
          aria-expanded={opened()}
          aria-controls="terminal-panel"
          title={[language.t("command.terminal.toggle"), command.keybind("terminal.toggle")].filter(Boolean).join("  ")}
          onClick={toggle}
        >
          {language.t("vxs.header.terminal")}
        </VxsChip>
      }
      card={<Show when={props.setup && landed()}>{props.card}</Show>}
      after={
        <Show when={!props.setup}>
          <Recents projects={props.projects} known={props.known} home={props.home} />
        </Show>
      }
      panel={<TerminalPanel />}
    >
      {props.children}
    </NewSessionStage>
  )
}

/** The screen without the composer's data, which "/" also shows while the engine has not said what is open. */
export function NewSessionStage(
  props: ParentProps<{
    label: string
    setup?: boolean
    terminal?: boolean
    offline?: OfflineNotice
    /** The header's right side. */
    tools?: JSX.Element
    /** Over the composer. */
    card?: JSX.Element
    /** Under it. */
    after?: JSX.Element
    /** Under the column, over the stage's whole width. */
    panel?: JSX.Element
  }>,
) {
  const language = useLanguage()
  return (
    <div data-vxs-new-session data-setup={props.setup ? "" : undefined} data-terminal={props.terminal ? "" : undefined}>
      <SignatureHeader kind="new">{props.tools}</SignatureHeader>
      <section data-vxs-part="new-body" aria-label={props.label}>
        <div data-vxs-part="new-field" aria-hidden="true" />
        <div data-vxs-part="new-column">
          <div data-vxs-part="new-hero">
            <span data-vxs-part="new-tile" aria-hidden="true">
              <svg width="18" height="18" {...stroke}>
                <rect x="7" y="7" width="10" height="10" rx="2.5" />
                <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
              </svg>
            </span>
            <h1>{language.t("vxs.new.headline")}</h1>
          </div>
          <div data-vxs-part="new-dock">
            {props.card}
            <Show when={props.offline}>{(offline) => <Offline {...offline()} />}</Show>
            {props.children}
          </div>
          {props.after}
        </div>
      </section>
      {props.panel}
    </div>
  )
}

/** The notice above the composer (concept 4.7): what stopped, what waits for it, and one button. */
function Offline(props: OfflineNotice) {
  const language = useLanguage()
  return (
    <div data-vxs-part="new-offline">
      <span data-slot="glyph" aria-hidden="true">
        <svg width="16" height="16" {...stroke}>
          <path d="M4 4l16 16M5 12.6a10 10 0 0 1 3.6-2.3M2.5 9a14 14 0 0 1 3-2.1M10.4 5.6A14 14 0 0 1 21.5 9M14.6 10.1a10 10 0 0 1 4.4 2.5M8.5 16a5 5 0 0 1 6.6-.4M12 19.5h.01" />
        </svg>
      </span>
      <div data-slot="text" role="status">
        <span data-slot="title">{language.t("vxs.new.offline.title")}</span>
        <span data-slot="detail">
          {language.t(props.state === "still" ? "vxs.new.offline.still" : "vxs.new.offline.detail")}
        </span>
      </div>
      <VxsButton
        kind="primary"
        data-action="reconnect"
        aria-busy={props.state === "trying" ? "true" : undefined}
        onClick={() => props.state !== "trying" && props.onReconnect()}
      >
        {language.t(props.state === "trying" ? "vxs.new.offline.trying" : "vxs.new.offline.reconnect")}
      </VxsButton>
    </div>
  )
}

/** The projects used here, then the two ways to add one. A pill picks the project the session starts in. */
function Recents(props: {
  projects: PromptProjectController
  known: readonly PromptProject[]
  home: (server?: string) => string | undefined
}) {
  const language = useLanguage()
  const shown = () => recentProjects(props.known, props.projects.selected())
  return (
    <div data-vxs-part="new-recents">
      <Show when={shown().length}>
        <span data-slot="label" id="vxs-new-recents">
          {language.t("vxs.new.recents")}
        </span>
      </Show>
      <div data-slot="pills" role="group" aria-labelledby={shown().length ? "vxs-new-recents" : undefined}>
        <For each={shown()}>
          {(project) => (
            <button
              type="button"
              data-component="vxs-new-pill"
              data-action="recent-project"
              aria-pressed={props.projects.selected() === project}
              title={[homePath(project.worktree, props.home(project.server?.key)), project.server?.name]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => props.projects.select(project)}
            >
              <span data-slot="name">{displayName(project)}</span>
            </button>
          )}
        </For>
        <button
          type="button"
          data-component="vxs-new-pill"
          data-kind="add"
          data-action="open-folder"
          onClick={() => props.projects.add()}
        >
          <span data-slot="glyph" aria-hidden="true">
            <svg width="14" height="14" {...stroke}>
              <path d="M12 5.5v13M5.5 12h13" />
            </svg>
          </span>
          {language.t("vxs.composer.project.open")}
        </button>
        <button
          type="button"
          data-component="vxs-new-pill"
          data-kind="add"
          data-action="clone-github"
          onClick={() => props.projects.clone()}
        >
          <span data-slot="glyph" aria-hidden="true">
            <svg width="14" height="14" {...stroke}>
              <path d="M12 4v10M8 10.5l4 4 4-4M5 19.5h14" />
            </svg>
          </span>
          {language.t("vxs.composer.project.clone")}
        </button>
      </div>
    </div>
  )
}
