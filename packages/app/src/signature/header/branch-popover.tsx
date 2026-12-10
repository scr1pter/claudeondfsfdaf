// Branch chip (180 wide) and the Switch-branch popover (FRAME 4.4). Same engine calls and rules as today's
// BranchPicker (components/session/branch-picker.tsx): list, switch, create from HEAD; blocked while an agent works.
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import {
  type BranchOption,
  branchPickerKeys,
  branchPickerRows,
  createRowKey,
  isManagedWorkspaceBranch,
} from "@/components/session/branch-picker-rows"
import { useLanguage } from "@/context/language"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { formatServerError } from "@/utils/server-errors"
import { showToast } from "@/utils/toast"
import { CheckMark, PlusMark } from "./glyphs"

export function BranchChip(props: { branch: string; canSwitch: boolean }) {
  const sdk = useSDK()
  const sync = useSync()
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const [store, setStore] = createStore({ search: "", branches: [] as BranchOption[], switching: "" })
  let wrap: HTMLSpanElement | undefined
  let input: HTMLInputElement | undefined
  let trigger: HTMLButtonElement | undefined
  let request = 0

  const busy = createMemo(() => sync().data.session.some((session) => sync().data.session_working(session.id)))
  const managed = createMemo(() => isManagedWorkspaceBranch(props.branch))
  const rows = createMemo(() => branchPickerRows(store.branches, store.search))
  const keys = createMemo(() => (store.switching ? [] : branchPickerKeys(rows(), { busy: busy(), managed: managed() })))
  const list = createMemo(() => {
    const listed = rows().branches
    if (listed.length || store.search) return listed
    return [{ name: props.branch, current: true }]
  })

  const load = () => {
    const id = ++request
    void sdk()
      .client.vcs.branches()
      .then((res) => {
        if (id !== request) return
        if (res.error || !res.data) throw res.error
        setStore("branches", [...res.data.branches])
      })
      .catch((error: unknown) => {
        if (id !== request) return
        showToast({
          variant: "error",
          title: "Couldn't list branches",
          description: formatServerError(error, language.t, "Git did not return the branch list."),
        })
      })
  }

  const close = (focus = false) => {
    request++
    setOpen(false)
    setStore("search", "")
    if (focus) trigger?.focus()
  }

  const show = () => {
    if (!props.canSwitch) return
    setOpen(true)
    load()
    requestAnimationFrame(() => input?.focus())
  }

  const choose = (key: string) => {
    if (!keys().includes(key)) return
    const create = key === createRowKey
    const branch = create ? rows().create : key
    if (!branch) return
    close(true)
    setStore("switching", branch)
    void sdk()
      .client.vcs.switch({ branch, create })
      .then((res) => {
        if (res.error || !res.data) throw res.error
        showToast({
          variant: "success",
          icon: "circle-check",
          title: create ? `Created ${res.data.branch ?? branch}` : `Switched to ${res.data.branch ?? branch}`,
        })
      })
      .catch((error: unknown) =>
        showToast({
          variant: "error",
          title: "Couldn't switch branch",
          description: formatServerError(error, language.t, `Git refused to switch to ${branch}.`),
        }),
      )
      .finally(() => setStore("switching", ""))
  }

  const onDocument = (event: PointerEvent) => {
    if (!open() || !wrap) return
    if (!wrap.contains(event.target as Node)) close()
  }
  document.addEventListener("pointerdown", onDocument, true)
  onCleanup(() => document.removeEventListener("pointerdown", onDocument, true))

  const blocked = () => busy() || !!store.switching

  return (
    <span ref={wrap} data-vxs-part="branch">
      <button
        ref={trigger}
        type="button"
        data-vxs-part="branch-chip"
        data-open={open() ? "" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open()}
        aria-busy={store.switching ? "true" : undefined}
        aria-label={language.t("vxs.header.branch.aria", { branch: props.branch })}
        title={language.t("vxs.header.branch.switch")}
        onClick={() => (open() ? close() : show())}
      >
        <span data-vxs-part="branch-name">{store.switching || props.branch}</span>
        <span data-vxs-part="branch-chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </button>
      <Show when={open()}>
        <div
          role="dialog"
          aria-label={language.t("vxs.header.branch.switch")}
          data-vxs-part="branch-pop"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.stopPropagation()
            close(true)
          }}
        >
          <div data-vxs-part="branch-search">
            <label for="vxs-branch-search" data-vxs-part="sr-only">
              {language.t("vxs.header.branch.search")}
            </label>
            <input
              ref={input}
              id="vxs-branch-search"
              type="search"
              placeholder={language.t("vxs.header.branch.search")}
              value={store.search}
              onInput={(event) => setStore("search", event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return
                event.preventDefault()
                const first = keys()[0]
                if (first) choose(first)
              }}
            />
          </div>
          <For each={list()}>
            {(branch) => (
              <button
                type="button"
                data-vxs-part="branch-row"
                aria-current={branch.current ? "true" : undefined}
                disabled={blocked() || (!branch.current && !keys().includes(branch.name))}
                title={branch.checkedOutElsewhere}
                onClick={() => (branch.current ? close(true) : choose(branch.name))}
              >
                <span data-vxs-part="branch-row-name">{branch.name}</span>
                <span data-vxs-part="branch-check" style={{ visibility: branch.current ? "visible" : "hidden" }}>
                  <CheckMark />
                </span>
              </button>
            )}
          </For>
          <div role="separator" data-vxs-part="pop-separator" />
          <button
            type="button"
            data-vxs-part="branch-create"
            disabled={blocked()}
            onClick={() => (rows().create ? choose(createRowKey) : input?.focus())}
          >
            <span data-vxs-part="pop-glyph" aria-hidden="true">
              <PlusMark />
            </span>
            <span>{language.t("vxs.header.branch.create")}</span>
          </button>
          <Show when={busy()}>
            <div data-vxs-part="branch-note">{language.t("vxs.header.branch.blocked")}</div>
          </Show>
        </div>
      </Show>
    </span>
  )
}
