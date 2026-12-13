// The where group of the composer's chips row (FRAME 8.1): the host button, the project chip and, on a new session
// while the row has room, the branch chip. `SignatureWhere` is what PromptInput shows when a page passes no `where`
// of its own; a page that owns more state (the worktree choice, its own project picker) composes the three chips.

import { For, Show, createEffect, createMemo, onCleanup, type JSX } from "solid-js"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { getFilename } from "@vectordevai/core/util/path"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { createPromptProjectController, type PromptProjectController } from "@/components/prompt-project-selector"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { isLoopbackServerUrl, serverName } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { DialogRunOnCloudComputer, type HostedComputer } from "@/features/cloud/hosted/hosted-composer"
import { displayName } from "@/pages/layout/helpers"
import { createPromptProjectControls } from "@/pages/session/composer/session-composer-controls"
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

/** A path as people write it: the home directory becomes `~`. */
export function homePath(path: string, home: string | undefined) {
  if (!home || !path.startsWith(home)) return path
  return `~${path.slice(home.length)}`
}

/** The host this composer runs on. Its menu names it and, in a session, offers the move to a cloud computer. */
export function HostChip(props: {
  /** Left out where there is no session to move (a new session). */
  computer?: HostedComputer
  prompt?: () => string
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const serverSDK = useServerSDK()
  const dialog = useDialog()
  const local = createMemo(() => {
    const server = serverSDK().server
    return server.type === "sidecar" || (server.type === "http" && isLoopbackServerUrl(server.http.url))
  })
  const label = createMemo(() => {
    if (!local()) return serverName(serverSDK().server)
    const mac = platform.os ? platform.os === "macos" : /mac/i.test(navigator.platform)
    return language.t(mac ? "vxs.composer.host.mac" : "vxs.composer.host.computer")
  })
  return (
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
          <HostGlyph cloud={!local()} />
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent width={240} label={language.t("vxs.composer.host.menu")}>
        <VxsMenuRadioGroup value="current">
          <VxsMenuHeading>{language.t("vxs.composer.host.heading")}</VxsMenuHeading>
          <VxsMenuRadioItem
            value="current"
            icon={<HostGlyph cloud={!local()} />}
            meta={language.t("vxs.composer.host.ready")}
          >
            {label()}
          </VxsMenuRadioItem>
        </VxsMenuRadioGroup>
        <Show when={props.computer?.shown() ? props.computer : undefined}>
          {(computer) => (
            <>
              <VxsMenuSeparator />
              <VxsMenuItem
                icon={<HostGlyph cloud />}
                onSelect={() =>
                  void dialog.show(() => (
                    <DialogRunOnCloudComputer computer={computer()} prompt={props.prompt?.() ?? ""} />
                  ))
                }
              >
                {language.t("vxs.composer.host.move")}
              </VxsMenuItem>
            </>
          )}
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** A session's project: its name, with the path and what can be done with the folder in the menu. */
export function ProjectChip() {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const row = useChipRow()
  const root = createMemo(() => sync().project?.worktree ?? sdk().directory)
  const name = createMemo(() => {
    const project = sync().project
    return project ? displayName(project) : getFilename(root()) || root()
  })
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
          aria-label={language.t("vxs.composer.project.aria", { name: name() })}
        >
          <span data-slot="label">{name()}</span>
          <Chevron />
        </VxsMenuTrigger>
      </VxsTooltip>
      <VxsMenuContent width={240} label={language.t("vxs.composer.project.menu")}>
        <div data-vxs-chips="project-head">
          <span data-slot="name">{name()}</span>
          <span data-slot="path">{path()}</span>
        </div>
        <VxsMenuSeparator />
        <Show when={platform.openPath}>
          {(open) => (
            <VxsMenuItem onSelect={() => void open()(root())}>
              {language.t(`vxs.composer.project.reveal.${platform.os ?? "macos"}`)}
            </VxsMenuItem>
          )}
        </Show>
        <VxsMenuItem onSelect={() => void navigator.clipboard.writeText(root())}>
          {language.t("vxs.composer.project.copy")}
        </VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** A new session's project: the chip opens the picker, with search, every known project and the two ways to add one. */
export function ProjectPickerChip(props: {
  controller: PromptProjectController
  /** The "Start from" rows, shown in the picker while the branch chip does not fit in the row. */
  startFrom?: JSX.Element
}) {
  const language = useLanguage()
  const serverSync = useServerSync()
  const row = useChipRow()
  const name = createMemo(() => {
    const selected = props.controller.selected()
    return selected ? displayName(selected) : language.t("vxs.composer.project.choose")
  })
  createEffect(() => row?.setWhere("project", name()))
  onCleanup(() => row?.setWhere("project", undefined))
  const groups = createMemo(() => {
    const servers = props.controller.servers()
    if (servers.length <= 1) return [{ name: undefined, projects: props.controller.projects() }]
    return servers.map((server) => ({
      name: server?.name,
      projects: props.controller.projects().filter((project) => project.server?.key === server?.key),
    }))
  })
  return (
    <VxsPopover placement="top-start" gutter={6} open={props.controller.open()} onOpenChange={props.controller.setOpen}>
      <VxsTooltip label={language.t("vxs.composer.project.choose")} placement="top">
        <VxsPopoverTrigger
          type="button"
          data-component="vxs-chip"
          data-kind="blend"
          data-chip="project"
          data-action="prompt-project"
          aria-label={language.t("vxs.composer.project.aria", { name: name() })}
        >
          <span data-slot="label">{name()}</span>
          <Chevron />
        </VxsPopoverTrigger>
      </VxsTooltip>
      <VxsPopoverContent width={320} data-vxs-chips="projects" aria-label={language.t("vxs.composer.project.choose")}>
        <input
          ref={props.controller.setSearchRef}
          data-slot="search"
          type="text"
          placeholder={language.t("vxs.composer.project.search")}
          aria-label={language.t("vxs.composer.project.search")}
          value={props.controller.search()}
          onInput={(event) => props.controller.setSearch(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            const first = props.controller.projects()[0]
            if (!first) return
            event.preventDefault()
            props.controller.select(first)
          }}
        />
        <div data-slot="list">
          <For each={groups()}>
            {(group) => (
              <>
                <Show when={group.name}>
                  <div data-slot="group">
                    <HostGlyph />
                    {group.name}
                  </div>
                </Show>
                <For each={group.projects}>
                  {(project) => (
                    <button
                      type="button"
                      data-slot="row"
                      aria-current={props.controller.selected() === project ? "true" : undefined}
                      onClick={() => props.controller.select(project)}
                    >
                      <span data-slot="name">{displayName(project)}</span>
                      <span data-slot="path">{homePath(project.worktree, serverSync().data.path.home)}</span>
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
        {props.startFrom}
        <div data-slot="rule" />
        <button type="button" data-slot="row" onClick={() => props.controller.add()}>
          <span data-slot="glyph" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" {...stroke}>
              <path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
            </svg>
          </span>
          {language.t("vxs.composer.project.open")}
        </button>
        <Show when={props.controller.canClone()}>
          <button type="button" data-slot="row" onClick={() => props.controller.clone()}>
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

/** Where a new session starts: the local checkout or a new worktree. `main` and `create` are the page's own values. */
export type StartFrom = { value: string; onChange: (value: string) => void }

/** A new session's branch. The chip shows only while the whole row fits with it (FRAME 8.4). */
export function BranchChip(props: { branch: string; start?: StartFrom }) {
  const language = useLanguage()
  const row = useChipRow()
  createEffect(() => row?.setWhere("branch", props.branch))
  onCleanup(() => row?.setWhere("branch", undefined))
  return (
    <Show when={row?.fit().branch ?? true}>
      <VxsMenu placement="top-start" modal={false}>
        <VxsTooltip label={language.t("vxs.composer.branch.title")} placement="top">
          <VxsMenuTrigger
            type="button"
            data-component="vxs-chip"
            data-kind="blend"
            data-chip="branch"
            data-action="prompt-branch"
          >
            <span data-slot="glyph" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 24 24" {...stroke}>
                <circle cx="7" cy="5.5" r="2" />
                <circle cx="7" cy="18.5" r="2" />
                <circle cx="17" cy="7.5" r="2" />
                <path d="M7 7.5v9M17 9.5c0 3.5-2.5 4.5-6 5L7 16" />
              </svg>
            </span>
            <span data-slot="label">{props.branch}</span>
            <Chevron />
          </VxsMenuTrigger>
        </VxsTooltip>
        <VxsMenuContent width={240} label={language.t("vxs.composer.branch.menu")}>
          <VxsMenuRadioGroup value={props.branch}>
            <VxsMenuHeading>{language.t("vxs.composer.branch.heading")}</VxsMenuHeading>
            <VxsMenuRadioItem value={props.branch} data-row="mono">
              {props.branch}
            </VxsMenuRadioItem>
          </VxsMenuRadioGroup>
          <Show when={props.start}>
            {(start) => (
              <>
                <VxsMenuSeparator />
                <VxsMenuRadioGroup value={start().value === "create" ? "create" : "main"} onChange={start().onChange}>
                  <VxsMenuRadioItem value="main">{language.t("vxs.composer.branch.local")}</VxsMenuRadioItem>
                  <VxsMenuRadioItem value="create">{language.t("vxs.composer.branch.worktree")}</VxsMenuRadioItem>
                </VxsMenuRadioGroup>
              </>
            )}
          </Show>
        </VxsMenuContent>
      </VxsMenu>
    </Show>
  )
}

/** The where group PromptInput shows by default: host and project, plus the branch on a new session. */
export function SignatureWhere(props: {
  newSession: boolean
  computer: HostedComputer
  prompt: () => string
  onDone: () => void
}) {
  return (
    <Show
      when={props.newSession}
      fallback={
        <>
          <HostChip computer={props.computer} prompt={props.prompt} />
          <ProjectChip />
        </>
      }
    >
      <NewSessionWhere onDone={props.onDone} />
    </Show>
  )
}

function NewSessionWhere(props: { onDone: () => void }) {
  const sdk = useSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const controller = createPromptProjectController({
    controls: createPromptProjectControls(),
    onDone: () => props.onDone(),
  })
  const branch = createMemo(() => serverSync().child(sync().project?.worktree ?? sdk().directory)[0].vcs?.branch)
  return (
    <>
      <HostChip />
      <ProjectPickerChip controller={controller} />
      <Show when={controller.selected() ? branch() : undefined}>{(name) => <BranchChip branch={name()} />}</Show>
    </>
  )
}
