// The chips row's where group (FRAME 8.1): host button, project chip, and on New session the branch chip. The page
// owns project routing, so New session passes its own group through PromptInput's `where` prop (U14 builds the
// picker); a session gets the default group below: host and the Project menu.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioItem,
  VxsMenuSeparator,
} from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, For, Show, type JSX } from "solid-js"
import { useLanguage } from "@/context/language"
import { BranchGlyph, Chevron, HostCloudGlyph, HostMacGlyph } from "./glyphs"

export type HostKind = "mac" | "cloud"

/** Host button and its "Run on" menu. "Move to Cloud computer…" shows on a session while the cloud computer is offered. */
export function HostButton(props: {
  host: HostKind
  /** Label for a host that is not this computer (a remote server's name). */
  label?: string
  cloudShown: boolean
  session: boolean
  onMove?: () => void
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const mac = () => language.t("vxs.composer.host.mac")
  const cloud = () => language.t("vxs.composer.host.cloud")
  const label = () => props.label ?? (props.host === "cloud" ? cloud() : mac())
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-start" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="host"
        aria-label={label()}
        title={label()}
      >
        <Show when={props.host === "cloud"} fallback={<HostMacGlyph />}>
          <HostCloudGlyph />
        </Show>
      </DropdownMenu.Trigger>
      <VxsMenuContent width={240} label={language.t("vxs.composer.host.menu")} data-vxs-composer-menu>
        <DropdownMenu.Group>
          <VxsMenuHeading>{language.t("vxs.composer.host.runOn")}</VxsMenuHeading>
          <DropdownMenu.RadioGroup value={props.host}>
            <VxsMenuRadioItem value="mac" icon={<HostMacGlyph />} meta={language.t("vxs.composer.host.ready")}>
              {props.host === "mac" ? label() : mac()}
            </VxsMenuRadioItem>
            <Show when={props.cloudShown}>
              <VxsMenuRadioItem
                value="cloud"
                icon={<HostCloudGlyph />}
                meta={language.t("vxs.composer.host.ready")}
                onSelect={() => props.host !== "cloud" && props.session && props.onMove?.()}
              >
                {cloud()}
              </VxsMenuRadioItem>
            </Show>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
        <Show when={props.session && props.cloudShown && props.host !== "cloud"}>
          <VxsMenuSeparator />
          <VxsMenuItem onSelect={() => props.onMove?.()}>{language.t("vxs.composer.host.move")}</VxsMenuItem>
        </Show>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** Session project chip: name, then the Project menu (name and path, Reveal in Finder, Copy path). */
export function ProjectChip(props: {
  name: string
  /** The path as shown, with the home folder as "~". */
  path: string
  onReveal?: () => void
  onCopy: () => void
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-start" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="project"
        data-action="prompt-project"
        title={language.t("vxs.composer.project.title", { path: props.path })}
      >
        <span data-part="label" data-fit="project">
          {props.name}
        </span>
        <Chevron />
      </DropdownMenu.Trigger>
      <VxsMenuContent width={240} label={language.t("vxs.composer.project.menu")} data-vxs-composer-menu>
        <div data-vxs-part="project-head">
          <span>{props.name}</span>
          <span>{props.path}</span>
        </div>
        <VxsMenuSeparator />
        <Show when={props.onReveal}>
          <VxsMenuItem onSelect={() => props.onReveal?.()}>{language.t("vxs.composer.project.reveal")}</VxsMenuItem>
        </Show>
        <VxsMenuItem onSelect={() => props.onCopy()}>{language.t("vxs.composer.project.copy")}</VxsMenuItem>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** New session project chip: opens the page's project picker (a dialog the page renders). */
export function ProjectPickerChip(props: { name: string; expanded?: boolean; onOpen: () => void }) {
  const language = useLanguage()
  return (
    <button
      type="button"
      data-component="vxs-chip"
      data-kind="blend"
      data-vxs-chip="project"
      data-action="prompt-project"
      aria-haspopup="dialog"
      aria-expanded={props.expanded ? "true" : "false"}
      title={language.t("vxs.composer.project.choose")}
      onClick={() => props.onOpen()}
    >
      <span data-part="label" data-fit="project">
        {props.name}
      </span>
      <Chevron />
    </button>
  )
}

export type Worktree = "main" | "create"

/** New session branch chip: "Start from" a branch, then Local checkout or New worktree… */
export function BranchChip(props: {
  branch: string
  branches: string[]
  worktree: Worktree
  onBranch?: (branch: string) => void
  onWorktree: (value: Worktree) => void
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-start" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="branch"
        title={language.t("vxs.composer.branch.title")}
      >
        <span data-part="glyph">
          <BranchGlyph />
        </span>
        <span data-part="name" data-fit="branch">
          {props.branch}
        </span>
        <Chevron />
      </DropdownMenu.Trigger>
      <VxsMenuContent width={240} label={language.t("vxs.composer.branch.menu")} data-vxs-composer-menu>
        <DropdownMenu.Group>
          <VxsMenuHeading>{language.t("vxs.composer.branch.startFrom")}</VxsMenuHeading>
          <DropdownMenu.RadioGroup value={props.branch} onChange={(value) => props.onBranch?.(value)}>
            <For each={props.branches}>
              {(branch) => (
                <VxsMenuRadioItem value={branch} data-mono>
                  {branch}
                </VxsMenuRadioItem>
              )}
            </For>
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
        <VxsMenuSeparator />
        <DropdownMenu.RadioGroup value={props.worktree} onChange={(value) => props.onWorktree(value as Worktree)}>
          <VxsMenuRadioItem value="main">{language.t("vxs.composer.branch.local")}</VxsMenuRadioItem>
          <VxsMenuRadioItem value="create">{language.t("vxs.composer.branch.worktree")}</VxsMenuRadioItem>
        </DropdownMenu.RadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}

/** The where group's container. */
export function WhereGroup(props: { children: JSX.Element }) {
  return <div data-vxs-part="where">{props.children}</div>
}
