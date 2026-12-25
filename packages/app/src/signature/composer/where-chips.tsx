// The where group of the composer's chips row (FRAME 8.1): the host button, the project chip and, on a new session
// while the row has room, the branch chip. `SignatureWhere` is what PromptInput shows when a page passes no `where`
// of its own; a page that owns more state (the worktree choice, its own project picker) composes the three chips.

import {
  For,
  Show,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  on,
  onCleanup,
  untrack,
  useContext,
  type JSX,
} from "solid-js"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { PromptProjectController } from "@/components/prompt-project-selector"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { isLoopbackServerUrl, serverName, ServerConnection, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { displayName } from "@/pages/layout/helpers"
import { LocalStatusPill } from "@/features/local/status-pill"
import { showToast } from "@/utils/toast"
import { ChipMenuRadioItem } from "./chip-menu"
import type { CloudPlace } from "./cloud-place"
import { homePath } from "./home-path"
import { useChipRow } from "./chip-row"

const stroke = {
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": "true",
} as const

const Chevron = () => (
  <span data-slot="chevron" aria-hidden="true">
    <VxsIcon name="chevron-down" size={12} />
  </span>
)

const BranchGlyph = (props: { size: number }) => (
  <svg width={props.size} height={props.size} viewBox="0 0 24 24" {...stroke}>
    <circle cx="7" cy="5.5" r="2" />
    <circle cx="7" cy="18.5" r="2" />
    <circle cx="17" cy="7.5" r="2" />
    <path d="M7 7.5v9M17 9.5c0 3.5-2.5 4.5-6 5L7 16" />
  </svg>
)

function HostGlyph(props: { cloud?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
      <Show
        when={props.cloud}
        fallback={
          <>
            <rect x="5" y="5" width="14" height="10" rx="2" />
            <path d="M3 19h18" />
          </>
        }
      >
        <path d="M7 18.5a4.5 4.5 0 0 1-.4-8.98 5.5 5.5 0 0 1 10.6 1.1A3.9 3.9 0 0 1 17 18.5z" />
        <rect x="9.25" y="12" width="5.5" height="3.5" rx="0.8" />
      </Show>
    </svg>
  )
}

/** How a host is named: the computer the app runs on is "This Mac" (or "This computer"), any other by its own name. */
export function useHostName() {
  const language = useLanguage()
  const platform = usePlatform()
  return (server: ServerConnection.Any) => {
    const local = server.type === "sidecar" || (server.type === "http" && isLoopbackServerUrl(server.http.url))
    const mac = platform.os ? platform.os === "macos" : /mac/i.test(navigator.platform)
    if (!local) return { local, mac: false, label: serverName(server) }
    return { local, mac, label: language.t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer") }
  }
}

/** Each server's own home folder, which its paths leave out; without a server, the one this page is on. */
export function useHomes() {
  const global = useGlobal()
  const server = useServer()
  const serverSync = useServerSync()
  return (key?: string) => {
    const conn = key ? server.list.find((entry) => ServerConnection.key(entry) === key) : undefined
    return (conn ? global.ensureServerCtx(conn).sync : serverSync()).data.path.home
  }
}

/**
 * The host this composer runs on. Its menu names it and, in a session, offers the move to a cloud computer. While Vector
 * Local is on it has a lock, and opens what this session sent (model-picker/sent.tsx).
 */
export function HostChip(props: {
  /** Left out where the cloud computer is not offered (an agent's own session). */
  cloud?: CloudPlace
  /** A conversation, which a job can also be started from under the rows. */
  session?: boolean
}) {
  const language = useLanguage()
  const serverSDK = useServerSDK()
  const hostName = useHostName()
  const global = useGlobal()
  const host = createMemo(() => hostName(serverSDK().server))
  const chosen = () => props.cloud?.chosen() === true
  // The menu's rows stay with where a message goes; a run this conversation started shows on the chip alone.
  const cloud = () => chosen() || props.cloud?.running() === true
  const label = () => (cloud() ? language.t("vxs.composer.host.cloud") : host().label)
  const online = () => global.servers.health[ServerConnection.key(serverSDK().server)]?.healthy !== false
  const row = useChipRow()
  const local = () => row?.local()
  // The reader itself, not an accessor of <Show>: the pill's effects can still read it when the status is gone again.
  const reader = () => (local()?.reader.status()?.policy.enabled ? local()?.reader : undefined)
  const menu = () => (
    <VxsMenu placement="top-start" modal={false}>
      <VxsTooltip label={label()} placement="top">
        <VxsMenuTrigger
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-chip="host"
          data-action="prompt-host"
          aria-label={label()}
        >
          <HostGlyph cloud={cloud() || !host().local} />
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent data-vxs-chips="host" width={240} label={language.t("vxs.composer.host.menu")}>
        <VxsMenuRadioGroup
          value={chosen() ? "cloud" : "current"}
          onChange={(value) => props.cloud?.choose(value === "cloud")}
        >
          <VxsMenuHeading>{language.t("vxs.composer.host.heading")}</VxsMenuHeading>
          <ChipMenuRadioItem
            value="current"
            plain
            icon={<HostGlyph cloud={!host().local} />}
            meta={language.t(online() ? "vxs.composer.host.ready" : "vxs.tree.host.offline")}
          >
            {host().label}
          </ChipMenuRadioItem>
          <Show when={props.cloud?.shown()}>
            <ChipMenuRadioItem
              value="cloud"
              plain
              icon={<HostGlyph cloud />}
              meta={props.cloud?.blocked() ? undefined : language.t("vxs.composer.host.ready")}
              disabled={!!props.cloud?.blocked()}
            >
              {language.t("vxs.composer.host.cloud")}
            </ChipMenuRadioItem>
            <Show when={props.cloud?.blocked()}>{(note) => <p data-slot="note">{note()}</p>}</Show>
          </Show>
        </VxsMenuRadioGroup>
        <Show when={props.session && props.cloud?.shown()}>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => props.cloud?.choose(true)}>{language.t("vxs.composer.host.move")}</VxsMenuItem>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
  return (
    <Show when={reader()} fallback={menu()} keyed>
      {(reader) => (
        <LocalStatusPill
          reader={reader}
          sessionID={local()?.sessionID}
          sessionTitle={local()?.sessionTitle}
          place={{
            label: label(),
            here: host().label,
            glyph: <HostGlyph cloud={cloud() || !host().local} />,
            cloud: props.cloud,
          }}
        />
      )}
    </Show>
  )
}

/** "Reveal in Finder" for a repository on this computer: another one's folder, or a WSL distro's, is not in it. */
export function RevealRow(props: { path: string }) {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  return (
    <Show when={ServerConnection.local(serverSDK().server) ? platform.openPath : undefined}>
      {(open) => (
        <VxsMenuItem
          onSelect={() =>
            void open()(props.path).catch((error: unknown) =>
              showToast({
                variant: "error",
                title: language.t("common.requestFailed"),
                description: error instanceof Error ? error.message : String(error),
              }),
            )
          }
        >
          {language.t(`vxs.composer.project.reveal.${platform.os ?? "macos"}`)}
        </VxsMenuItem>
      )}
    </Show>
  )
}

/** A session's project: its name, with the path and what can be done with the folder in the menu. */
export function ProjectChip() {
  const language = useLanguage()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const row = useChipRow()
  // A folder that is no repository belongs to the "global" project, whose own folder is "/".
  const project = createMemo(() => {
    const current = sync().project
    return current && current.id !== "global" ? current : { worktree: sdk().directory }
  })
  const root = createMemo(() => project().worktree)
  const name = createMemo(() => displayName(project()))
  const path = createMemo(() => homePath(root(), serverSync().data.path.home))
  createEffect(() => row?.setWhere("project", name()))
  onCleanup(() => row?.setWhere("project", undefined))
  return (
    <VxsMenu placement="top-start" modal={false}>
      <VxsTooltip label={language.t("vxs.composer.project.title", { path: path() })} placement="top">
        <VxsMenuTrigger
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-chip="project"
          data-action="prompt-project"
          data-cc={row?.fit().project === "quiet" ? "" : undefined}
          aria-label={language.t("vxs.composer.project.aria", { name: name() })}
        >
          <span data-slot="label">{name()}</span>
          <Chevron />
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent data-vxs-chips="project" width={240} label={language.t("vxs.composer.project.menu")}>
        <div data-vxs-chips="project-head">
          <span data-slot="name">{name()}</span>
          <span data-slot="path">{path()}</span>
        </div>
        <VxsMenuSeparator />
        <RevealRow path={root()} />
        <VxsMenuItem onSelect={() => void navigator.clipboard.writeText(root())}>
          {language.t("vxs.composer.project.copy")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** How a "Start from" row takes part in the picker's one list. */
const PickerMark = createContext<{ id: (key: string) => string; marked: (key: string) => "" | undefined }>()

/** A new session's project: the chip opens the picker, with search, every known project and the two ways to add one. */
export function ProjectPickerChip(props: {
  controller: PromptProjectController
  /** The "Start from" rows, shown in the picker while the branch chip does not fit in the row. */
  startFrom?: JSX.Element
}) {
  const language = useLanguage()
  const server = useServer()
  const serverSDK = useServerSDK()
  const home = useHomes()
  const row = useChipRow()
  const hostName = useHostName()
  const name = createMemo(() => {
    const selected = props.controller.selected()
    return selected ? displayName(selected) : language.t("vxs.composer.project.choose")
  })
  createEffect(() => row?.setWhere("project", name()))
  onCleanup(() => row?.setWhere("project", undefined))
  // The row Enter takes. The controller knows which one that is; it shows once an arrow key or the search chose it, and
  // before that it is the checked row. With no repository chosen and nothing typed there is none, and Enter does nothing.
  const list = createUniqueId()
  const [moved, setMoved] = createSignal(false)
  const active = () => {
    if (moved()) return props.controller.active()
    const selected = props.controller.selected()
    return selected ? props.controller.projectKey(selected) : ""
  }
  const marked = (key: string) => (moved() && active() === key ? "" : undefined)
  const rowID = (key: string) => `${list}-${key.replace(/[^\w-]/g, (char) => `_${char.charCodeAt(0)}`)}`
  createEffect(on(props.controller.open, () => setMoved(false)))
  const rowsShown = () => [
    ...(document
      .getElementById(list)
      ?.querySelectorAll<HTMLElement>('[data-component="vxs-picker-row"]:not(:disabled)') ?? []),
  ]
  // The arrow keys walk every row the picker shows, "Start from" and the ways to add one with it. From the field the
  // keyboard stays in the field; a row reached with Tab hands the focus on.
  const move = (event: KeyboardEvent) => {
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || event.altKey || event.metaKey) return
    event.preventDefault()
    const rows = rowsShown()
    const step = event.key === "ArrowDown" ? 1 : -1
    const focused = rows.findIndex((item) => item === document.activeElement)
    const at = focused === -1 ? rows.findIndex((item) => item.dataset.optionKey === active()) : focused
    const next = rows[at === -1 && step === -1 ? rows.length - 1 : (at + step + rows.length) % rows.length]
    if (!next) return
    props.controller.setActive(next.dataset.optionKey ?? "")
    setMoved(true)
    // Without a field to stay in, the focus goes along, or Enter would do nothing.
    if (focused !== -1 || small()) return next.focus()
    next.scrollIntoView({ block: "nearest" })
  }
  // Nothing has been opened yet: the list says so, and there is nothing to search (Onboarding board).
  const empty = () => props.controller.search() === "" && props.controller.projects().length === 0
  // One repository alone needs no search either (same board).
  const small = () => props.controller.search() === "" && props.controller.projects().length <= 1
  // Projects sit under the host they are on, one heading per host, as the board lists them.
  const groups = createMemo(() => {
    const projects = props.controller.projects()
    const servers = props.controller.servers()
    if (servers.length <= 1) return projects.length ? [{ host: hostName(serverSDK().server), projects }] : []
    return servers
      .map((item) => {
        const conn = server.list.find((entry) => ServerConnection.key(entry) === item?.key)
        return {
          host: conn ? hostName(conn) : { local: false, mac: false, label: item?.name ?? "" },
          projects: projects.filter((project) => project.server?.key === item?.key),
        }
      })
      .filter((group) => group.projects.length)
  })
  const addKey = () => {
    const servers = props.controller.servers()
    return props.controller.actionKey(servers.length > 1 ? undefined : servers[0]?.key)
  }
  return (
    <VxsPopover placement="top-start" gutter={6} open={props.controller.open()} onOpenChange={props.controller.setOpen}>
      <VxsTooltip label={language.t("vxs.composer.project.choose")} placement="top">
        <VxsPopoverTrigger
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-chip="project"
          data-action="prompt-project"
          data-cc={row?.fit().project === "quiet" ? "" : undefined}
          data-missing={props.controller.selected() ? undefined : ""}
          aria-label={props.controller.selected() ? language.t("vxs.composer.project.aria", { name: name() }) : name()}
          // The picker is drawn a moment before its field has the focus. An arrow key pressed then is for the picker.
          onKeyDown={(event: KeyboardEvent) => {
            if (props.controller.open()) move(event)
          }}
        >
          <span data-slot="label">{name()}</span>
          <Chevron />
        </VxsPopoverTrigger>
      </VxsTooltip>
      <VxsPopoverContent
        width={small() ? 240 : 320}
        data-vxs-chips="projects"
        data-empty={small() ? "" : undefined}
        aria-label={language.t("vxs.composer.project.choose")}
        id={list}
        onKeyDown={move}
      >
        <Show when={!small()}>
          <input
            ref={props.controller.setSearchRef}
            data-slot="search"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="dialog"
            aria-expanded="true"
            aria-controls={list}
            aria-activedescendant={active() ? rowID(active()) : undefined}
            placeholder={language.t("vxs.composer.project.search")}
            aria-label={language.t("vxs.composer.project.search")}
            value={props.controller.search()}
            onInput={(event) => {
              props.controller.setSearch(event.currentTarget.value)
              setMoved(event.currentTarget.value.trim() !== "")
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.isComposing) return
              event.preventDefault()
              if (!active()) return
              const project = moved() ? props.controller.activeProject() : props.controller.selected()
              if (project) return props.controller.select(project)
              rowsShown()
                .find((item) => item.dataset.optionKey === active())
                ?.click()
            }}
          />
        </Show>
        <div data-slot="list">
          <Show when={empty()}>
            <div data-slot="group">{hostName(serverSDK().server).label}</div>
            <div data-slot="none">{language.t("vxs.composer.project.none")}</div>
          </Show>
          <For each={groups()}>
            {(group) => (
              <>
                <div data-slot="group">
                  <Show when={!small()}>
                    <HostGlyph cloud={!group.host.local} />
                  </Show>
                  {group.host.label}
                </div>
                <For each={group.projects}>
                  {(project) => (
                    <button
                      type="button"
                      data-component="vxs-picker-row"
                      data-focus-ring="inset"
                      data-slot="row"
                      id={rowID(props.controller.projectKey(project))}
                      data-option-key={props.controller.projectKey(project)}
                      data-active={marked(props.controller.projectKey(project))}
                      aria-pressed={props.controller.selected() === project}
                      onClick={() => props.controller.select(project)}
                    >
                      <span data-slot="name">{displayName(project)}</span>
                      <span data-slot="path">{homePath(project.worktree, home(project.server?.key))}</span>
                      <Show when={props.controller.selected() === project}>
                        <span data-slot="check" aria-hidden="true">
                          <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
                            <path d="M5.5 12.5l4 4 9-9" />
                          </svg>
                        </span>
                      </Show>
                    </button>
                  )}
                </For>
              </>
            )}
          </For>
        </div>
        <PickerMark.Provider value={{ id: rowID, marked }}>{props.startFrom}</PickerMark.Provider>
        <div data-slot="rule" />
        <button
          type="button"
          data-component="vxs-picker-row"
          data-focus-ring="inset"
          data-slot="action"
          id={rowID(addKey())}
          data-option-key={addKey()}
          data-active={marked(addKey())}
          onClick={() => props.controller.add()}
        >
          <span data-slot="glyph" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
              <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          {language.t("vxs.composer.project.open")}
        </button>
        <Show when={props.controller.canClone()}>
          <button
            type="button"
            data-component="vxs-picker-row"
            data-focus-ring="inset"
            data-slot="action"
            id={rowID(props.controller.cloneKey)}
            data-option-key={props.controller.cloneKey}
            data-active={marked(props.controller.cloneKey)}
            onClick={() => props.controller.clone()}
          >
            <span data-slot="glyph" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
                <path d="M12 4v10M8 10.5l4 4 4-4M5 19.5h14" />
              </svg>
            </span>
            {language.t("vxs.composer.project.clone")}
          </button>
        </Show>
      </VxsPopoverContent>
    </VxsPopover>
  )
}

/**
 * Where a new session starts: the local checkout, a new worktree or one that exists already. `main` and `create` are
 * the page's own values, any other is a worktree's folder. `branches` lists what the checkout can be on; picking one
 * switches it, as the header's branch chip does. Without it only the current branch shows.
 */
export type StartFrom = {
  value: string
  onChange: (value: string) => void
  worktrees?: readonly string[]
  /** Resets or deletes a worktree, for the folders that are there; the rows show after a right click on the worktree's. */
  manage?: { folders: readonly string[]; reset: (folder: string) => void; remove: (folder: string) => void }
  branches?: readonly { name: string; disabled?: boolean }[]
  onBranch?: (name: string) => void
  /** The branch switch under way, which a message waits for; false when it failed. */
  switching?: () => Promise<boolean> | undefined
  /** Why no other branch can be picked now. */
  note?: string
  /** The menu opened: the time to read the branches. */
  onOpen?: () => void
}

/** The rows both the branch chip's menu and the project picker show: the branches, then the folder to work in. */
function startRows(props: { branch: string; start?: StartFrom }) {
  // By name and with the current one first, so its row is the same one in the same place, and keeps the focus, when the
  // list arrives after the menu has opened.
  const branches = () => [
    props.branch,
    ...(props.start?.branches ?? []).map((item) => item.name).filter((name) => name !== props.branch),
  ]
  const disabled = (name: string) => props.start?.branches?.find((item) => item.name === name)?.disabled
  const places = () => props.start?.worktrees ?? []
  const place = () => {
    const value = props.start?.value ?? "main"
    return value === "create" || places().includes(value) ? value : "main"
  }
  // The worktree whose Reset and Delete the list shows: a right click, or the keyboard's menu key, on its row, as in
  // today's "Run session in" menu.
  const [managed, setManaged] = createSignal<string>()
  const manage = (folder: string) => (event: MouseEvent) => {
    if (!props.start?.manage?.folders.includes(folder)) return
    event.preventDefault()
    setManaged((current) => (current === folder ? undefined : folder))
  }
  return { branches, disabled, places, place, managed, manage, unmanage: () => setManaged(undefined) }
}

/** A new session's branch. The chip shows only while the whole row fits with it (FRAME 8.4). */
export function BranchChip(props: { branch: string; start?: StartFrom }) {
  const language = useLanguage()
  const row = useChipRow()
  const rows = startRows(props)
  // A new worktree is not on the branch it starts from, so the chip names the choice.
  const label = () => (rows.place() === "create" ? language.t("vxs.composer.branch.new") : props.branch)
  createEffect(() => row?.setWhere("branch", label()))
  onCleanup(() => row?.setWhere("branch", undefined))
  return (
    <Show when={row?.fit().branch ?? true}>
      <VxsMenu
        placement="top-start"
        modal={false}
        onOpenChange={(open) => {
          if (!open) return
          rows.unmanage()
          props.start?.onOpen?.()
        }}
      >
        <VxsTooltip label={language.t("vxs.composer.branch.title")} placement="top">
          <VxsMenuTrigger
            type="button"
            data-component="vxs-chip"
            data-kind="blend"
            data-chip="branch"
            data-action="prompt-branch"
          >
            <span data-slot="glyph" aria-hidden="true">
              <BranchGlyph size={12} />
            </span>
            <span data-slot="label">{label()}</span>
            <Chevron />
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent data-vxs-chips="branch" width={240} label={language.t("vxs.composer.branch.menu")}>
          <VxsMenuRadioGroup
            data-slot="branches"
            value={props.branch}
            onChange={(name) => name !== props.branch && props.start?.onBranch?.(name)}
          >
            <VxsMenuHeading>{language.t("vxs.composer.branch.heading")}</VxsMenuHeading>
            <For each={rows.branches()}>
              {(name) => (
                <ChipMenuRadioItem value={name} disabled={rows.disabled(name)} data-row="mono">
                  {name}
                </ChipMenuRadioItem>
              )}
            </For>
          </VxsMenuRadioGroup>
          <Show when={props.start?.note}>{(note) => <p data-slot="note">{note()}</p>}</Show>
          <Show when={props.start}>
            {(start) => (
              <>
                <VxsMenuSeparator />
                <VxsMenuRadioGroup value={rows.place()} onChange={start().onChange}>
                  <ChipMenuRadioItem value="main">{language.t("vxs.composer.branch.local")}</ChipMenuRadioItem>
                  <For each={rows.places()}>
                    {(folder) => (
                      <>
                        <ChipMenuRadioItem value={folder} onContextMenu={rows.manage(folder)}>
                          {getFilename(folder)}
                        </ChipMenuRadioItem>
                        <Show when={rows.managed() === folder && start().manage}>
                          {(manage) => (
                            <>
                              <VxsMenuItem data-row="manage" onSelect={() => manage().reset(folder)}>
                                {language.t("workspace.reset.title")}
                              </VxsMenuItem>
                              <VxsMenuItem data-row="manage" danger onSelect={() => manage().remove(folder)}>
                                {language.t("workspace.delete.title")}
                              </VxsMenuItem>
                            </>
                          )}
                        </Show>
                      </>
                    )}
                  </For>
                  <ChipMenuRadioItem value="create">{language.t("vxs.composer.branch.worktree")}</ChipMenuRadioItem>
                </VxsMenuRadioGroup>
              </>
            )}
          </Show>
        </VxsMenuContent>
      </VxsMenu>
    </Show>
  )
}

/** The same choice inside the project picker, for a row too narrow for the branch chip (Chat 1147 to 1158). */
export function StartFromRows(props: { branch: string; start: StartFrom; onDone: () => void }) {
  const language = useLanguage()
  const row = useChipRow()
  const rows = startRows(props)
  // Read only where the rows show: with room for the branch chip, its own menu reads them.
  const shown = createMemo(() => !!row && !row.fit().branch)
  createEffect(() => shown() && untrack(() => props.start.onOpen?.()))
  const mark = useContext(PickerMark)
  const Row = (item: {
    key: string
    checked: boolean
    mono?: boolean
    disabled?: boolean
    label: string
    pick: () => void
    onContextMenu?: (event: MouseEvent) => void
  }) => (
    <button
      type="button"
      aria-pressed={item.checked}
      onContextMenu={(event) => item.onContextMenu?.(event)}
      disabled={item.disabled}
      data-component="vxs-picker-row"
      data-focus-ring="inset"
      data-slot="start"
      id={mark?.id(item.key)}
      data-option-key={item.key}
      data-active={mark?.marked(item.key)}
      data-mono={item.mono ? "" : undefined}
      onClick={() => {
        item.pick()
        props.onDone()
      }}
    >
      <span data-slot="name">{item.label}</span>
      <Show when={item.checked}>
        <span data-slot="check" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
            <path d="M5.5 12.5l4 4 9-9" />
          </svg>
        </span>
      </Show>
    </button>
  )
  /** Under a worktree's row: what can be done with it. Its question gives the focus back to the message box. */
  const Act = (item: { key: string; label: string; danger?: boolean; act: () => void }) => (
    <button
      type="button"
      data-component="vxs-picker-row"
      data-focus-ring="inset"
      data-slot="start"
      data-manage={item.danger ? "danger" : ""}
      id={mark?.id(item.key)}
      data-option-key={item.key}
      data-active={mark?.marked(item.key)}
      onClick={() => {
        props.onDone()
        item.act()
      }}
    >
      <span data-slot="name">{item.label}</span>
    </button>
  )
  return (
    <Show when={shown()}>
      <div data-slot="rule" />
      <div data-slot="starts" role="group" aria-label={language.t("vxs.composer.branch.heading")}>
        <div data-slot="group" data-start>
          <BranchGlyph size={14} />
          {language.t("vxs.composer.branch.heading")}
        </div>
        <For each={rows.branches()}>
          {(name) => (
            <Row
              key={`branch:${name}`}
              mono
              checked={name === props.branch}
              disabled={rows.disabled(name)}
              label={name}
              pick={() => name !== props.branch && props.start.onBranch?.(name)}
            />
          )}
        </For>
        <Show when={props.start.note}>{(note) => <p data-slot="note">{note()}</p>}</Show>
      </div>
      <div data-slot="rule" data-tight />
      <div data-slot="places" role="group" aria-label={language.t("vxs.composer.branch.title")}>
        <Row
          key="place:main"
          checked={rows.place() === "main"}
          label={language.t("vxs.composer.branch.local")}
          pick={() => props.start.onChange("main")}
        />
        <For each={rows.places()}>
          {(folder) => (
            <>
              <Row
                key={`place:${folder}`}
                checked={rows.place() === folder}
                label={getFilename(folder)}
                pick={() => props.start.onChange(folder)}
                onContextMenu={rows.manage(folder)}
              />
              <Show when={rows.managed() === folder && props.start.manage}>
                {(manage) => (
                  <>
                    <Act
                      key={`reset:${folder}`}
                      label={language.t("workspace.reset.title")}
                      act={() => manage().reset(folder)}
                    />
                    <Act
                      key={`delete:${folder}`}
                      danger
                      label={language.t("workspace.delete.title")}
                      act={() => manage().remove(folder)}
                    />
                  </>
                )}
              </Show>
            </>
          )}
        </For>
        <Row
          key="place:create"
          checked={rows.place() === "create"}
          label={language.t("vxs.composer.branch.worktree")}
          pick={() => props.start.onChange("create")}
        />
      </div>
    </Show>
  )
}

/** The where group a session's composer shows by itself. A new session passes its own chips (new-session-page.tsx). */
export function SignatureWhere(props: { cloud: CloudPlace }) {
  return (
    <>
      <HostChip cloud={props.cloud} session />
      <ProjectChip />
    </>
  )
}
