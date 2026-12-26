// The header's branch chip and its Switch-branch popover (FRAME 4.4): a search field, the local branches with a check
// on the current one, then "Create branch". It does what today's picker does (components/session/branch-picker.tsx):
// a plain `git switch`, or a new branch from HEAD when the typed name is new. The engine refuses while an agent runs
// and in managed agent workspaces; the disabled rows and the note here are hints.
import { getFilename } from "@vectordevai/core/util/path"
import { VxsChip } from "@vectordevai/ui/signature/recipes/chip"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { createMemo, createUniqueId, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import {
  type BranchOption,
  branchPickerKeys,
  createRowKey,
  isManagedWorkspaceBranch,
  managedWorkspaceHint,
} from "@/components/session/branch-picker-rows"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { pathKey } from "@/utils/path-key"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { branchRows } from "./branch-rows"

export function BranchChip(props: { branch: string }) {
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const search = createUniqueId()
  const list = createUniqueId()
  const rowID = (key: string) => `${list}-${key.replace(/[^\w-]/g, (char) => `_${char.charCodeAt(0)}`)}`
  const [store, setStore] = createStore({
    open: false,
    search: "",
    active: "",
    loading: false,
    /** Enter was pressed before the branches were read. */
    enter: false,
    switching: "",
    branches: [] as BranchOption[],
  })
  let searchRef: HTMLInputElement | undefined
  let listRef: HTMLDivElement | undefined
  let request = 0

  // Every agent in this checkout works on the branch, so any running session blocks a switch.
  const busy = createMemo(() => sync().data.session.some((session) => sync().data.session_working(session.id)))
  const managed = createMemo(() => isManagedWorkspaceBranch(props.branch))
  // An agent's workspace has Review & merge; what a session does in a worktree of its own comes back through git.
  const ownWorktree = () =>
    !managed() && !!sync().project?.sandboxes?.some((folder) => pathKey(folder) === pathKey(sdk().directory))
  // Until the branches are read, a name can be one of them: it is neither offered as a new branch nor created.
  const unread = () => store.loading && store.branches.length === 0
  const rows = createMemo(() => {
    const rows = branchRows(store.branches, store.search)
    return unread() ? { ...rows, create: undefined } : rows
  })
  const keys = createMemo(() => (store.switching ? [] : branchPickerKeys(rows(), { busy: busy(), managed: managed() })))
  // The row Enter takes: the one the arrow keys are on, or the first match once something is typed. With an empty
  // field and no arrow key nothing is marked, as the board draws it.
  const active = createMemo(() => {
    if (keys().includes(store.active)) return store.active
    return store.search.trim() ? (keys()[0] ?? "") : ""
  })
  const placeholder = () => language.t(managed() ? "vxs.header.branch.searchManaged" : "vxs.header.branch.search")

  const load = () => {
    const id = ++request
    setStore("loading", true)
    void sdk()
      .client.vcs.branches()
      .then((res) => {
        if (id !== request) return
        if (res.error || !res.data) throw res.error
        setStore({ branches: [...res.data.branches], loading: false })
        if (store.enter) choose(active())
      })
      .catch((error: unknown) => {
        if (id !== request) return
        setStore({ loading: false, enter: false })
        showToast({
          variant: "error",
          title: language.t("vxs.header.branch.listFailed"),
          description: formatServerError(error, language.t, language.t("vxs.header.branch.listFailed.detail")),
        })
      })
  }

  const setOpen = (open: boolean) => {
    if (!open) {
      request++
      setStore({ open: false, search: "", active: "", loading: false, enter: false })
      return
    }
    setStore({ open: true, search: "", active: "", enter: false })
    load()
  }

  const choose = (key: string) => {
    if (!keys().includes(key)) return
    const create = key === createRowKey
    const branch = create ? rows().create : key
    if (!branch) return
    setOpen(false)
    setStore("switching", branch)
    void sdk()
      .client.vcs.switch({ branch, create })
      .then((res) => {
        if (res.error || !res.data) throw res.error
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t(create ? "vxs.header.branch.created" : "vxs.header.branch.switched", {
            branch: res.data.branch ?? branch,
          }),
          description: create ? language.t("vxs.header.branch.created.detail") : undefined,
        })
      })
      .catch((error: unknown) => {
        showToast({
          variant: "error",
          title: language.t("vxs.header.branch.switchFailed"),
          description: formatServerError(
            error,
            language.t,
            language.t("vxs.header.branch.switchFailed.detail", { branch }),
          ),
        })
      })
      .finally(() => setStore("switching", ""))
  }

  const move = (delta: number) => {
    const list = keys()
    if (list.length === 0) return
    const index = list.indexOf(active())
    const next = list[index < 0 ? (delta > 0 ? 0 : list.length - 1) : (index + delta + list.length) % list.length]!
    setStore("active", next)
    queueMicrotask(() =>
      listRef
        ?.querySelector<HTMLElement>(`[data-option-key="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    )
  }

  // The chip is 22 tall inside a 24 tall slot; the popover opens 6 px under the slot (FRAME 4.4), 7 under the chip.
  return (
    <VxsPopover open={store.open} onOpenChange={setOpen} placement="bottom-start" gutter={7}>
      <VxsPopoverTrigger
        as={VxsChip}
        kind="header"
        icon="branch"
        chevron
        data-vxs-part="branch-chip"
        aria-busy={store.switching ? "true" : undefined}
        aria-label={language.t("vxs.header.branch.aria", { branch: props.branch })}
        title={
          store.switching
            ? language.t("vxs.header.branch.switching", { branch: store.switching })
            : language.t("vxs.header.branch.title")
        }
      >
        {store.switching || props.branch}
      </VxsPopoverTrigger>
      <VxsPopoverContent
        width={300}
        aria-label={language.t("vxs.header.branch.title")}
        data-vxs-header-surface
        data-vxs-branch-popover
        id={list}
        onOpenAutoFocus={(event: Event) => {
          event.preventDefault()
          searchRef?.focus()
        }}
      >
        <div data-vxs-part="branch-search">
          <label for={search}>{placeholder()}</label>
          <input
            ref={(el) => (searchRef = el)}
            id={search}
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="dialog"
            aria-expanded="true"
            aria-controls={list}
            aria-activedescendant={active() ? rowID(active()) : undefined}
            value={store.search}
            placeholder={placeholder()}
            spellcheck={false}
            autocorrect="off"
            autocomplete="off"
            autocapitalize="off"
            onInput={(event) => setStore({ search: event.currentTarget.value, active: "", enter: false })}
            onKeyDown={(event) => {
              if (event.altKey || event.metaKey) return
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                move(event.key === "ArrowDown" ? 1 : -1)
                return
              }
              if (event.key !== "Enter" || event.isComposing) return
              event.preventDefault()
              if (unread()) return setStore("enter", true)
              choose(active())
            }}
          />
        </div>
        <div ref={(el) => (listRef = el)} data-vxs-part="branch-list">
          <For
            each={rows().branches}
            fallback={
              <Show when={!rows().create}>
                <p data-vxs-part="branch-note">
                  {language.t(store.loading ? "vxs.header.branch.loading" : "vxs.header.branch.none")}
                </p>
              </Show>
            }
          >
            {(branch) => (
              <button
                type="button"
                data-component="vxs-header-control"
                data-vxs-part="branch-row"
                id={rowID(branch.name)}
                data-option-key={branch.name}
                data-active={active() === branch.name ? "" : undefined}
                aria-current={branch.current ? "true" : "false"}
                disabled={busy() || (!branch.current && !keys().includes(branch.name))}
                title={
                  branch.checkedOutElsewhere
                    ? language.t("vxs.header.branch.elsewhereTitle", { path: branch.checkedOutElsewhere })
                    : managed() && !branch.current
                      ? managedWorkspaceHint
                      : branch.name
                }
                onClick={() => (branch.current ? setOpen(false) : choose(branch.name))}
              >
                <span data-vxs-part="branch-row-name">{branch.name}</span>
                <Show when={branch.checkedOutElsewhere}>
                  {(path) => (
                    <span data-vxs-part="branch-row-meta">
                      {language.t("vxs.header.branch.elsewhere", { directory: getFilename(path()) })}
                    </span>
                  )}
                </Show>
                <span data-vxs-part="branch-row-check" aria-hidden="true">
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
                    <path d="M5.5 12.5l4 4 9-9" />
                  </svg>
                </span>
              </button>
            )}
          </For>
        </div>
        <Show when={ownWorktree()}>
          <p data-vxs-part="branch-note">{language.t("vxs.header.branch.ownWorktree", { branch: props.branch })}</p>
        </Show>
        <div role="separator" data-vxs-part="branch-separator" />
        <button
          type="button"
          data-component="vxs-header-control"
          data-vxs-part="branch-create"
          id={rowID(createRowKey)}
          data-option-key={createRowKey}
          data-active={active() === createRowKey ? "" : undefined}
          disabled={busy() || !!store.switching}
          title={
            rows().create ? language.t("vxs.header.branch.createTitle", { branch: rows().create ?? "" }) : undefined
          }
          // Without a new name in the field there is nothing to create yet: the row sends the user to the field.
          onClick={() => (rows().create ? choose(createRowKey) : searchRef?.focus())}
        >
          <span data-vxs-part="branch-create-glyph" aria-hidden="true">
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
              <path d="M12 5.5v13M5.5 12h13" />
            </svg>
          </span>
          {language.t("vxs.header.branch.create")}
        </button>
        <Show
          when={busy()}
          fallback={
            <Show when={managed()}>
              <p data-vxs-part="branch-note">{managedWorkspaceHint}</p>
            </Show>
          }
        >
          <p data-vxs-part="branch-note">{language.t("vxs.header.branch.blocked")}</p>
        </Show>
      </VxsPopoverContent>
    </VxsPopover>
  )
}
